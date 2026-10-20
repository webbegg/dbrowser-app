/**
 * The embedded browser's state per project, as main pushes it, and its
 * toolbar actions. Guests live in the main window and are driven from main;
 * one lazy `onPreviewState` subscription keeps every known project current.
 *
 * The renderer registers a project's `<webview>` once it attached (its
 * `getWebContentsId()`); main refuses anything that is not that project's
 * guest. Every other call names only the project (and, to navigate, a URL
 * that main checks). Shortcuts pressed inside a guest arrive through
 * `subscribePreviewShortcuts` as app command ids.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import {
  decodePreviewShortcutEvent,
  decodePreviewState,
  isPreviewPartition,
  type PreviewShortcutEvent,
  type PreviewState
} from '@shared/contracts/preview'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'
import { applyPreviewState, emptyPreviewEntry, type PreviewEntry } from './previewStore.logic'

export type { PreviewEntry } from './previewStore.logic'

export type PreviewBridge = Pick<
  DesktopBridge,
  | 'registerPreview'
  | 'getPreviewState'
  | 'getPreviewPartition'
  | 'navigatePreview'
  | 'goBackPreview'
  | 'goForwardPreview'
  | 'reloadPreview'
  | 'hardReloadPreview'
  | 'zoomInPreview'
  | 'zoomOutPreview'
  | 'resetPreviewZoom'
  | 'openPreviewDevTools'
  | 'onPreviewState'
  | 'onPreviewShortcut'
>

type ProjectAction = (projectId: string) => Promise<void>

export interface PreviewStoreState {
  readonly projects: Readonly<Record<string, PreviewEntry>>
  /**
   * Registers the project's attached `<webview>`; `false` when main refused
   * it, the reason kept as the entry's `error`.
   */
  registerPreview: (projectId: string, webContentsId: number) => Promise<boolean>
  /** Reads the project's state; a failure is kept as the entry's `error`. */
  loadPreview: (projectId: string) => Promise<void>
  /**
   * The partition main minted for the project's `<webview>`; `null` when the
   * call failed or answered anything but a preview partition, the reason
   * kept as the entry's `error`.
   */
  loadPartition: (projectId: string) => Promise<string | null>
  /** Loads an http(s) URL; rejects for any other URL or before registration. */
  navigatePreview: (projectId: string, url: string) => Promise<void>
  goBack: ProjectAction
  goForward: ProjectAction
  reload: ProjectAction
  hardReload: ProjectAction
  zoomIn: ProjectAction
  zoomOut: ProjectAction
  resetZoom: ProjectAction
  openDevTools: ProjectAction
  /** Drops a removed project's state, and the state main pushes for it afterwards. */
  forgetProject: (projectId: string) => void
}

/** The bridge calls that take a project id and answer a state. */
type ProjectCall = Exclude<
  keyof PreviewBridge,
  | 'registerPreview'
  | 'getPreviewPartition'
  | 'navigatePreview'
  | 'onPreviewState'
  | 'onPreviewShortcut'
>

const UNAVAILABLE = 'The browser is only available in the desktop app.'

