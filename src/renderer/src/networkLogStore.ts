/**
 * The Network tab's log per project: the requests of the project's embedded
 * browser, as main keeps them (`guestNetwork.ts`). A pending request
 * completes in place: main pushes the same `seq` again with its new fields.
 * Credential headers arrive masked.
 */
import {
  PREVIEW_NETWORK_CAPACITY,
  type PreviewNetworkEntry
} from '@shared/contracts/previewNetwork'
import { createLogStore, readDesktopLogBridge } from './logStore'
import { useProjectsStore, watchRemovedProjects } from './projectsStore'

export const useNetworkLogStore = createLogStore<PreviewNetworkEntry>(readDesktopLogBridge, {
  name: 'network',
  capacity: PREVIEW_NETWORK_CAPACITY,
  read: (bridge, projectId, since) => bridge.readPreviewNetwork?.({ projectId, since }),
  subscribe: (bridge, listener) => bridge.onPreviewNetwork?.(listener)
})

watchRemovedProjects(useProjectsStore, (projectId) =>
  useNetworkLogStore.getState().forgetProject(projectId)
)
