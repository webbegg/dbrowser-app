/**
 * The titlebar's "agent is driving" badge: shown while a coding agent drives
 * the project's browser through dbrowser's MCP tools (a Playwright session
 * is connected), so the user knows clicks and typing in the page may come
 * from the agent. It is a status, not a control.
 */
import { BotIcon } from 'lucide-react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { isProjectDriven, useAgentDrivingProjectIds } from '@renderer/hooks/useAgentDriving'
import { Badge } from './ui/badge'

export function AgentDrivingIndicator({
  driving
}: {
  readonly driving: boolean
}): React.JSX.Element | null {
  if (!driving) return null
  return (
    <Badge
      variant="info"
      size="control"
      role="status"
      aria-label="An agent is driving this project's browser"
    >
      <BotIcon aria-hidden="true" />
      <span>Agent driving</span>
    </Badge>
  )
}

/** The badge for the active workspace. */
export function ActiveProjectAgentDrivingIndicator(): React.JSX.Element | null {
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const drivingProjectIds = useAgentDrivingProjectIds()
  return <AgentDrivingIndicator driving={isProjectDriven(drivingProjectIds, activeProjectId)} />
}
