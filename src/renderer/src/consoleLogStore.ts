/**
 * The Console tab's log per project: the warnings and errors of the
 * project's embedded browser, as main keeps them (`guestConsoles.ts`).
 */
import {
  decodePreviewConsoleBatch,
  decodePreviewConsoleRead,
  PREVIEW_CONSOLE_CAPACITY,
  type PreviewConsoleEntry
} from '@shared/contracts/previewConsole'
import { createLogStore, readDesktopLogBridge } from './logStore'
import { useProjectsStore, watchRemovedProjects } from './projectsStore'

export const useConsoleLogStore = createLogStore<PreviewConsoleEntry>(readDesktopLogBridge, {
  name: 'console',
  capacity: PREVIEW_CONSOLE_CAPACITY,
  read: (bridge, projectId, since) => bridge.readPreviewConsole?.({ projectId, since }),
  decodeRead: decodePreviewConsoleRead,
  subscribe: (bridge, listener) => bridge.onPreviewConsole?.(listener),
  decodeBatch: decodePreviewConsoleBatch,
  keep: (entry) => entry.level === 'warning' || entry.level === 'error'
})

watchRemovedProjects(useProjectsStore, (projectId) =>
  useConsoleLogStore.getState().forgetProject(projectId)
)
