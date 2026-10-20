/**
 * Keeps the known preview partitions in step with the project list.
 * `will-attach-webview` is synchronous while the project list is read
 * asynchronously, so the partitions are filled from the initial read and
 * replaced on every change push. A push that lands before the initial read
 * resolves is newer than that read, so the read is then dropped.
 */
import type { PreviewPartitions } from './webviewSecurity'

type ProjectList = ReadonlyArray<{ readonly id: string }>

export function syncPreviewPartitions(options: {
  /** `projectService.list`. */
  readonly list: () => Promise<ProjectList>
  /** `projectService.subscribe`; returns the unsubscribe function. */
  readonly subscribe: (listener: (projects: ProjectList) => void) => () => void
  readonly partitions: Pick<PreviewPartitions, 'sync'>
  readonly warn?: (message: string, cause?: unknown) => void
}): () => void {
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const ids = (projects: ProjectList): string[] => projects.map(({ id }) => id)
  let pushed = false
  const unsubscribe = options.subscribe((projects) => {
    pushed = true
    options.partitions.sync(ids(projects))
  })
  options
    .list()
    .then((projects) => {
      if (!pushed) options.partitions.sync(ids(projects))
    })
    .catch((cause: unknown) => warn('Could not read the projects.', cause))
  return unsubscribe
}
