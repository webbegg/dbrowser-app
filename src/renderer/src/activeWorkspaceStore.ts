/**
 * The active workspace, as main decides it: the one project dbrowser runs.
 * `load` reads it once and follows main's change pushes. Opening another
 * project goes through `requestSwitch`, which previews the switch and asks
 * first (`pending`, answered with `confirmSwitch` or `cancelSwitch`) only when
 * something busy would stop. The launcher shows `previewSwitch` itself and
 * then commits with `{ confirmed: true }`, so it never asks a second time.
 * Removing a project asks `previewRemoval` what the removal stops; main
 * switches to none itself while removing it. `readBusy` reads what busy work
 * the active workspace runs now (the rail's running dot).
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type {
  ActiveWorkspaceBusyReading,
  DesktopBridge,
  WorkspaceSwitchPreview,
  WorkspaceTeardownFailure
} from '@shared/contracts'
import { ipcErrorMessage } from './projectsStore'

type WorkspaceBridge = Pick<
  DesktopBridge,
  'getActiveWorkspace' | 'previewWorkspaceSwitch' | 'switchWorkspace' | 'onActiveWorkspaceChange'
>
type BusyBridge = Pick<DesktopBridge, 'getActiveWorkspaceBusy'>

/** Teardown steps that failed while leaving a workspace. */
export interface WorkspaceSwitchFailures {
  readonly projectId: string
  readonly failures: readonly WorkspaceTeardownFailure[]
}

export interface RequestSwitchOptions {
  /** The user already saw what stops (the launcher's preview): switch without asking. */
  readonly confirmed?: boolean
}

export interface ActiveWorkspaceState {
  readonly activeProjectId: string | null
  /** `false` until the first load finishes. */
  readonly loaded: boolean
  /** The switch waiting for the user's answer, if any. */
  readonly pending: WorkspaceSwitchPreview | null
  /** What could not be stopped by the last switch, until dismissed. */
  readonly failures: WorkspaceSwitchFailures | null
  readonly error: string | null
  load: () => Promise<void>
  /**
   * Makes `projectId` the active workspace (`null` for none). Resolves `true`
   * once it is active, `false` when the user stays or main refuses.
   */
  requestSwitch: (projectId: string | null, options?: RequestSwitchOptions) => Promise<boolean>
  /**
   * What switching to `projectId` would stop, as main previews it; `null`
   * outside the desktop app. Rejects when main cannot read it.
   */
  previewSwitch: (projectId: string | null) => Promise<WorkspaceSwitchPreview | null>
  /**
   * What removing `projectId` stops: the preview of a switch to none when it
   * is the active workspace, `null` (nothing stops) otherwise. Changes nothing.
   */
  previewRemoval: (projectId: string) => Promise<WorkspaceSwitchPreview | null>
  /**
   * The busy work the active workspace runs now, as main reads it; `null`
   * outside the desktop app. Changes nothing; rejects when main cannot read it.
   */
  readBusy: () => Promise<ActiveWorkspaceBusyReading | null>
  confirmSwitch: () => void
  cancelSwitch: () => void
  dismissFailures: () => void
}

const DESKTOP_ONLY = 'Workspaces are only available in the desktop app.'
const LOAD_ERROR = 'Could not read the active workspace.'

function isWorkspaceBridge(
  bridge: Partial<WorkspaceBridge> | undefined
): bridge is WorkspaceBridge {
  return (
    bridge?.getActiveWorkspace !== undefined &&
    bridge.previewWorkspaceSwitch !== undefined &&
    bridge.switchWorkspace !== undefined &&
    bridge.onActiveWorkspaceChange !== undefined
  )
}

export function createActiveWorkspaceStore(
  readBridge: () => Partial<WorkspaceBridge & BusyBridge> | undefined
): UseBoundStore<StoreApi<ActiveWorkspaceState>> {
  let loading: Promise<void> | null = null
  let subscribed = false
  // Answers the switch waiting in `pending`.
  let answer: ((confirmed: boolean) => void) | null = null

  const settle = (confirmed: boolean): void => {
    const resolve = answer
    answer = null
    resolve?.(confirmed)
  }

  return create<ActiveWorkspaceState>()((set, get) => ({
    activeProjectId: null,
    loaded: false,
    pending: null,
    failures: null,
    error: null,
    load: () => {
      if (get().loaded) return Promise.resolve()
      loading ??= (async () => {
        const bridge = readBridge()
        try {
          if (!isWorkspaceBridge(bridge)) {
            set({ activeProjectId: null, loaded: true })
            return
          }
          if (!subscribed) {
            subscribed = true
            bridge.onActiveWorkspaceChange(({ activeProjectId }) =>
              set({ activeProjectId, loaded: true })
            )
          }
          const { activeProjectId } = await bridge.getActiveWorkspace()
          // A push that landed while this loaded is at least as new.
          if (!get().loaded) set({ activeProjectId, loaded: true })
        } catch (cause) {
          console.error(LOAD_ERROR, cause)
          set({ loaded: true, error: LOAD_ERROR })
        } finally {
          loading = null
        }
      })()
      return loading
    },
    requestSwitch: async (projectId, options = {}) => {
      // A newer request replaces an unanswered question.
      if (get().pending !== null) {
        set({ pending: null })
        settle(false)
      }
      await get().load()
      const from = get().activeProjectId
      if (from === projectId) return true
      const bridge = readBridge()
      if (!isWorkspaceBridge(bridge)) {
        set({ error: DESKTOP_ONLY })
        return false
      }
      try {
        const preview =
          options.confirmed === true ? null : await bridge.previewWorkspaceSwitch(projectId)
        if (preview?.needsConfirm === true) {
          const confirmed = await new Promise<boolean>((resolve) => {
            settle(false)
            answer = resolve
            set({ pending: preview })
          })
          if (!confirmed) return false
        }
        const result = await bridge.switchWorkspace(projectId)
        set({
          activeProjectId: result.activeProjectId,
          error: null,
          failures:
            from !== null && result.failures.length > 0
              ? { projectId: from, failures: result.failures }
              : get().failures
        })
        return result.activeProjectId === projectId
      } catch (cause) {
        console.error('Could not switch workspaces.', cause)
        set({ error: ipcErrorMessage(cause) })
        return false
      }
    },
    previewSwitch: async (projectId) => {
      const bridge = readBridge()
      return isWorkspaceBridge(bridge) ? bridge.previewWorkspaceSwitch(projectId) : null
    },
    previewRemoval: async (projectId) => {
      await get().load()
      if (get().activeProjectId !== projectId) return null
      const bridge = readBridge()
      if (!isWorkspaceBridge(bridge)) return null
      return bridge.previewWorkspaceSwitch(null)
    },
    readBusy: async () => {
      const bridge = readBridge()
      return bridge?.getActiveWorkspaceBusy === undefined ? null : bridge.getActiveWorkspaceBusy()
    },
    confirmSwitch: () => {
      set({ pending: null })
      settle(true)
    },
    cancelSwitch: () => {
      set({ pending: null })
      settle(false)
    },
    dismissFailures: () => set({ failures: null })
  }))
}

function readDesktopBridge(): Partial<DesktopBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useActiveWorkspaceStore = createActiveWorkspaceStore(readDesktopBridge)
