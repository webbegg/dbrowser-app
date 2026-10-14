// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The root route composes the app shell the same way upstream does: the
 * command palette wraps the sidebar layout, which wraps the routed page. The
 * toast provider is mounted once, around everything. The first-run gate
 * holds everything back until settings load; `/welcome` renders outside the
 * shell.
 */
import { createRootRoute, Outlet, useLocation } from '@tanstack/react-router'

import { AppSidebarLayout } from '@renderer/components/AppSidebarLayout'
import { CommandPalette } from '@renderer/components/CommandPalette'
import { GlobalShortcuts } from '@renderer/components/GlobalShortcuts'
import { FirstRunGate } from '@renderer/components/onboarding/FirstRunGate'
import { PendingAddProjectOpener } from '@renderer/components/onboarding/PendingAddProjectOpener'
import { ProjectsSidebar } from '@renderer/components/ProjectsSidebar'
import { RightPanel } from '@renderer/components/RightPanel'
import { ToastProvider } from '@renderer/components/ui/toast'
import { WELCOME_PATH } from '@renderer/onboarding/firstRun.logic'

export const Route = createRootRoute({
  component: RootRouteView
})

function RootRouteView(): React.JSX.Element {
  const isWelcome = useLocation({ select: (location) => location.pathname === WELCOME_PATH })
  return (
    <ToastProvider>
      <FirstRunGate>
        {isWelcome ? (
          <Outlet />
        ) : (
          <>
            <GlobalShortcuts />
            <CommandPalette>
              <AppSidebarLayout sidebar={<ProjectsSidebar />}>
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
