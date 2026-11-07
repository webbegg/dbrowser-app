import { useMemo } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { MIN_AGENT_PANEL_WIDTH, useAgentPanelStore } from '@renderer/agentPanelStore'
import { useWindowWidth } from '@renderer/hooks/useWindowWidth'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import {
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  rightPanelWidth
} from '@renderer/rightPanelStore.logic'
import { fitWorkspacePanels, type WorkspaceFit } from '@renderer/workspaceLayout.logic'
import { useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'

/**
 * The widths the agent panel and the right panel render at in this window
 * (`null`: not rendered), following window resizes and every panel's state.
 * The shell and the right panel both read it, so they always agree.
 *
 * `rightProjectId` is the project whose right panel the page mounts, or
 * `null` on a page without one, where the panel takes no room. The agent
 * panel belongs to the active workspace.
 */
export function useWorkspaceFit(rightProjectId: string | null): WorkspaceFit {
  const windowWidth = useWindowWidth()
  const front = useWorkspaceLayoutStore((state) => state.front)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const agentOpen = useAgentPanelStore(
    (state) => activeProjectId !== null && state.openFor === activeProjectId
  )
  const storedAgentWidth = useAgentPanelStore((state) => state.width)
  const rightLayout = useRightPanelStore((state) =>
    rightProjectId === null ? null : selectProjectRightPanel(state, rightProjectId)
  )
  const rightOpen = rightLayout?.isOpen === true
  const storedRightWidth = rightLayout ? rightPanelWidth(rightLayout) : DEFAULT_RIGHT_PANEL_WIDTH

  return useMemo(
    () =>
      fitWorkspacePanels({
        windowWidth,
        front,
        agent: { open: agentOpen, width: storedAgentWidth, minWidth: MIN_AGENT_PANEL_WIDTH },
        right: { open: rightOpen, width: storedRightWidth, minWidth: MIN_RIGHT_PANEL_WIDTH }
      }),
    [windowWidth, front, agentOpen, storedAgentWidth, rightOpen, storedRightWidth]
  )
}
