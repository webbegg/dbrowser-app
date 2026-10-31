// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The root route composes the app shell the same way upstream does: the
 * command palette wraps the sidebar layout, which wraps the routed page. The
 * toast provider is mounted once, around everything, with the clone toasts
 * (Git URL clones keep reporting while the palette is closed). The browser host
 * sits beside the routed page so the active workspace's embedded browser
 * survives route changes. Opening another project switches the active
 * workspace, and the switch dialog asks before stopping busy work. The
 * first-run gate holds everything back until settings load; `/welcome`
 * renders outside the shell.
 */
import { createRootRoute, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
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
import { SwitchWorkspaceDialog } from '@renderer/components/workspace/SwitchWorkspaceDialog'
import { useOpenWorkspace } from '@renderer/hooks/useOpenWorkspace'
import { WELCOME_PATH } from '@renderer/onboarding/firstRun.logic'
import { useProjectsStore } from '@renderer/projectsStore'

export const Route = createRootRoute({
  component: RootRouteView
})

function RootRouteView(): React.JSX.Element {
  const isWelcome = useLocation({ select: (location) => location.pathname === WELCOME_PATH })
  useReopenActiveWorkspace()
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
            <SwitchWorkspaceDialog />
          </>
        )}
      </FirstRunGate>
    </ToastProvider>
  )
}

/**
 * On launch the last active workspace comes back (main restored it with
 * nothing running): the home page opens its page instead, once.
 */
function useReopenActiveWorkspace(): void {
  const navigate = useNavigate()
  const isHome = useLocation({ select: (location) => location.pathname === '/' })
  const loaded = useActiveWorkspaceStore((state) => state.loaded)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const loadActiveWorkspace = useActiveWorkspaceStore((state) => state.load)
  const reopened = useRef(false)

  useEffect(() => {
    void loadActiveWorkspace()
  }, [loadActiveWorkspace])

  useEffect(() => {
    if (!loaded || reopened.current) return
    reopened.current = true
    if (isHome && activeProjectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId: activeProjectId } })
    }
  }, [activeProjectId, isHome, loaded, navigate])
}

const NO_PROJECTS: never[] = []

function ConnectedProjectsSidebar(): React.JSX.Element {
  const openWorkspace = useOpenWorkspace()
  const projects = useProjectsStore((state) => state.projects) ?? NO_PROJECTS
  const loadProjects = useProjectsStore((state) => state.load)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  return (
    <ProjectsSidebar
      projects={projects}
      activeProjectId={activeProjectId}
      onSelectProject={(project) => {
        void openWorkspace(project.id)
      }}
    />
  )
}
