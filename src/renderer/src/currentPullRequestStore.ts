/**
 * Each project's current branch and its pull request, as main last answered
 * them (see `shared/contracts/currentPullRequest.ts`). The right panel's
 * header reads it; the Merge button, the Checks tab and Create PR read the
 * same entry rather than asking GitHub again.
 *
 * A read keeps the previous answer on screen until the next one arrives, so
 * a refresh never flashes the header away, and reads of one project never
 * overlap: a refresh asked for while one is in flight is folded into it.
 * `force` asks main to skip its short GitHub cache (the window regaining
 * focus, or after a merge). Main's typed errors are kept as the answer; a
 * call that rejects (or no desktop bridge at all) is kept as `loadError`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'

export type CurrentPullRequestBridge = Pick<DesktopBridge, 'getCurrentPullRequest'>

export interface ProjectCurrentPullRequest {
  readonly response: CurrentPullRequestResponse | null
  readonly loadError: string | null
  readonly loading: boolean
}

export const EMPTY_CURRENT_PULL_REQUEST: ProjectCurrentPullRequest = {
  response: null,
  loadError: null,
  loading: false
}

export interface CurrentPullRequestStoreState {
  readonly byProjectId: Readonly<Record<string, ProjectCurrentPullRequest>>
  /** Reads the project's branch and pull request again; resolves once the answer is stored. */
  refresh: (projectId: string, options?: { readonly force?: boolean }) => Promise<void>
  forgetProject: (projectId: string) => void
}

const UNAVAILABLE = 'Pull requests are only available in the desktop app.'

export function createCurrentPullRequestStore(
  readBridge: () => Partial<CurrentPullRequestBridge> | undefined
): UseBoundStore<StoreApi<CurrentPullRequestStoreState>> {
  const inFlight = new Map<string, Promise<void>>()

  return create<CurrentPullRequestStoreState>()((set, get) => {
    const update = (projectId: string, change: Partial<ProjectCurrentPullRequest>): void =>
      set((state) => ({
        byProjectId: {
          ...state.byProjectId,
          [projectId]: {
            ...(state.byProjectId[projectId] ?? EMPTY_CURRENT_PULL_REQUEST),
            ...change
          }
        }
      }))

    const read = async (projectId: string, force: boolean): Promise<void> => {
      update(projectId, { loading: true })
      try {
        const getCurrentPullRequest = readBridge()?.getCurrentPullRequest
        if (!getCurrentPullRequest) throw new Error(UNAVAILABLE)
        const response = await getCurrentPullRequest({
          projectId,
          ...(force ? { refresh: true } : {})
        })
        if (!(projectId in get().byProjectId)) return
        update(projectId, { response, loadError: null, loading: false })
      } catch (cause) {
        if (!(projectId in get().byProjectId)) return
        update(projectId, { response: null, loadError: ipcErrorMessage(cause), loading: false })
      }
    }

    return {
      byProjectId: {},
      refresh: (projectId, options) => {
        const pending = inFlight.get(projectId)
        if (pending) return pending
        const next = read(projectId, options?.force === true).finally(() =>
          inFlight.delete(projectId)
        )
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

function readDesktopBridge(): Partial<CurrentPullRequestBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useCurrentPullRequestStore = createCurrentPullRequestStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useCurrentPullRequestStore.getState().forgetProject(projectId)
)

export function selectProjectCurrentPullRequest(
  state: CurrentPullRequestStoreState,
  projectId: string
): ProjectCurrentPullRequest {
  return state.byProjectId[projectId] ?? EMPTY_CURRENT_PULL_REQUEST
}
