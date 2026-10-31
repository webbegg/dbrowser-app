// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Terminal drawer state per project: its tabs, the active tab and whether
 * the drawer is open, plus one drawer height for the window. The shells
 * themselves live in the main process, so tabs survive leaving a project
 * page: `loadTerminals` folds main's session list back into tabs.
 *
 * One `onTerminalEvent` subscription routes live output to the mounted
 * `TerminalView` of that terminal (a terminal without a view drops it; the
 * view replays the session history when it mounts) and updates tab status.
 * Following the contract, a terminal's events are dropped while its `open`
 * is in flight: the snapshot it answers already holds them.
 *
 * A project with a dev server also has its output tab (`devServerTerminalId`,
 * a session main owns): it can be activated like a shell tab and is never
 * closed from here, and an open drawer showing it starts no shell.
 *
 * The drawer height and the projects whose drawer is open are kept in
 * localStorage. Only the user opening a drawer starts a shell: a drawer left
 * open by the last launch (or a workspace switch, which ended its shells)
 * starts none and closes when main has nothing for it to show.
 *
 * dbrowser changes from upstream's `terminalUiStateStore`: keyed by project instead of thread, no split groups, and the session
 * routing lives here instead of in the drawer component.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'

import type { DesktopBridge } from '@shared/contracts'
import { MAX_TERMINAL_WRITE_LENGTH, type TerminalSnapshot } from '@shared/contracts/terminal'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'
import {
  applyTerminalEvent,
  applyTerminalSnapshot,
  DEFAULT_DRAWER_HEIGHT,
  mergeListedTerminals,
  nextActiveAfterClose,
  nextTerminalTitle,
  splitTerminalWrite,
  type TerminalTab
} from './terminalStore.logic'

export type { TerminalTab, TerminalTabStatus } from './terminalStore.logic'

export type TerminalBridge = Pick<
  DesktopBridge,
  | 'openTerminal'
  | 'writeTerminal'
  | 'resizeTerminal'
  | 'closeTerminal'
  | 'listTerminals'
  | 'onTerminalEvent'
>

export interface ProjectTerminals {
  readonly tabs: TerminalTab[]
  /** A shell tab's id, or `devServerTerminalId` when the dev server output is shown. */
  readonly activeTerminalId: string | null
  readonly drawerOpen: boolean
  /** The dev server's output session, once the project's dev server ran. */
  readonly devServerTerminalId: string | null
  /** Whether main's sessions were folded in at least once. */
  readonly loaded: boolean
}

/** What a mounted terminal view receives. */
export interface TerminalViewHandle {
  /** The session's state and history, to replay before any live output. */
  onSnapshot(snapshot: TerminalSnapshot): void
  /** Live output after the snapshot. */
  write(data: string): void
}

export interface TerminalAttachInput {
  readonly projectId: string
  readonly terminalId: string
  readonly cols: number
  readonly rows: number
}

export interface TerminalState {
  readonly projects: Readonly<Record<string, ProjectTerminals>>
  readonly drawerHeight: number
  /**
   * Folds main's sessions for the project into tabs (a project page mounted).
   * Starts no shell: an open drawer left with nothing to show closes.
   */
  loadTerminals: (projectId: string) => Promise<void>
  /** The user opening a drawer without tabs starts the first terminal. */
  toggleDrawer: (projectId: string) => void
  setDrawerOpen: (projectId: string, open: boolean) => void
  setDrawerHeight: (height: number) => void
  /** Adds a tab and activates it; its view starts the session. Returns its id. */
  newTerminal: (projectId: string) => string
  setActiveTerminal: (projectId: string, terminalId: string) => void
  /** Records the project's dev server output session, which adds its tab. */
  setDevServerTerminal: (projectId: string, terminalId: string) => void
  /** Opens the drawer on the dev server output tab. */
  showDevServerOutput: (projectId: string) => void
  /** Removes the tab and ends its session. */
  closeTerminal: (projectId: string, terminalId: string) => Promise<void>
  /** Replaces an exited session with a fresh shell under the same id. */
  restartTerminal: (projectId: string, terminalId: string) => Promise<void>
  /**
   * Opens (or re-attaches to) the session and delivers it to `view`; returns
   * the detach function. The session keeps running after a detach.
   */
  attachTerminal: (input: TerminalAttachInput, view: TerminalViewHandle) => () => void
  writeTerminal: (terminalId: string, data: string) => void
  resizeTerminal: (terminalId: string, cols: number, rows: number) => void
  /** Drops a removed project's tabs and drawer; main already ended its sessions. */
  forgetProject: (projectId: string) => void
}

