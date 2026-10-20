/**
 * A project's environment as the Environment section shows it: the
 * snapshot main answers (its `.env*` files, the app overrides, and the
 * secrets' keys), each action in flight and its last failure, and when
 * overrides or secrets last changed, for the restart hint.
 *
 * Every write answers a fresh snapshot, which replaces the current one. A
 * read only applies when no write started after it was requested, so an
 * older read never undoes a write. `refreshProjectEnv` (the window regained
 * focus) re-reads a loaded project, at most one read at a time, so edits
 * made in an editor show up.
 *
 * Secret values never enter this store: `revealSecret` hands the value to
 * the caller, which keeps it only while it is shown. Errors carry main's
 * message, which never quotes a value.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import {
  decodeProjectEnvSnapshot,
  type ProjectEnvEntry,
  type ProjectEnvSnapshot
} from '@shared/contracts/projectEnv'
import { useDevServerStore } from './devServerStore'
import {
  EMPTY_PROJECT_ENV,
  envActionKey,
  type EnvAction,
  type ProjectEnvState
} from './projectEnvStore.logic'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'

export type { ProjectEnvState } from './projectEnvStore.logic'

export type ProjectEnvBridge = Pick<
  DesktopBridge,
  | 'getProjectEnv'
  | 'setProjectEnvFileValue'
  | 'setProjectEnvOverrides'
  | 'setProjectSecret'
  | 'deleteProjectSecret'
  | 'revealProjectSecret'
>

export interface ProjectEnvStoreState {
  readonly projects: Readonly<Record<string, ProjectEnvState>>
  /** Reads the project's snapshot (the page mounted, or a retry); a failure is kept as `loadError`. */
  loadProjectEnv: (projectId: string) => Promise<void>
  /** Re-reads a project loaded before, unless a read is already in flight. */
  refreshProjectEnv: (projectId: string) => void
  /** Sets one key of one `.env*` file, or removes it with `null`. */
  setFileValue: (
    projectId: string,
    name: string,
    key: string,
    value: string | null
  ) => Promise<void>
  /** Replaces the project's overrides. */
  setOverrides: (projectId: string, entries: readonly ProjectEnvEntry[]) => Promise<void>
  setSecret: (projectId: string, key: string, value: string) => Promise<void>
  deleteSecret: (projectId: string, key: string) => Promise<void>
  /** The secret's value for the caller to show; never stored here. `null` when it is gone. */
  revealSecret: (projectId: string, key: string) => Promise<string | null>
  /** Drops a removed project's state. */
  forgetProject: (projectId: string) => void
}

export interface ProjectEnvStoreOptions {
  /** The project's current dev server run (`DevServerEntry.run`), for the restart hint. */
  readonly readDevServerRun?: (projectId: string) => number
}

const UNAVAILABLE = 'Environment variables are only available in the desktop app.'
const MALFORMED = 'The app answered an unreadable environment.'

/** Request ordering per project. */
interface Clock {
  /** Counts requests. */
  ticks: number
  /** The tick of the latest write started. */
  lastWriteAt: number
  writesInFlight: number
  readsInFlight: number
}

