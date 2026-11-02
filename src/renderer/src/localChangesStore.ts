/**
 * Each project's local changes, as main last answered them (see
 * `shared/contracts/localChanges.ts`). The right panel reads them for the
 * Changes tab and its count. A read keeps the previous answer on screen
 * until the next one arrives, so a refresh never flashes the list away, and
 * reads of one project never overlap: a refresh asked for while one is in
 * flight is folded into it.
 *
 * Main's typed errors are kept as the answer; a call that rejects (or no
 * desktop bridge at all) is kept as `loadError`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type { LocalChangesResponse } from '@shared/contracts/localChanges'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'

export type LocalChangesBridge = Pick<DesktopBridge, 'getLocalChanges'>

export interface ProjectLocalChanges {
  readonly response: LocalChangesResponse | null
  readonly loadError: string | null
  readonly loading: boolean
}

export const EMPTY_LOCAL_CHANGES: ProjectLocalChanges = {
  response: null,
  loadError: null,
  loading: false
}

export interface LocalChangesStoreState {
  readonly byProjectId: Readonly<Record<string, ProjectLocalChanges>>
  /** Reads the project's changes again; resolves once the answer is stored. */
  refresh: (projectId: string) => Promise<void>
  forgetProject: (projectId: string) => void
}

const UNAVAILABLE = 'Changes are only available in the desktop app.'

export function createLocalChangesStore(
  readBridge: () => Partial<LocalChangesBridge> | undefined
): UseBoundStore<StoreApi<LocalChangesStoreState>> {
  const inFlight = new Map<string, Promise<void>>()

  return create<LocalChangesStoreState>()((set, get) => {
    const update = (projectId: string, change: Partial<ProjectLocalChanges>): void =>
      set((state) => ({
        byProjectId: {
          ...state.byProjectId,
          [projectId]: { ...(state.byProjectId[projectId] ?? EMPTY_LOCAL_CHANGES), ...change }
        }
      }))

    const read = async (projectId: string): Promise<void> => {
      update(projectId, { loading: true })
      try {
        const getLocalChanges = readBridge()?.getLocalChanges
        if (!getLocalChanges) throw new Error(UNAVAILABLE)
        const response = await getLocalChanges({ projectId })
        if (!(projectId in get().byProjectId)) return
        update(projectId, { response, loadError: null, loading: false })
      } catch (cause) {
        if (!(projectId in get().byProjectId)) return
        update(projectId, { response: null, loadError: ipcErrorMessage(cause), loading: false })
      }
    }

    return {
      byProjectId: {},
      refresh: (projectId) => {
        const pending = inFlight.get(projectId)
        if (pending) return pending
        const next = read(projectId).finally(() => inFlight.delete(projectId))
        inFlight.set(projectId, next)
        return next
      },
      forgetProject: (projectId) =>
        set((state) => {
          if (!(projectId in state.byProjectId)) return state
          const byProjectId = { ...state.byProjectId }
          delete byProjectId[projectId]
          return { byProjectId }
        })
    }
  })
}

function readDesktopBridge(): Partial<LocalChangesBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useLocalChangesStore = createLocalChangesStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useLocalChangesStore.getState().forgetProject(projectId)
)

export function selectProjectLocalChanges(
  state: LocalChangesStoreState,
  projectId: string
): ProjectLocalChanges {
  return state.byProjectId[projectId] ?? EMPTY_LOCAL_CHANGES
}
