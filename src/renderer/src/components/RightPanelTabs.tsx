// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The right panel's frame: a tab strip at titlebar height (it owns the
 * window's trailing corner, so it reserves the Windows/Linux controls overlay
 * and is a drag region in Electron) above the active tab's content.
 *
 * Upstream: `RightPanelTabs` of t3code (`apps/web/src/components/RightPanelTabs.tsx`),
 * with the same tab look. dbrowser has one fixed tab per kind, so there is
 * no add menu, reordering, closing, renaming or overflow scrolling; the
 * titlebar toggle hides the panel.
 */
import { Tabs } from '@base-ui/react/tabs'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { RIGHT_PANEL_KINDS, type RightPanelKind } from '@renderer/rightPanelStore'

interface RightPanelTab {
  readonly title: string
  readonly Icon: LucideIcon
}

const RIGHT_PANEL_TABS: Record<RightPanelKind, RightPanelTab> = {}

const SURFACE_CLASS = 'flex min-h-0 flex-1 flex-col outline-none'

export function RightPanelTabs({
  activeKind,
  onSelectKind,
  children
}: {
  /** `null` shows no tab: the panel is an empty shell while there are no kinds. */
  activeKind: RightPanelKind | null
  onSelectKind: (kind: RightPanelKind) => void
  /** The active tab's content. */
  children: ReactNode
}): React.JSX.Element {
  return (
    <Tabs.Root
      value={activeKind}
      onValueChange={(value: RightPanelKind | null) => {
        if (value !== null) onSelectKind(value)
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div
        className={cn(
          'flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 pr-3 pl-2',
          isElectron && 'drag-region wco:pr-(--workspace-native-controls-inset)'
        )}
        data-right-panel-tabbar
      >
        <Tabs.List
          aria-label="Right panel"
          className="flex min-w-0 flex-1 items-center gap-1"
          data-right-panel-tab-list
        >
          {RIGHT_PANEL_KINDS.map((kind) => {
            // Annotated: while there are no kinds the lookup is typed `never`.
            const { title, Icon }: RightPanelTab = RIGHT_PANEL_TABS[kind]
            return (
              <Tabs.Tab
                key={kind}
                value={kind}
                className={cn(
                  'flex h-6 max-w-36 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none',
                  'hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                  'data-[active]:bg-accent data-[active]:text-foreground',
                  isElectron && '[-webkit-app-region:no-drag]'
                )}
              >
                <Icon className="size-3 shrink-0" />
                <span className="truncate">{title}</span>
              </Tabs.Tab>
            )
          })}
        </Tabs.List>
      </div>
      {activeKind === null ? (
        <div className={SURFACE_CLASS} data-right-panel-surface-content>
          {children}
        </div>
      ) : (
        <Tabs.Panel value={activeKind} className={SURFACE_CLASS} data-right-panel-surface-content>
          {children}
        </Tabs.Panel>
      )}
    </Tabs.Root>
  )
}
