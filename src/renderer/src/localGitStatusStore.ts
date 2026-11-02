/**
 * Each project's local git status, as main last answered it (see
 * `LocalGitStatus` in `shared/contracts/localChanges.ts`): how many files have
 * uncommitted changes and how many commits no remote has yet. The Checks tab
 * reads it. A read keeps the previous answer on screen until the next one
 * arrives, and reads of one project never overlap: a refresh asked for while
 * one is in flight is folded into it.
 *
 * Main's typed errors are kept as the answer; a call that rejects (or no
 * desktop bridge at all) is kept as `loadError`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type { LocalGitStatusResponse } from '@shared/contracts/localChanges'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'

export type LocalGitStatusBridge = Pick<DesktopBridge, 'getLocalGitStatus'>

export interface ProjectLocalGitStatus {
  readonly response: LocalGitStatusResponse | null
  readonly loadError: string | null
  readonly loading: boolean
}

export const EMPTY_LOCAL_GIT_STATUS: ProjectLocalGitStatus = {
  response: null,
  loadError: null,
  loading: false
}

export interface LocalGitStatusStoreState {
  readonly byProjectId: Readonly<Record<string, ProjectLocalGitStatus>>
  /** Reads the project's git status again; resolves once the answer is stored. */
  refresh: (projectId: string) => Promise<void>
  forgetProject: (projectId: string) => void
}

const UNAVAILABLE = 'Git status is only available in the desktop app.'

export function createLocalGitStatusStore(
  readBridge: () => Partial<LocalGitStatusBridge> | undefined
): UseBoundStore<StoreApi<LocalGitStatusStoreState>> {
  const inFlight = new Map<string, Promise<void>>()

  return create<LocalGitStatusStoreState>()((set, get) => {
    const update = (projectId: string, change: Partial<ProjectLocalGitStatus>): void =>
      set((state) => ({
        byProjectId: {
          ...state.byProjectId,
          [projectId]: { ...(state.byProjectId[projectId] ?? EMPTY_LOCAL_GIT_STATUS), ...change }
        }
      }))

    const read = async (projectId: string): Promise<void> => {
      update(projectId, { loading: true })
      try {
        const getLocalGitStatus = readBridge()?.getLocalGitStatus
        if (!getLocalGitStatus) throw new Error(UNAVAILABLE)
        const response = await getLocalGitStatus({ projectId })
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

function readDesktopBridge(): Partial<LocalGitStatusBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useLocalGitStatusStore = createLocalGitStatusStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useLocalGitStatusStore.getState().forgetProject(projectId)
)

export function selectProjectLocalGitStatus(
  state: LocalGitStatusStoreState,
  projectId: string
): ProjectLocalGitStatus {
  return state.byProjectId[projectId] ?? EMPTY_LOCAL_GIT_STATUS
}
