/**
 * The right panel's file area: a compact tab row (All files, Changes,
 * Checks and Review, with a list/tree toggle at its trailing edge while
 * Changes is shown) above
 * the active tab's content. Changes lists the project's local changes and
 * carries their count on its label. The panel keeps them live from any file
 * tab, so the count stays true: they are read when the panel opens, when
 * Changes is shown, when the window regains focus, and every few seconds
 * while the window is visible; All files browses the project's files; Checks
 * gathers the branch's merge readiness (CI checks, unresolved review threads
 * and local git status). The list/tree toggle lays Changes out as a flat
 * list or a folder tree (it shows only there, the one view it switches), and
 * is remembered per project with the rest of the panel's layout. Review asks
 * the agent to review the changes.
 */
import { Tabs } from '@base-ui/react/tabs'
import { EyeIcon, FolderTreeIcon, ListIcon } from 'lucide-react'

import { Toggle, ToggleGroup } from '@renderer/components/ui/toggle-group'
import { cn } from '@renderer/lib/utils'
import { selectProjectLocalChanges, useLocalChangesStore } from '@renderer/localChangesStore'
import {
  RIGHT_PANEL_FILE_TABS,
  selectProjectRightPanel,
  useRightPanelStore,
  type RightPanelChangesView,
  type RightPanelFileTab
} from '@renderer/rightPanelStore'
import { AllFilesTab } from './AllFilesTab'
import { ChangesTab } from './ChangesTab'
import { ChecksTab } from './ChecksTab'
import { CHANGES_REFRESH_INTERVAL_MS, changesCount } from './changesTab.logic'
import { ReviewTab } from './ReviewTab'
import { useLiveProjectRead } from './useLiveProjectRead'

const FILE_TAB_TITLES: Record<RightPanelFileTab, string> = {
  allFiles: 'All files',
  changes: 'Changes',
  checks: 'Checks',
  review: 'Review'
}

export function RightPanelFileTabs({
  projectId,
  activeTab,
  onSelectTab
}: {
  projectId: string
  activeTab: RightPanelFileTab
  onSelectTab: (tab: RightPanelFileTab) => void
}): React.JSX.Element {
  const view = useRightPanelStore((state) => selectProjectRightPanel(state, projectId).changesView)
  const setView = useRightPanelStore((state) => state.setChangesView)
  const refreshChanges = useLocalChangesStore((state) => state.refresh)
  const count = useLocalChangesStore((state) =>
    changesCount(selectProjectLocalChanges(state, projectId))
  )
  useLiveProjectRead(refreshChanges, projectId, {
    intervalMs: CHANGES_REFRESH_INTERVAL_MS,
    rereadKey: activeTab === 'changes' ? 'changes shown' : 'changes hidden'
  })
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
              {tab === 'changes' && count !== null ? (
                <span
                  className="rounded-sm bg-muted px-1 text-[10px] text-muted-foreground tabular-nums leading-4"
                  data-changes-count=""
                >
                  {count}
                </span>
              ) : null}
              {tab === 'review' ? <EyeIcon aria-hidden className="size-3 shrink-0" /> : null}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {activeTab === 'changes' ? (
          <ToggleGroup
            aria-label="File view"
            variant="default"
            size="xs"
            value={[view]}
            onValueChange={(next) => {
              const [picked] = next as RightPanelChangesView[]
              if (picked) setView(projectId, picked)
            }}
          >
            <Toggle value="list" aria-label="List view">
              <ListIcon className="size-3.5" />
            </Toggle>
            <Toggle value="tree" aria-label="Tree view">
              <FolderTreeIcon className="size-3.5" />
            </Toggle>
          </ToggleGroup>
        ) : null}
      </div>
      <Tabs.Panel
        value={activeTab}
        className="flex min-h-0 flex-1 flex-col overflow-auto outline-none"
        data-right-panel-region="file-content"
      >
        {activeTab === 'allFiles' ? <AllFilesTab key={projectId} projectId={projectId} /> : null}
        {activeTab === 'changes' ? (
          <ChangesTab key={projectId} projectId={projectId} view={view} />
        ) : null}
        {activeTab === 'checks' ? <ChecksTab key={projectId} projectId={projectId} /> : null}
        {activeTab === 'review' ? <ReviewTab key={projectId} projectId={projectId} /> : null}
      </Tabs.Panel>
    </Tabs.Root>
  )
}
