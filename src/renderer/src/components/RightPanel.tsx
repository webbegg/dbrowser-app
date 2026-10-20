/**
 * The workspace's right panel and its titlebar toggle. The panel is a
 * placeholder until the preview, terminal and pull-request surfaces land; the
 * store already tracks which of them is active.
 */
import { PanelRightIcon } from 'lucide-react'

import { DEFAULT_RESOLVED_KEYBINDINGS, shortcutLabelForCommand } from '@shared/keybindings'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { useRightPanelStore, type RightPanelKind } from '@renderer/rightPanelStore'
import { PanelLayoutControls } from './PanelLayoutControls'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'

const RIGHT_PANEL_TITLES: Record<RightPanelKind, string> = {
  preview: 'Preview',
  terminal: 'Terminal',
  'pull-request': 'Pull request'
}

/** The titlebar toggle every workspace page shows at its trailing edge. */
export function RightPanelToggle(): React.JSX.Element {
  const isOpen = useRightPanelStore((state) => state.isOpen)
  const toggleVisibility = useRightPanelStore((state) => state.toggleVisibility)
  return (
    <PanelLayoutControls
      rightPanelAvailable
      rightPanelOpen={isOpen}
      rightPanelShortcutLabel={shortcutLabelForCommand(
        DEFAULT_RESOLVED_KEYBINDINGS,
        'rightPanel.toggle'
      )}
      onToggleRightPanel={toggleVisibility}
    />
  )
}

export function RightPanel(): React.JSX.Element | null {
  const isOpen = useRightPanelStore((state) => state.isOpen)
  const activeKind = useRightPanelStore((state) => state.activeKind)
  if (!isOpen) return null

  return (
    <aside
      aria-label="Right panel"
      className="flex h-dvh w-[min(28rem,40vw)] shrink-0 flex-col border-l border-border bg-background"
      data-right-panel=""
    >
      {/* The panel owns the window's trailing corner, so it reserves the
          Windows/Linux controls overlay instead of the page header. */}
      <div
        className={cn(
          'flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 px-3 text-sm font-medium wco:pr-(--workspace-native-controls-inset)',
          isElectron && 'drag-region'
        )}
      >
        {activeKind ? RIGHT_PANEL_TITLES[activeKind] : 'Panel'}
      </div>
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <PanelRightIcon />
          </EmptyMedia>
          <EmptyTitle>Nothing open yet</EmptyTitle>
          <EmptyDescription>
            Previews, terminals and pull requests open here once a project is running.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </aside>
  )
}
