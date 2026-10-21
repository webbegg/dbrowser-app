// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The root route composes the app shell the same way upstream does: the
 * command palette wraps the sidebar layout, which wraps the routed page. The
 * toast provider is mounted once, around everything, with the clone toasts
 * (Git URL clones keep reporting while the palette is closed). The browser host
 * sits beside the routed page so each project's embedded browser survives
 * route changes. The first-run gate holds everything back until settings
 * load; `/welcome` renders outside the shell.
 */
import {
  createRootRoute,
  Outlet,
  useLocation,
  useNavigate,
  useParams
} from '@tanstack/react-router'
import { useEffect } from 'react'

import { BrowserHost } from '@renderer/browser/BrowserHost'
import { AppSidebarLayout } from '@renderer/components/AppSidebarLayout'
import { CommandPalette } from '@renderer/components/CommandPalette'
import { GlobalShortcuts } from '@renderer/components/GlobalShortcuts'
import { FirstRunGate } from '@renderer/components/onboarding/FirstRunGate'
import { PendingAddProjectOpener } from '@renderer/components/onboarding/PendingAddProjectOpener'
import { ProjectCloneToastCoordinator } from '@renderer/components/projectClone/ProjectCloneToastCoordinator'
import { ProjectsSidebar } from '@renderer/components/ProjectsSidebar'
import { RightPanel } from '@renderer/components/RightPanel'
import { ToastProvider } from '@renderer/components/ui/toast'
import { useReportActiveProject } from '@renderer/hooks/useReportActiveProject'
import { WELCOME_PATH } from '@renderer/onboarding/firstRun.logic'
import { useProjectsStore } from '@renderer/projectsStore'

export const Route = createRootRoute({
  component: RootRouteView
})

function RootRouteView(): React.JSX.Element {
  const isWelcome = useLocation({ select: (location) => location.pathname === WELCOME_PATH })
  // The MCP tools default to the project on screen.
  useReportActiveProject(useParams({ strict: false, select: (params) => params.projectId ?? null }))
  return (
    <ToastProvider>
      <ProjectCloneToastCoordinator />
      <FirstRunGate>
        {isWelcome ? (
          <Outlet />
        ) : (
          <>
            <GlobalShortcuts />
            <BrowserHost />
            <CommandPalette>
              <AppSidebarLayout sidebar={<ConnectedProjectsSidebar />}>
                <Outlet />
                <RightPanel />
              </AppSidebarLayout>
            </CommandPalette>
            <PendingAddProjectOpener />
          </>
        )}
      </FirstRunGate>
    </ToastProvider>
  )
}

const NO_PROJECTS: never[] = []

function ConnectedProjectsSidebar(): React.JSX.Element {
  const navigate = useNavigate()
  const projects = useProjectsStore((state) => state.projects) ?? NO_PROJECTS
  const loadProjects = useProjectsStore((state) => state.load)
  const activeProjectId = useParams({
    strict: false,
    select: (params) => params.projectId ?? null
  })

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  return (
    <ProjectsSidebar
      projects={projects}
      activeProjectId={activeProjectId}
      onSelectProject={(project) => {
        void navigate({ to: '/projects/$projectId', params: { projectId: project.id } })
      }}
    />
  )
}
