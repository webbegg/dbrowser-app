/**
 * The app shell around every page: the workspace rail, the routed page and,
 * over everything, the workspace launcher. With no active workspace the
 * launcher is the home screen; otherwise the rail's avatar opens it, and it
 * closes again once the active workspace changes.
 *
 * The agent panel, when shown for the active workspace, sits between the
 * rail and the page. It renders the width the window leaves it beside the
 * right panel (`useWorkspaceFit`, the same fit the right panel renders from);
 * hidden for lack of room it is not rendered, and its session keeps running.
 *
 * Pages still sit in a collapsed sidebar provider, which their titlebars key
 * off; the macOS traffic lights sit in the titlebar strip above the rail,
 * so titlebar content starts at the page's own edge.
 */
import { useLocation } from '@tanstack/react-router'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useAgentPanelStore } from '@renderer/agentPanelStore'
import { AgentPanel } from '@renderer/components/agent/AgentPanel'
import { NavigationHistoryShortcuts } from '@renderer/components/NavigationHistoryShortcuts'
import { SidebarProvider } from '@renderer/components/ui/sidebar'
import { useWorkspaceFit } from '@renderer/hooks/useWorkspaceFit'
import { useProjectsStore } from '@renderer/projectsStore'
import { useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'
import { WorkspaceLauncher } from './WorkspaceLauncher'
import { WorkspaceRail } from './WorkspaceRail'

const PAGE_STYLE = { '--workspace-titlebar-content-left': '16px' } as CSSProperties

export function WorkspaceShell({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const loadProjects = useProjectsStore((state) => state.load)
  const loaded = useActiveWorkspaceStore((state) => state.loaded)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const agentPanelFor = useAgentPanelStore((state) => state.openFor)
  const rightPanelFor = useWorkspaceLayoutStore((state) => state.rightProjectId)
  const { agentWidth } = useWorkspaceFit(rightPanelFor)
  const isHomeRoute = useLocation({ select: (location) => location.pathname === '/' })
  // The launcher stays open for the workspace it was opened from.
  const [openedFrom, setOpenedFrom] = useState<{ readonly projectId: string | null } | null>(null)

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  const isHome = loaded && activeProjectId === null && isHomeRoute
  const showLauncher = isHome || openedFrom?.projectId === activeProjectId

  return (
    <div className="flex h-dvh min-h-0 w-full">
      <WorkspaceRail onOpenLauncher={() => setOpenedFrom({ projectId: activeProjectId })} />
      {activeProjectId !== null && agentPanelFor === activeProjectId && agentWidth !== null ? (
        <AgentPanel projectId={activeProjectId} width={agentWidth} />
      ) : null}
      <SidebarProvider className="h-dvh! min-h-0! min-w-0 flex-1" open={false} style={PAGE_STYLE}>
        {children}
      </SidebarProvider>
      {showLauncher ? (
        <WorkspaceLauncher closable={!isHome} onClose={() => setOpenedFrom(null)} />
      ) : null}
      <NavigationHistoryShortcuts />
    </div>
  )
}
