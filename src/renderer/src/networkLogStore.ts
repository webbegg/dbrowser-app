/**
 * The Network tab's log per project: the requests of the project's embedded
 * browser, as main keeps them (`guestNetwork.ts`). A pending request
 * completes in place: main pushes the same `seq` again with its new fields.
 * Credential headers arrive masked.
 */
import {
  decodePreviewNetworkBatch,
  decodePreviewNetworkRead,
  PREVIEW_NETWORK_CAPACITY,
  type PreviewNetworkEntry
} from '@shared/contracts/previewNetwork'
import { createLogStore, readDesktopLogBridge } from './logStore'
import { useProjectsStore, watchRemovedProjects } from './projectsStore'

/** A read tagged with the project it was made for (main's read does not name it). */
interface TaggedRead {
  readonly projectId: string
  readonly read: unknown
}

function isTaggedRead(value: unknown): value is TaggedRead {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { projectId?: unknown }).projectId === 'string'
  )
}

export const useNetworkLogStore = createLogStore<PreviewNetworkEntry>(readDesktopLogBridge, {
  name: 'network',
  capacity: PREVIEW_NETWORK_CAPACITY,
  read: (bridge, projectId, since) =>
    bridge
      .readPreviewNetwork?.({ projectId, since })
      .then((read): TaggedRead => ({ projectId, read })),
  decodeRead: (raw) => {
    if (!isTaggedRead(raw)) return null
    const read = decodePreviewNetworkRead(raw.read)
    return read ? { projectId: raw.projectId, entries: read.entries, dropped: read.dropped } : null
  },
  subscribe: (bridge, listener) => bridge.onPreviewNetwork?.(listener),
  decodeBatch: decodePreviewNetworkBatch
})

watchRemovedProjects(useProjectsStore, (projectId) =>
  useNetworkLogStore.getState().forgetProject(projectId)
)