export function createProjectEnvStore(
  readBridge: () => Partial<ProjectEnvBridge> | undefined,
  options: ProjectEnvStoreOptions = {}
): UseBoundStore<StoreApi<ProjectEnvStoreState>> {
  const readDevServerRun =
    options.readDevServerRun ??
    ((projectId: string) => useDevServerStore.getState().projects[projectId]?.run ?? 0)
  const clocks = new Map<string, Clock>()

  const clockFor = (projectId: string): Clock => {
    let clock = clocks.get(projectId)
    if (!clock) {
      clock = { ticks: 0, lastWriteAt: 0, writesInFlight: 0, readsInFlight: 0 }
      clocks.set(projectId, clock)
    }
    return clock
  }

  const method = <K extends keyof ProjectEnvBridge>(name: K): ProjectEnvBridge[K] => {
    const call = readBridge()?.[name]
    if (!call) throw new Error(UNAVAILABLE)
    return call as ProjectEnvBridge[K]
  }

  /** Checks what main answered; the bridge is a trust boundary like any IPC. */
  const decode = (raw: unknown): ProjectEnvSnapshot => {
    const snapshot = decodeProjectEnvSnapshot(raw)
    if (!snapshot) throw new Error(MALFORMED)
    return snapshot
  }

  return create<ProjectEnvStoreState>()((set, get) => {
    const updateProject = (
      projectId: string,
      update: (entry: ProjectEnvState) => ProjectEnvState
    ): void => {
      set((state) => ({
        projects: {
          ...state.projects,
          [projectId]: update(state.projects[projectId] ?? EMPTY_PROJECT_ENV)
        }
      }))
    }

    const read = async (projectId: string): Promise<void> => {
      const clock = clockFor(projectId)
      const requestedAt = ++clock.ticks
      clock.readsInFlight += 1
      try {
        const snapshot = decode(await method('getProjectEnv')({ projectId }))
        if (clocks.get(projectId) !== clock) return // The project was removed meanwhile.
        // A write started since answers a newer snapshot of its own.
        if (clock.writesInFlight > 0 || clock.lastWriteAt > requestedAt) return
        updateProject(projectId, (entry) => ({ ...entry, snapshot, loadError: null }))
      } catch (cause) {
        if (clocks.get(projectId) !== clock) return
        console.warn('Could not read the project environment.', cause)
        const loadError = cause instanceof Error ? ipcErrorMessage(cause) : 'An error occurred.'
        updateProject(projectId, (entry) => ({ ...entry, loadError }))
      } finally {
        clock.readsInFlight -= 1
      }
    }

    /**
     * Runs one write: marks it pending, applies the snapshot it answers, and
     * records its failure under its action key (rethrown for the caller).
     */
    const write = async (
      projectId: string,
      action: EnvAction,
      call: () => Promise<unknown>,
      options: { readonly affectsSpawns: boolean }
    ): Promise<void> => {
      const key = envActionKey(action)
      const clock = clockFor(projectId)
      clock.lastWriteAt = ++clock.ticks
      clock.writesInFlight += 1
      updateProject(projectId, (entry) => {
        const errors = { ...entry.errors }
        delete errors[key]
        return { ...entry, errors, pending: [...entry.pending, key] }
      })
      try {
        const snapshot = decode(await call())
        if (clocks.get(projectId) !== clock) return
        updateProject(projectId, (entry) => ({
          ...entry,
          snapshot,
          loadError: null,
          changedDuringRun: options.affectsSpawns
            ? readDevServerRun(projectId)
            : entry.changedDuringRun
        }))
      } catch (cause) {
        const message = ipcErrorMessage(cause)
        if (clocks.get(projectId) === clock) {
          updateProject(projectId, (entry) => ({
            ...entry,
            errors: { ...entry.errors, [key]: message }
          }))
        }
        throw new Error(message)
      } finally {
        clock.writesInFlight -= 1
        if (clocks.get(projectId) === clock) {
          updateProject(projectId, (entry) => {
            const index = entry.pending.indexOf(key)
            if (index < 0) return entry
            return { ...entry, pending: entry.pending.filter((_, at) => at !== index) }
          })
        }
      }
    }

    return {
      projects: {},

      loadProjectEnv: (projectId) => read(projectId),

      refreshProjectEnv: (projectId) => {
        if (!get().projects[projectId]) return
        if (clockFor(projectId).readsInFlight > 0) return
        void read(projectId)
      },

      setFileValue: (projectId, name, key, value) =>
        write(
          projectId,
          { type: 'file', name, key },
          () => method('setProjectEnvFileValue')({ projectId, name, key, value }),
          // Vite reads the files itself, so its own reload applies them.
          { affectsSpawns: false }
        ),

      setOverrides: (projectId, entries) =>
        write(
          projectId,
          { type: 'overrides' },
          () => method('setProjectEnvOverrides')({ projectId, entries: [...entries] }),
          { affectsSpawns: true }
        ),

      setSecret: (projectId, key, value) =>
        write(
          projectId,
          { type: 'secret', key },
          () => method('setProjectSecret')({ projectId, key, value }),
          { affectsSpawns: true }
        ),

      deleteSecret: (projectId, key) =>
        write(
          projectId,
          { type: 'secret', key },
          () => method('deleteProjectSecret')({ projectId, key }),
          { affectsSpawns: true }
        ),

      revealSecret: async (projectId, key) => {
        try {
          const value: unknown = await method('revealProjectSecret')({ projectId, key })
          return typeof value === 'string' ? value : null
        } catch (cause) {
          throw new Error(ipcErrorMessage(cause))
        }
      },

      forgetProject: (projectId) => {
        clocks.delete(projectId)
        set((state) => {
          if (!(projectId in state.projects)) return state
          const projects = { ...state.projects }
          delete projects[projectId]
          return { projects }
        })
      }
    }
  })
}

function readDesktopBridge(): Partial<ProjectEnvBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useProjectEnvStore = createProjectEnvStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useProjectEnvStore.getState().forgetProject(projectId)
)
