import { useEffect } from 'react'

/**
 * Tells main which project the window shows (`null` outside a project) on
 * mount and on every change, so the MCP tools can default to it.
 */
export function useReportActiveProject(activeProjectId: string | null): void {
  useEffect(() => {
    const bridge = (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
    bridge?.reportActiveProject(activeProjectId)
  }, [activeProjectId])
}
