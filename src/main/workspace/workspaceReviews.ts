/**
 * Pull request reviews held open in the app's windows. A review is written in
 * a window's memory and never reaches main until it is sent, so each window
 * reports the workspace whose review it holds unsent (pending comments, a
 * summary or an open comment box), or none. The switch preview reads it to
 * list the review as closing; the switch's `prReview` teardown closes it,
 * which tells every window to drop that workspace's review.
 */

export interface WorkspaceReviews {
  /** `windowId` now holds an unsent review for `projectId` (`null` for none). */
  report(windowId: number, projectId: string | null): void
  /** Forgets a window that closed or reloaded. */
  forget(windowId: number): void
  /** Whether any window holds an unsent review for `projectId`. */
  isOpen(projectId: string): boolean
  /** Closes `projectId`'s review in every window, reported open or not. */
  close(projectId: string): void
  /** Calls `listener` with each workspace whose review is closed. */
  subscribe(listener: (projectId: string) => void): () => void
}

export function createWorkspaceReviews(): WorkspaceReviews {
  const open = new Map<number, string>()
  const listeners = new Set<(projectId: string) => void>()

  return {
    report: (windowId, projectId) => {
      if (projectId === null) open.delete(windowId)
      else open.set(windowId, projectId)
    },
    forget: (windowId) => {
      open.delete(windowId)
    },
    isOpen: (projectId) => [...open.values()].includes(projectId),
    close: (projectId) => {
      for (const [windowId, reported] of open) if (reported === projectId) open.delete(windowId)
      for (const listener of listeners) listener(projectId)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
