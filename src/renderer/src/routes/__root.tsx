// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The root route composes the app shell the same way upstream does: the
 * command palette wraps the workspace shell (the icon rail, the launcher and
 * the routed page). The toast provider is mounted once, around everything,
 * with the clone toasts (Git URL clones keep reporting while the palette is
 * closed). The browser host sits beside the routed page so the active
 * workspace's embedded browser survives route changes. Opening another
 * project switches the active workspace, and the switch dialog asks before
 * stopping busy work; the pull request review drafts are connected to main
 * here, so a switch lists and closes the old workspace's review. The
 * first-run gate holds everything back until settings load; `/welcome`
 * renders outside the shell.
 */
import { createRootRoute, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { BrowserHost } from '@renderer/browser/BrowserHost'
import { CommandPalette } from '@renderer/components/CommandPalette'
import { GlobalShortcuts } from '@renderer/components/GlobalShortcuts'
import { FirstRunGate } from '@renderer/components/onboarding/FirstRunGate'
import { PendingAddProjectOpener } from '@renderer/components/onboarding/PendingAddProjectOpener'
import { ProjectCloneToastCoordinator } from '@renderer/components/projectClone/ProjectCloneToastCoordinator'
import { RightPanel } from '@renderer/components/RightPanel'
import { ToastProvider } from '@renderer/components/ui/toast'
import { SwitchWorkspaceDialog } from '@renderer/components/workspace/SwitchWorkspaceDialog'
import { WorkspaceShell } from '@renderer/components/workspace/WorkspaceShell'
import { usePullRequestReviewConnection } from '@renderer/hooks/usePullRequestReview'
import { WELCOME_PATH } from '@renderer/onboarding/firstRun.logic'

export const Route = createRootRoute({
  component: RootRouteView
})

function RootRouteView(): React.JSX.Element {
  const isWelcome = useLocation({ select: (location) => location.pathname === WELCOME_PATH })
  useReopenActiveWorkspace()
  usePullRequestReviewConnection()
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
              <WorkspaceShell>
                <Outlet />
                <RightPanel />
              </WorkspaceShell>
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
