/**
 * Each project's local git status, as main last answered it (see
 * `LocalGitStatus` in `shared/contracts/localChanges.ts`): how many files have
 * uncommitted changes and how many commits no remote has yet. The Checks tab
 * reads it. Reads follow `projectReadStore`: the previous answer stays on
 * screen until the next one arrives, and reads of one project never overlap.
 */
import type { DesktopBridge } from '@shared/contracts'
import type { LocalGitStatusResponse } from '@shared/contracts/localChanges'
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

export type LocalGitStatusBridge = Pick<DesktopBridge, 'getLocalGitStatus'>
export type ProjectLocalGitStatus = ProjectRead<LocalGitStatusResponse>
export type LocalGitStatusStoreState = ProjectReadStoreState<LocalGitStatusResponse>

export const EMPTY_LOCAL_GIT_STATUS: ProjectLocalGitStatus = EMPTY_PROJECT_READ

const UNAVAILABLE = 'Git status is only available in the desktop app.'

export function createLocalGitStatusStore(
  readBridge: () => Partial<LocalGitStatusBridge> | undefined
): ProjectReadStore<LocalGitStatusResponse> {
  return createProjectReadStore((projectId) => {
    const getLocalGitStatus = readBridge()?.getLocalGitStatus
    if (!getLocalGitStatus) return Promise.reject(new Error(UNAVAILABLE))
    return getLocalGitStatus({ projectId })
  })
}

export const useLocalGitStatusStore = createLocalGitStatusStore(readDesktopBridge)

forgetRemovedProjects(useLocalGitStatusStore)

export function selectProjectLocalGitStatus(
  state: LocalGitStatusStoreState,
  projectId: string
): ProjectLocalGitStatus {
  return selectProjectRead(state, projectId)
}
