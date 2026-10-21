import { useEffect, useState } from 'react'

import type { DesktopBridge } from '@shared/contracts'

const NO_PROJECTS: ReadonlyArray<string> = []

/** Whether `projectId` is among the projects an agent drives. */
export function isProjectDriven(
  drivingProjectIds: ReadonlyArray<string>,
  projectId: string | null
): boolean {
  return projectId !== null && drivingProjectIds.includes(projectId)
}

/**
 * The projects an agent drives through dbrowser's MCP tools (main pushes
 * them; the bridge replays the latest push on subscribe). Empty without the
 * desktop bridge.
 */
export function useAgentDrivingProjectIds(): ReadonlyArray<string> {
  const [projectIds, setProjectIds] = useState<ReadonlyArray<string>>(NO_PROJECTS)
  useEffect(() => {
    const bridge = (window as { desktopBridge?: Partial<DesktopBridge> }).desktopBridge
    return bridge?.onAgentDriving?.((snapshot) => setProjectIds(snapshot.projectIds))
  }, [])
  return projectIds
}
