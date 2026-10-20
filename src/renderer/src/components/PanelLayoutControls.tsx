// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Only the right-panel toggle is ported; the thread-details and terminal
// toggles arrive with their surfaces.
import { PanelRightIcon } from 'lucide-react'
import { memo } from 'react'

import { Toggle } from './ui/toggle'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip'

export interface PanelLayoutControlsProps {
  rightPanelAvailable: boolean
  rightPanelOpen: boolean
  rightPanelShortcutLabel: string | null
  rightPanelUnavailableLabel?: string
  onToggleRightPanel: () => void
}

export const PanelLayoutControls = memo(function PanelLayoutControls({
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  rightPanelUnavailableLabel = 'Right panel is unavailable',
  onToggleRightPanel
}: PanelLayoutControlsProps) {
  return (
    <div
      className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      <Tooltip>
        <TooltipTrigger render={<span className="flex shrink-0" />}>
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={rightPanelOpen}
            onPressedChange={onToggleRightPanel}
            aria-label="Toggle right panel"
            variant="ghost"
            size="sm"
            disabled={!rightPanelAvailable}
          >
            <PanelRightIcon className="size-4" />
          </Toggle>
        </TooltipTrigger>
        <TooltipPopup side="bottom">
          {rightPanelAvailable
            ? `Toggle right panel${rightPanelShortcutLabel ? ` (${rightPanelShortcutLabel})` : ''}`
            : rightPanelUnavailableLabel}
        </TooltipPopup>
      </Tooltip>
    </div>
  )
})
