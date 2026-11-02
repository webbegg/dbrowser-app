/**
 * The right panel's file area: a compact tab row (All files, Changes,
 * Checks and Review, with a list/tree toggle at its trailing edge) above
 * the active tab's content. The tabs are empty shells for now; later
 * slices fill each one.
 */
import { Tabs } from '@base-ui/react/tabs'
import { EyeIcon, FolderTreeIcon, ListIcon } from 'lucide-react'
import { useState } from 'react'

import { Toggle, ToggleGroup } from '@renderer/components/ui/toggle-group'
import { cn } from '@renderer/lib/utils'
import { RIGHT_PANEL_FILE_TABS, type RightPanelFileTab } from '@renderer/rightPanelStore'

const FILE_TAB_TITLES: Record<RightPanelFileTab, string> = {
  allFiles: 'All files',
  changes: 'Changes',
  checks: 'Checks',
  review: 'Review'
}

type FileView = 'list' | 'tree'

export function RightPanelFileTabs({
  activeTab,
  onSelectTab
}: {
  activeTab: RightPanelFileTab
  onSelectTab: (tab: RightPanelFileTab) => void
}): React.JSX.Element {
  const [view, setView] = useState<FileView>('list')
  return (
    <Tabs.Root
      value={activeTab}
      onValueChange={(value: RightPanelFileTab) => onSelectTab(value)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div
        className="flex h-8 shrink-0 items-center gap-1 border-border border-b px-2"
        data-right-panel-region="file-tabs"
      >
        <Tabs.List aria-label="Files" className="flex min-w-0 flex-1 items-center gap-0.5">
          {RIGHT_PANEL_FILE_TABS.map((tab) => (
            <Tabs.Tab
              key={tab}
              value={tab}
              className={cn(
                'flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-muted-foreground text-xs outline-none',
                'hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                'data-[active]:bg-accent data-[active]:font-medium data-[active]:text-foreground'
              )}
            >
              {FILE_TAB_TITLES[tab]}
              {tab === 'review' ? <EyeIcon aria-hidden className="size-3 shrink-0" /> : null}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <ToggleGroup
          aria-label="File view"
          variant="default"
          size="xs"
          value={[view]}
          onValueChange={(next) => {
            const [picked] = next as FileView[]
            if (picked) setView(picked)
          }}
        >
          <Toggle value="list" aria-label="List view">
            <ListIcon className="size-3.5" />
          </Toggle>
          <Toggle value="tree" aria-label="Tree view">
            <FolderTreeIcon className="size-3.5" />
          </Toggle>
        </ToggleGroup>
      </div>
      <Tabs.Panel
        value={activeTab}
        className="flex min-h-0 flex-1 flex-col overflow-auto outline-none"
        data-right-panel-region="file-content"
      />
    </Tabs.Root>
  )
}
