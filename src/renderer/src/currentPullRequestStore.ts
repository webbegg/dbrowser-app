/**
 * Each project's current branch and its pull request, as main last answered
 * them (see `shared/contracts/currentPullRequest.ts`). The right panel's
 * header reads it; the Merge button, the Checks tab and Create PR read the
 * same entry rather than asking GitHub again.
 *
 * Reads follow `projectReadStore`: the previous answer stays on screen until
 * the next one arrives, and reads of one project never overlap. `force` asks
 * main to skip its short GitHub cache (the window regaining focus, or after
 * a merge).
 */
import type { DesktopBridge } from '@shared/contracts'
import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import {
  createProjectReadStore,
  EMPTY_PROJECT_READ,
  forgetRemovedProjects,
  readDesktopBridge,
  selectProjectRead,
  type ProjectRead,
  type ProjectReadStore,
  type ProjectReadStoreState
} from './projectReadStore'

export type CurrentPullRequestBridge = Pick<DesktopBridge, 'getCurrentPullRequest'>
export type ProjectCurrentPullRequest = ProjectRead<CurrentPullRequestResponse>
export type CurrentPullRequestStoreState = ProjectReadStoreState<CurrentPullRequestResponse>

export const EMPTY_CURRENT_PULL_REQUEST: ProjectCurrentPullRequest = EMPTY_PROJECT_READ

const UNAVAILABLE = 'Pull requests are only available in the desktop app.'

export function createCurrentPullRequestStore(
  readBridge: () => Partial<CurrentPullRequestBridge> | undefined
): ProjectReadStore<CurrentPullRequestResponse> {
  return createProjectReadStore((projectId, { force }) => {
    const getCurrentPullRequest = readBridge()?.getCurrentPullRequest
    if (!getCurrentPullRequest) return Promise.reject(new Error(UNAVAILABLE))
    return getCurrentPullRequest({ projectId, ...(force ? { refresh: true } : {}) })
  })
}

export const useCurrentPullRequestStore = createCurrentPullRequestStore(readDesktopBridge)

forgetRemovedProjects(useCurrentPullRequestStore)

export function selectProjectCurrentPullRequest(
  state: CurrentPullRequestStoreState,
  projectId: string
): ProjectCurrentPullRequest {
  return selectProjectRead(state, projectId)
}
