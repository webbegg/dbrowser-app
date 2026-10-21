import { useEffect, useSyncExternalStore } from 'react'

// The project the window reports, kept for components outside the route
// tree's params (the titlebar's agent indicator).
let reportedProjectId: string | null = null
const reportedListeners = new Set<() => void>()

function setReportedProjectId(projectId: string | null): void {
  if (reportedProjectId === projectId) return
  reportedProjectId = projectId
  for (const listener of reportedListeners) listener()
}

function subscribeReported(listener: () => void): () => void {
  reportedListeners.add(listener)
  return () => {
    reportedListeners.delete(listener)
  }
}

/**
 * Tells main which project the window shows (`null` outside a project) on
 * mount and on every change, so the MCP tools can default to it.
 */
export function useReportActiveProject(activeProjectId: string | null): void {
  useEffect(() => {
    setReportedProjectId(activeProjectId)
    const bridge = (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
    bridge?.reportActiveProject(activeProjectId)
  }, [activeProjectId])
}

/** The project this window last reported with `useReportActiveProject`, or `null`. */
export function useReportedActiveProjectId(): string | null {
  return useSyncExternalStore(
    subscribeReported,
    () => reportedProjectId,
    () => null
  )
}
