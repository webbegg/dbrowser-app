/**
 * Each project's local changes, as main last answered them (see
 * `shared/contracts/localChanges.ts`). The right panel reads them for the
 * Changes tab and its count. Reads follow `projectReadStore`: the previous
 * answer stays on screen until the next one arrives, and reads of one
 * project never overlap.
 */
import type { DesktopBridge } from '@shared/contracts'
import type { LocalChangesResponse } from '@shared/contracts/localChanges'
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

export type LocalChangesBridge = Pick<DesktopBridge, 'getLocalChanges'>
export type ProjectLocalChanges = ProjectRead<LocalChangesResponse>
export type LocalChangesStoreState = ProjectReadStoreState<LocalChangesResponse>

export const EMPTY_LOCAL_CHANGES: ProjectLocalChanges = EMPTY_PROJECT_READ

const UNAVAILABLE = 'Changes are only available in the desktop app.'

export function createLocalChangesStore(
  readBridge: () => Partial<LocalChangesBridge> | undefined
): ProjectReadStore<LocalChangesResponse> {
  return createProjectReadStore((projectId) => {
    const getLocalChanges = readBridge()?.getLocalChanges
    if (!getLocalChanges) return Promise.reject(new Error(UNAVAILABLE))
    return getLocalChanges({ projectId })
  })
}

export const useLocalChangesStore = createLocalChangesStore(readDesktopBridge)

forgetRemovedProjects(useLocalChangesStore)

export function selectProjectLocalChanges(
  state: LocalChangesStoreState,
  projectId: string
): ProjectLocalChanges {
  return selectProjectRead(state, projectId)
}
