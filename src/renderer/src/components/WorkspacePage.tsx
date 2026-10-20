/**
 * The frame every shell page shares: the sidebar inset, the 52px titlebar with
 * the page title and the right-panel toggle, and a scrolling content column.
 */
import type { ReactNode } from 'react'

import { isElectron } from '@renderer/lib/env'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanelToggle } from './RightPanel'
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from './WorkspaceBreadcrumb'
import { WorkspacePageContainer, type WorkspacePageWidth } from './WorkspacePageContainer'
import { WorkspacePageHeader } from './WorkspacePageHeader'
import { SidebarInset } from './ui/sidebar'

export function WorkspacePage({
  title,
  width = 'readable',
  contentClassName,
  children
}: {
  title: string
  width?: WorkspacePageWidth
  contentClassName?: string
  children: ReactNode
}): React.JSX.Element {
  const rightPanelOpen = useRightPanelStore((state) => state.isOpen)
  return (
    <SidebarInset className="isolate h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron} reserveNativeControls={!rightPanelOpen}>
          <WorkspaceBreadcrumb ariaLabel={`${title} breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{title}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <RightPanelToggle />
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width={width} className={contentClassName}>
            {children}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  )
}
