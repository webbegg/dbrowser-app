// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import type { ComponentPropsWithoutRef } from 'react'

import { cn } from '../lib/utils'
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from '../workspaceTitlebar'
import { ActiveProjectAgentDrivingIndicator } from './AgentDrivingIndicator'

/**
 * Shared workspace top-bar geometry. The height is `!important` so callers cannot
 * grow the bar and pull its content off the sidebar header's center line. The
 * agent driving badge for the project on screen sits at its trailing edge.
 */
export function WorkspacePageHeader({
  electron = false,
  reserveNativeControls = electron,
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<'header'> & {
  readonly electron?: boolean
  readonly reserveNativeControls?: boolean
}) {
  return (
    <header
      className={cn(
        'flex h-[var(--workspace-topbar-height)]! min-h-[var(--workspace-topbar-height)]! max-h-[var(--workspace-topbar-height)]! shrink-0 items-center gap-3 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) [[data-panel-animations=true]_&]:motion-safe:transition-[padding-left,padding-right] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out',
        electron && 'drag-region',
        reserveNativeControls && 'wco:pr-(--workspace-native-controls-inset)',
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        className
      )}
      {...props}
    >
      {children}
      <ActiveProjectAgentDrivingIndicator />
    </header>
  )
}