export const TERMINAL_DRAWER_STORAGE_KEY = 'dbrowser:terminal-drawer:v1'
const TERMINAL_DRAWER_STORAGE_VERSION = 1

interface PersistedTerminalDrawer {
  readonly drawerHeight: number
  readonly openProjectIds: string[]
}

const EMPTY_PROJECT: ProjectTerminals = {
  tabs: [],
  activeTerminalId: null,
  drawerOpen: false,
  devServerTerminalId: null,
  loaded: false
}

/** localStorage that may be missing or throw (private mode, tests): reads nothing then. */
const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    try {
      return globalThis.localStorage?.getItem(name) ?? null
    } catch {
      return null
    }
  },
  setItem: (name, value) => {
    try {
      globalThis.localStorage?.setItem(name, value)
    } catch {
      // Not persisting the drawer layout is harmless.
    }
  },
  removeItem: (name) => {
    try {
      globalThis.localStorage?.removeItem(name)
    } catch {
      // Same as above.
    }
  }
}

function createTerminalId(): string {
  return `term-${crypto.randomUUID()}`
}

export function createTerminalStore(
  readBridge: () => Partial<TerminalBridge> | undefined,
  options: { readonly createId?: () => string } = {}
): UseBoundStore<StoreApi<TerminalState>> {
  const createId = options.createId ?? createTerminalId
  /** The mounted view of each terminal. */
  const views = new Map<string, TerminalViewHandle>()
  /** Opens in flight per terminal; its events are dropped meanwhile. */
  const opening = new Map<string, number>()
  let subscribed = false
  /**
   * Orders list requests against opens and closes: a list answered late
   * neither drops a tab opened after it was requested nor brings back one
   * closed meanwhile, and an answer older than one already applied is
   * ignored.
   */
  let clock = 0
  const openedAt = new Map<string, number>()
  const closedAt = new Map<string, number>()
  const appliedListAt = new Map<string, number>()
  let listsInFlight = 0
  /** Projects whose drawer the user opened before their sessions were loaded. */
  const startRequested = new Set<string>()

  const idsSince = (times: ReadonlyMap<string, number>, since: number): Set<string> =>
    new Set([...times].filter(([, at]) => at > since).map(([terminalId]) => terminalId))

  const bridge = (): Partial<TerminalBridge> => readBridge() ?? {}

  return create<TerminalState>()(
    persist(
      (set, get) => {
        const project = (projectId: string): ProjectTerminals =>
          get().projects[projectId] ?? EMPTY_PROJECT

        const updateProject = (
          projectId: string,
          update: (current: ProjectTerminals) => ProjectTerminals
        ): void => {
          set((state) => ({
            projects: {
              ...state.projects,
              [projectId]: update(state.projects[projectId] ?? EMPTY_PROJECT)
            }
          }))
        }

        const updateTab = (
          projectId: string,
          terminalId: string,
          update: (tab: TerminalTab) => TerminalTab
        ): void => {
          const current = project(projectId)
          let changed = false
          const tabs = current.tabs.map((tab) => {
            if (tab.terminalId !== terminalId) return tab
            const next = update(tab)
            changed ||= next !== tab
            return next
          })
          if (changed) updateProject(projectId, (entry) => ({ ...entry, tabs }))
        }

        const findProjectOf = (terminalId: string): string | null => {
          for (const [projectId, entry] of Object.entries(get().projects)) {
            if (entry.tabs.some((tab) => tab.terminalId === terminalId)) return projectId
          }
          return null
        }

        const ensureSubscribed = (): void => {
          const onTerminalEvent = bridge().onTerminalEvent
          if (subscribed || !onTerminalEvent) return
          subscribed = true
          onTerminalEvent((event) => {
            if (opening.has(event.terminalId)) return
            if (event.type === 'output') views.get(event.terminalId)?.write(event.data)
            const projectId = findProjectOf(event.terminalId)
            if (projectId)
              updateTab(projectId, event.terminalId, (tab) => applyTerminalEvent(tab, event))
          })
        }

        /** Starts the first terminal of an open drawer that has no tab, not even the dev server's. */
        const ensureTerminal = (projectId: string): void => {
          const entry = project(projectId)
          if (
            entry.drawerOpen &&
            entry.loaded &&
            entry.tabs.length === 0 &&
            entry.devServerTerminalId === null
          ) {
            get().newTerminal(projectId)
          }
        }

        return {
          projects: {},
          drawerHeight: DEFAULT_DRAWER_HEIGHT,

          loadTerminals: async (projectId) => {
            ensureSubscribed()
            const listTerminals = bridge().listTerminals
            const requestedAt = ++clock
            listsInFlight += 1
            try {
              const sessions = listTerminals ? await listTerminals({ projectId }) : []
              if ((appliedListAt.get(projectId) ?? 0) > requestedAt) return
              appliedListAt.set(projectId, requestedAt)
              updateProject(projectId, (entry) => {
                const tabs = mergeListedTerminals(entry.tabs, sessions, {
                  openedSince: idsSince(openedAt, requestedAt),
                  closedSince: idsSince(closedAt, requestedAt)
                })
                const activeTerminalId =
                  tabs.some((tab) => tab.terminalId === entry.activeTerminalId) ||
                  (entry.activeTerminalId !== null &&
                    entry.activeTerminalId === entry.devServerTerminalId)
                    ? entry.activeTerminalId
                    : (tabs[0]?.terminalId ?? entry.devServerTerminalId)
                return { ...entry, tabs, activeTerminalId, loaded: true }
              })
            } catch (cause) {
              console.warn('Could not list the terminals.', cause)
              updateProject(projectId, (entry) => ({ ...entry, loaded: true }))
            } finally {
              listsInFlight -= 1
              // Only lists in flight read the close times.
              if (listsInFlight === 0) closedAt.clear()
            }
            if (startRequested.delete(projectId)) {
              ensureTerminal(projectId)
              return
            }
            updateProject(projectId, (entry) =>
              entry.drawerOpen && entry.tabs.length === 0 && entry.devServerTerminalId === null
                ? { ...entry, drawerOpen: false }
                : entry
            )
          },

          toggleDrawer: (projectId) => {
            get().setDrawerOpen(projectId, !project(projectId).drawerOpen)
          },

          setDrawerOpen: (projectId, open) => {
            updateProject(projectId, (entry) => ({ ...entry, drawerOpen: open }))
            if (!open) {
              startRequested.delete(projectId)
              return
            }
            if (project(projectId).loaded) {
              ensureTerminal(projectId)
              return
            }
            startRequested.add(projectId)
            void get().loadTerminals(projectId)
          },

          setDrawerHeight: (height) => set({ drawerHeight: height }),

          newTerminal: (projectId) => {
            ensureSubscribed()
            const terminalId = createId()
            updateProject(projectId, (entry) => ({
              ...entry,
              drawerOpen: true,
              activeTerminalId: terminalId,
              tabs: [
                ...entry.tabs,
                {
                  terminalId,
                  title: nextTerminalTitle(entry.tabs),
                  status: 'starting',
                  exitCode: null,
                  error: null,
                  generation: 0
                }
              ]
            }))
            return terminalId
          },

          setActiveTerminal: (projectId, terminalId) => {
            updateProject(projectId, (entry) =>
              entry.tabs.some((tab) => tab.terminalId === terminalId) ||
              terminalId === entry.devServerTerminalId
                ? { ...entry, activeTerminalId: terminalId }
                : entry
            )
          },

          setDevServerTerminal: (projectId, terminalId) => {
            if (project(projectId).devServerTerminalId === terminalId) return
            ensureSubscribed()
            updateProject(projectId, (entry) => ({ ...entry, devServerTerminalId: terminalId }))
          },

          showDevServerOutput: (projectId) => {
            const terminalId = project(projectId).devServerTerminalId
            if (terminalId === null) return
            updateProject(projectId, (entry) => ({
              ...entry,
              drawerOpen: true,
              activeTerminalId: terminalId
            }))
            if (!project(projectId).loaded) void get().loadTerminals(projectId)
          },

          closeTerminal: async (projectId, terminalId) => {
            views.delete(terminalId)
            openedAt.delete(terminalId)
            if (listsInFlight > 0) closedAt.set(terminalId, ++clock)
            updateProject(projectId, (entry) => {
              const tabs = entry.tabs.filter((tab) => tab.terminalId !== terminalId)
              const devServer = entry.devServerTerminalId
              const activeTerminalId =
                devServer !== null && entry.activeTerminalId === devServer
                  ? devServer
                  : (nextActiveAfterClose(entry.tabs, terminalId, entry.activeTerminalId) ??
                    devServer)
              return {
                ...entry,
                tabs,
                activeTerminalId,
                drawerOpen: entry.drawerOpen && (tabs.length > 0 || devServer !== null)
              }
            })
            try {
              await bridge().closeTerminal?.({ terminalId })
            } catch (cause) {
              console.warn('Could not close the terminal.', cause)
            }
          },

          restartTerminal: async (projectId, terminalId) => {
            views.delete(terminalId)
            try {
              await bridge().closeTerminal?.({ terminalId })
            } catch (cause) {
              console.warn('Could not close the terminal.', cause)
            }
            updateTab(projectId, terminalId, (tab) => ({
              ...tab,
              status: 'starting',
              exitCode: null,
              error: null,
              generation: tab.generation + 1
            }))
          },

          attachTerminal: ({ projectId, terminalId, cols, rows }, view) => {
            ensureSubscribed()
            let detached = false
            opening.set(terminalId, (opening.get(terminalId) ?? 0) + 1)
            const settle = (): void => {
              const count = (opening.get(terminalId) ?? 1) - 1
              if (count > 0) opening.set(terminalId, count)
              else opening.delete(terminalId)
            }
            const openTerminal = bridge().openTerminal
            const request = openTerminal
              ? openTerminal({ projectId, terminalId, cols, rows })
              : Promise.reject(new Error('Terminals are only available in the desktop app.'))
            request.then(
              (snapshot) => {
                settle()
                openedAt.set(terminalId, ++clock)
                if (detached) return
                updateTab(projectId, terminalId, (tab) => applyTerminalSnapshot(tab, snapshot))
                views.set(terminalId, view)
                view.onSnapshot(snapshot)
              },
              (cause: unknown) => {
                settle()
                if (detached) return
                updateTab(projectId, terminalId, (tab) => ({
                  ...tab,
                  status: 'exited',
                  error: ipcErrorMessage(cause)
                }))
              }
            )
            return () => {
              detached = true
              if (views.get(terminalId) === view) views.delete(terminalId)
            }
          },

          writeTerminal: (terminalId, data) => {
            const writeTerminal = bridge().writeTerminal
            if (!writeTerminal) return
            for (const chunk of splitTerminalWrite(data, MAX_TERMINAL_WRITE_LENGTH)) {
              writeTerminal({ terminalId, data: chunk })
            }
          },

          resizeTerminal: (terminalId, cols, rows) => {
            bridge().resizeTerminal?.({ terminalId, cols, rows })
          },

          forgetProject: (projectId) => {
            startRequested.delete(projectId)
            const entry = get().projects[projectId]
            if (!entry) return
            for (const { terminalId } of entry.tabs) {
              views.delete(terminalId)
              opening.delete(terminalId)
              openedAt.delete(terminalId)
              closedAt.delete(terminalId)
            }
            appliedListAt.delete(projectId)
            const projects = { ...get().projects }
            delete projects[projectId]
            set({ projects })
          }
        }
      },
      {
        name: TERMINAL_DRAWER_STORAGE_KEY,
        version: TERMINAL_DRAWER_STORAGE_VERSION,
        storage: createJSONStorage(() => safeLocalStorage),
        partialize: (state): PersistedTerminalDrawer => ({
          drawerHeight: state.drawerHeight,
          openProjectIds: Object.entries(state.projects)
            .filter(([, entry]) => entry.drawerOpen)
            .map(([projectId]) => projectId)
        }),
        merge: (persisted, current) => {
          const value = (persisted ?? {}) as Partial<Record<keyof PersistedTerminalDrawer, unknown>>
          const openProjectIds = Array.isArray(value.openProjectIds)
            ? value.openProjectIds.filter((id): id is string => typeof id === 'string')
            : []
          return {
            ...current,
            drawerHeight:
              typeof value.drawerHeight === 'number' && Number.isFinite(value.drawerHeight)
                ? value.drawerHeight
                : current.drawerHeight,
            projects: Object.fromEntries(
              openProjectIds.map((projectId) => [projectId, { ...EMPTY_PROJECT, drawerOpen: true }])
            )
          }
        }
      }
    )
  )
}

function readDesktopBridge(): Partial<TerminalBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useTerminalStore = createTerminalStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useTerminalStore.getState().forgetProject(projectId)
)
