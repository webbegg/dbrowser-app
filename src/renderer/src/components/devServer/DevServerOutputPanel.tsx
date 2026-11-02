/**
 * The dev server's output, shown on the right panel's Run tab: its status
 * above a terminal view attached to its command session, so keystrokes such
 * as Ctrl+C reach it. The view has no restart or close: the dev server
 * controls (the page's and the Run tab's play button) start and stop it.
 * Before the first run there is no session to show.
 *
 * The bottom drawer holds only the user's own terminals.
 */
import { SquareTerminalIcon } from 'lucide-react'

import { TerminalView } from '@renderer/components/terminal/TerminalView'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { useDevServerStore } from '@renderer/devServerStore'
import {
  devServerHasOutput,
  devServerStatusLabel,
  EMPTY_DEV_SERVER
} from '@renderer/devServerStore.logic'
import type { TerminalTab } from '@renderer/terminalStore'
import { DevServerStatusDot } from './DevServerControl'

/** The view's tab for the dev server output: always "running", so no exit overlay shows. */
function devServerTab(terminalId: string): TerminalTab {
  return {
    terminalId,
    title: 'Dev server',
    status: 'running',
    exitCode: null,
    error: null,
    generation: 0
  }
}

export function DevServerOutputPanel({ projectId }: { projectId: string }): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const terminalId =
    entry.info !== null && devServerHasOutput(entry.state) ? entry.info.terminalId : null

  if (terminalId === null) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SquareTerminalIcon />
          </EmptyMedia>
          <EmptyTitle>No dev server output yet</EmptyTitle>
          <EmptyDescription>Run the dev server to see its output here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center gap-1.5 border-border border-b px-3 text-muted-foreground text-xs">
        <DevServerStatusDot status={entry.state.status} />
        <span className="truncate">{devServerStatusLabel(entry.state)}</span>
      </div>
      <div className="min-h-0 flex-1">
        <TerminalView
          // A new run re-attaches, so the view replays the session and follows the new process.
          key={`${terminalId}:${entry.run}`}
          projectId={projectId}
          tab={devServerTab(terminalId)}
          focusOnAttach
          onRestart={() => undefined}
          onClose={() => undefined}
        />
      </div>
    </div>
  )
}
