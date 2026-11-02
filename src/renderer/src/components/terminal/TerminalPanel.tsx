// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The right panel's Terminal tab: a strip of the project's terminals
 * (status dot, title, close) above the active one. New terminals open from
 * the **+** on the bottom panel's tab row; with none open, the tab shows an
 * empty state pointing there.
 *
 * The tab holds only the user's own shells; the dev server's output is the
 * Run tab.
 *
 * Only the active tab's view is mounted. Switching tabs re-attaches, which
 * replays the session history from the main process: one xterm instance at
 * a time, and no fitting of hidden terminals (a hidden element measures 0x0).
 *
 * dbrowser changes from upstream `ThreadTerminalDrawer`: xterm instead of
 * libghostty, no split groups, sidebar or context menus, the tabs live in
 * `terminalStore` per project, and the terminals sit in the right panel's
 * bottom panel instead of a drawer under the page.
 */
import { SquareTerminalIcon } from 'lucide-react'

import { LogEmpty } from '@renderer/components/logs/LogEmpty'
import { PanelTabCloseButton } from '@renderer/components/ui/panel-tab-close-button'
import { cn } from '@renderer/lib/utils'
import { useTerminalStore, type TerminalTab } from '@renderer/terminalStore'
import { TerminalView } from './TerminalView'

function StatusDot({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const failed = tab.error !== null || (tab.exitCode !== null && tab.exitCode !== 0)
  return (
    <span
      aria-hidden
      className={cn(
        'size-1.5 rounded-full',
        tab.status === 'starting' && 'animate-pulse bg-warning',
        tab.status === 'running' && 'bg-success',
        tab.status === 'exited' && (failed ? 'bg-destructive' : 'bg-muted-foreground')
      )}
    />
  )
}

function statusLabel(tab: TerminalTab): string {
  if (tab.status === 'starting') return 'starting'
  if (tab.status === 'running') return 'running'
  return tab.exitCode === null ? 'exited' : `exited with code ${tab.exitCode}`
}

export function TerminalPanel({ projectId }: { projectId: string }): React.JSX.Element {
  const entry = useTerminalStore((state) => state.projects[projectId])
  const setActiveTerminal = useTerminalStore((state) => state.setActiveTerminal)
  const closeTerminal = useTerminalStore((state) => state.closeTerminal)
  const restartTerminal = useTerminalStore((state) => state.restartTerminal)

  const tabs = entry?.tabs ?? []
  if (tabs.length === 0) {
    return (
      <LogEmpty
        icon={<SquareTerminalIcon />}
        title="No terminal open"
        description="Open one with + on the tab row above."
      />
    )
  }
  const activeTab = tabs.find((tab) => tab.terminalId === entry?.activeTerminalId) ?? null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label="Terminals"
        className="flex h-7 shrink-0 items-center gap-0.5 overflow-x-auto border-border border-b px-1.5"
      >
        {tabs.map((tab) => {
          const selected = tab.terminalId === activeTab?.terminalId
          return (
            <div
              key={tab.terminalId}
              className={cn(
                'group/tab flex h-5 shrink-0 items-center gap-1 rounded-md ps-1 pe-2 text-xs',
                selected
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              )}
            >
              <PanelTabCloseButton
                label={`Close ${tab.title}`}
                onClick={() => void closeTerminal(projectId, tab.terminalId)}
              >
                <StatusDot tab={tab} />
              </PanelTabCloseButton>
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                aria-description={statusLabel(tab)}
                className="cursor-pointer outline-none focus-visible:underline"
                onClick={() => setActiveTerminal(projectId, tab.terminalId)}
              >
                {tab.title}
              </button>
            </div>
          )
        })}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1">
        {activeTab ? (
          <TerminalView
            key={`${activeTab.terminalId}:${activeTab.generation}`}
            projectId={projectId}
            tab={activeTab}
            focusOnAttach
            onRestart={() => void restartTerminal(projectId, activeTab.terminalId)}
            onClose={() => void closeTerminal(projectId, activeTab.terminalId)}
          />
        ) : null}
      </div>
    </div>
  )
}