export function createPreviewStore(
  readBridge: () => Partial<PreviewBridge> | undefined
): UseBoundStore<StoreApi<PreviewStoreState>> {
  let subscribed = false
  /** Pushes per project, so an answer requested before one does not undo it. */
  const pushes = new Map<string, number>()
  /** Removed projects: main may still push their last state. */
  const forgotten = new Set<string>()

  const bridge = (): Partial<PreviewBridge> => readBridge() ?? {}

  return create<PreviewStoreState>()((set, get) => {
    const updateProject = (
      projectId: string,
      update: (entry: PreviewEntry) => PreviewEntry
    ): void => {
      set((state) => {
        const current = state.projects[projectId] ?? emptyPreviewEntry(projectId)
        const next = update(current)
        if (next === state.projects[projectId]) return state
        return { projects: { ...state.projects, [projectId]: next } }
      })
    }

    const ensureSubscribed = (): void => {
      const onPreviewState = bridge().onPreviewState
      if (subscribed || !onPreviewState) return
      subscribed = true
      onPreviewState((raw) => {
        const state = decodePreviewState(raw)
        if (!state) {
          console.warn('Ignored a malformed browser state.')
          return
        }
        if (forgotten.has(state.projectId)) return
        pushes.set(state.projectId, (pushes.get(state.projectId) ?? 0) + 1)
        updateProject(state.projectId, (entry) => applyPreviewState(entry, state))
      })
    }

    /**
     * Runs a main call that answers the project's state and folds it in,
     * unless a push arrived meanwhile (the push is newer).
     */
    const request = async (
      projectId: string,
      call: (bridge: Partial<PreviewBridge>) => Promise<PreviewState> | undefined
    ): Promise<void> => {
      ensureSubscribed()
      const pushesBefore = pushes.get(projectId) ?? 0
      let answer: PreviewState | null
      try {
        const pending = call(bridge())
        if (!pending) throw new Error(UNAVAILABLE)
        answer = decodePreviewState(await pending)
      } catch (cause) {
        throw new Error(ipcErrorMessage(cause))
      }
      if (!answer || forgotten.has(projectId)) return
      const state = answer
      updateProject(projectId, (entry) => {
        const next = { ...entry, error: null }
        return (pushes.get(projectId) ?? 0) !== pushesBefore ? next : applyPreviewState(next, state)
      })
    }

    /** A call that only names the project. */
    const action =
      (name: ProjectCall): ProjectAction =>
      (projectId) =>
        request(projectId, (current) => current[name]?.({ projectId }))

    /** Keeps a failed read or registration on the entry instead of throwing. */
    const keepError = (projectId: string, cause: unknown, message: string): void => {
      console.warn(message, cause)
      const error = cause instanceof Error ? cause.message : 'An error occurred.'
      updateProject(projectId, (entry) => ({ ...entry, error }))
    }

    return {
      projects: {},

      registerPreview: async (projectId, webContentsId) => {
        try {
          await request(projectId, (current) =>
            current.registerPreview?.({ projectId, webContentsId })
          )
          return true
        } catch (cause) {
          keepError(projectId, cause, 'Could not register the browser view.')
          return false
        }
      },

      loadPreview: async (projectId) => {
        try {
          await request(projectId, (current) => current.getPreviewState?.({ projectId }))
        } catch (cause) {
          keepError(projectId, cause, 'Could not read the browser state.')
        }
      },

      loadPartition: async (projectId) => {
        try {
          const pending = bridge().getPreviewPartition?.({ projectId })
          if (!pending) throw new Error(UNAVAILABLE)
          let partition: unknown
          try {
            partition = await pending
          } catch (cause) {
            throw new Error(ipcErrorMessage(cause))
          }
          if (!isPreviewPartition(partition)) {
            throw new Error('The browser received an invalid partition.')
          }
          if (projectId in get().projects) {
            updateProject(projectId, (entry) =>
              entry.error === null ? entry : { ...entry, error: null }
            )
          }
          return partition
        } catch (cause) {
          keepError(projectId, cause, 'Could not read the browser partition.')
          return null
        }
      },

      navigatePreview: (projectId, url) =>
        request(projectId, (current) => current.navigatePreview?.({ projectId, url })),

      goBack: action('goBackPreview'),
      goForward: action('goForwardPreview'),
      reload: action('reloadPreview'),
      hardReload: action('hardReloadPreview'),
      zoomIn: action('zoomInPreview'),
      zoomOut: action('zoomOutPreview'),
      resetZoom: action('resetPreviewZoom'),
      openDevTools: action('openPreviewDevTools'),

      forgetProject: (projectId) => {
        forgotten.add(projectId)
        pushes.delete(projectId)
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

function readDesktopBridge(): Partial<PreviewBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

/**
 * Follows the app shortcuts pressed inside any guest, decoded to known
 * command ids; returns the unsubscribe function (a no-op outside the
 * desktop app).
 */
export function subscribePreviewShortcuts(
  listener: (event: PreviewShortcutEvent) => void,
  readBridge: () => Partial<PreviewBridge> | undefined = readDesktopBridge
): () => void {
  const onPreviewShortcut = readBridge()?.onPreviewShortcut
  if (!onPreviewShortcut) return () => undefined
  return onPreviewShortcut((raw) => {
    const event = decodePreviewShortcutEvent(raw)
    if (!event) {
      console.warn('Ignored a malformed browser shortcut.')
      return
    }
    listener(event)
  })
}

export const usePreviewStore = createPreviewStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  usePreviewStore.getState().forgetProject(projectId)
)
