/**
 * Git URL clones tracked by the main process. `load` reads the list once and
 * subscribes to the main process's pushes (progress is throttled there), so
 * the clone toasts follow clones started from any window. A clone started
 * from this window is remembered so its project opens here when it is done.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge, ProjectCloneSnapshot, ProjectCloneStartInput } from '@shared/contracts'

export type ClonesBridge = Pick<
  DesktopBridge,
  | 'listProjectClones'
  | 'startProjectClone'
  | 'cancelProjectClone'
  | 'retryProjectClone'
  | 'dismissProjectClone'
  | 'onProjectClonesChanged'
>

export interface CloneState {
  readonly clones: ProjectCloneSnapshot[]
  load: () => Promise<void>
  /** Starts a clone; rejects with the reason when the URL or destination is unusable. */
  start: (input: ProjectCloneStartInput) => Promise<ProjectCloneSnapshot>
  cancel: (cloneId: string) => Promise<void>
  retry: (cloneId: string) => Promise<void>
  dismiss: (cloneId: string) => Promise<void>
  /** `true` once for a clone started here, so its project opens when it is done. */
  takeOpenOnDone: (cloneId: string) => boolean
}

const DESKTOP_ONLY = 'Cloning is only available in the desktop app.'

function upsertNewer(
  clones: ProjectCloneSnapshot[],
  snapshot: ProjectCloneSnapshot
): ProjectCloneSnapshot[] {
  const existing = clones.find((entry) => entry.cloneId === snapshot.cloneId)
  if (!existing) return [...clones, snapshot]
  if (existing.sequence >= snapshot.sequence) return clones
  return clones.map((entry) => (entry.cloneId === snapshot.cloneId ? snapshot : entry))
}

export function createCloneStore(
  readBridge: () => Partial<ClonesBridge> | undefined
): UseBoundStore<StoreApi<CloneState>> {
  let loading: Promise<void> | null = null
  let loaded = false
  let pushed = false
  const openOnDone = new Set<string>()

  const requireBridge = (): ClonesBridge => {
    const bridge = readBridge()
    if (
      !bridge?.startProjectClone ||
      !bridge.cancelProjectClone ||
      !bridge.retryProjectClone ||
      !bridge.dismissProjectClone
    ) {
      throw new Error(DESKTOP_ONLY)
    }
    return bridge as ClonesBridge
  }

  return create<CloneState>()((set) => ({
    clones: [],
    load: () => {
      if (loaded) return Promise.resolve()
      loading ??= (async () => {
        const bridge = readBridge()
        try {
          if (!bridge?.listProjectClones || !bridge.onProjectClonesChanged) return
          bridge.onProjectClonesChanged((clones) => {
            pushed = true
            set({ clones })
          })
          const clones = await bridge.listProjectClones()
          // A push that landed while the list loaded is at least as new.
          if (!pushed) set({ clones })
        } catch (cause) {
          console.error('Could not load the running clones.', cause)
        } finally {
          loaded = true
          loading = null
        }
      })()
      return loading
    },
    start: async (input) => {
      const snapshot = await requireBridge().startProjectClone(input)
      openOnDone.add(snapshot.cloneId)
      set((state) => ({ clones: upsertNewer(state.clones, snapshot) }))
      return snapshot
    },
    cancel: async (cloneId) => {
      await requireBridge().cancelProjectClone(cloneId)
    },
    retry: async (cloneId) => {
      await requireBridge().retryProjectClone(cloneId)
    },
    dismiss: async (cloneId) => {
      openOnDone.delete(cloneId)
      await requireBridge().dismissProjectClone(cloneId)
    },
    takeOpenOnDone: (cloneId) => openOnDone.delete(cloneId)
  }))
}

function readDesktopBridge(): Partial<DesktopBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useCloneStore = createCloneStore(readDesktopBridge)
