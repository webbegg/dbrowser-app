// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The root route composes the app shell the same way upstream does: the
 * command palette wraps the sidebar layout, which wraps the routed page. The
 * toast provider is mounted once, around everything.
 */
import { createRootRoute, Outlet } from '@tanstack/react-router'

import { AppSidebarLayout } from '@renderer/components/AppSidebarLayout'
import { CommandPalette } from '@renderer/components/CommandPalette'
import { GlobalShortcuts } from '@renderer/components/GlobalShortcuts'
import { ProjectsSidebar } from '@renderer/components/ProjectsSidebar'
import { RightPanel } from '@renderer/components/RightPanel'
import { ToastProvider } from '@renderer/components/ui/toast'

export const Route = createRootRoute({
  component: RootRouteView
})

function RootRouteView(): React.JSX.Element {
  return (
    <ToastProvider>
      <GlobalShortcuts />
      <CommandPalette>
        <AppSidebarLayout sidebar={<ProjectsSidebar />}>
          <Outlet />
          <RightPanel />
        </AppSidebarLayout>
      </CommandPalette>
    </ToastProvider>
  )
}
