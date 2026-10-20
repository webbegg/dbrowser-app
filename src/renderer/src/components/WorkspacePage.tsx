/**
 * The frame every shell page shares: the sidebar inset, the 52px titlebar with
 * the page title (or, with `titlebar`, the page's own controls in its place),
 * optional actions and the right-panel toggle (tied to the page's project;
 * disabled on pages without one), a scrolling
 * content column (or, with `fill`, a full-bleed area that does not scroll,
 * for the project browser), and an optional footer (the project terminal
 * drawer) that takes its height out of that column instead of covering it.
 */
import type { ReactNode } from 'react'

import { isElectron } from '@renderer/lib/env'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanelToggle } from './RightPanel'
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from './WorkspaceBreadcrumb'
import { WorkspacePageContainer, type WorkspacePageWidth } from './WorkspacePageContainer'
import { WorkspacePageHeader } from './WorkspacePageHeader'
import { SidebarInset } from './ui/sidebar'

export function WorkspacePage({
  title,
  width = 'readable',
  contentClassName,
  fill = false,
  titlebar,
  headerActions,
  footer,
  rightPanelProjectId = null,
  children
}: {
  title: string
  width?: WorkspacePageWidth
  contentClassName?: string
  /** The children fill the area between titlebar and footer, edge to edge, without scrolling. */
  fill?: boolean
  /**
   * Replaces the title in the titlebar (the title stays as a hidden heading).
   * It sits between the sidebar inset and `headerActions`; the titlebar is
   * its positioned ancestor.
   */
  titlebar?: ReactNode
  /** Rendered in the titlebar, before the right-panel toggle. */
  headerActions?: ReactNode
  /** Rendered below the scrolling content, at full width. */
  footer?: ReactNode
  /** The project whose right panel the titlebar toggle opens; none disables it. */
  rightPanelProjectId?: string | null
  children: ReactNode
}): React.JSX.Element {
  const rightPanelOpen = useRightPanelStore(
    (state) =>
      rightPanelProjectId !== null && selectProjectRightPanel(state, rightPanelProjectId).isOpen
  )
  return (
    <SidebarInset className="isolate h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader
          electron={isElectron}
          reserveNativeControls={!rightPanelOpen}
          className="relative"
        >
          {titlebar === undefined ? (
            <>
              <WorkspaceBreadcrumb ariaLabel={`${title} breadcrumb`}>
                <WorkspaceBreadcrumbItem current>
                  <h1 className="truncate">{title}</h1>
                </WorkspaceBreadcrumbItem>
              </WorkspaceBreadcrumb>
              <div className="min-w-0 flex-1" />
            </>
          ) : (
            <>
              <h1 className="sr-only">{title}</h1>
              {titlebar}
            </>
          )}
          {headerActions}
          <RightPanelToggle projectId={rightPanelProjectId} />
        </WorkspacePageHeader>
        {fill ? (
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        ) : (
          <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width={width} className={contentClassName}>
              {children}
            </WorkspacePageContainer>
          </div>
        )}
        {footer}
      </div>
    </SidebarInset>
  )
}
