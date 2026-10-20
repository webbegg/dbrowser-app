/**
 * One drawer terminal: its xterm pane (`XtermPane`) attached through the
 * terminal store, plus the starting and exited states. Mounting opens the
 * session (or re-attaches to it) and replays its history; unmounting
 * disposes xterm only: the shell keeps running in the main process, and the
 * next mount replays it.
 */
import { RotateCcwIcon, XIcon } from 'lucide-react'
import { useMemo } from 'react'

import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { useTerminalStore, type TerminalTab } from '@renderer/terminalStore'
import { useXtermTheme } from './useXtermTheme'
import { XtermPane, type XtermSessionSource } from './XtermPane'

export function TerminalView({
  projectId,
  tab,
  focusOnAttach,
  onRestart,
  onClose
}: {
  projectId: string
  tab: TerminalTab
  /** Focuses the terminal once the session is attached. */
  focusOnAttach: boolean
  onRestart: () => void
  onClose: () => void
}): React.JSX.Element {
  const xtermTheme = useXtermTheme()
  const { terminalId } = tab
  const source = useMemo<XtermSessionSource>(
    () => ({
      attach: (size, view) =>
        useTerminalStore.getState().attachTerminal({ projectId, terminalId, ...size }, view),
      write: (data) => useTerminalStore.getState().writeTerminal(terminalId, data),
      resize: (cols, rows) => useTerminalStore.getState().resizeTerminal(terminalId, cols, rows)
    }),
    [projectId, terminalId]
  )

  const exited = tab.status === 'exited'

  const exitMessage =
    tab.error ??
    (tab.exitCode === null ? 'Process exited' : `Process exited (code ${tab.exitCode})`)

  return (
    <div
      className="relative flex size-full min-h-0 flex-col"
      style={{ backgroundColor: xtermTheme.background }}
    >
      <XtermPane
        sessionKey={`${projectId}:${terminalId}`}
        source={source}
        theme={xtermTheme}
        focusOnAttach={focusOnAttach}
        disableStdin={exited}
        className="min-h-0 flex-1 py-1 ps-2"
      />
      {tab.status === 'starting' ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground text-xs">
          <Spinner size="sm" />
          Starting shell…
        </div>
      ) : null}
      {exited ? (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-border border-t bg-background px-3 py-1.5 text-muted-foreground text-xs"
        >
          <span className="min-w-0 flex-1 truncate">{exitMessage}</span>
          <Button size="micro" variant="outline" onClick={onRestart}>
            <RotateCcwIcon />
            Restart
          </Button>
          <Button size="micro" variant="ghost" onClick={onClose}>
            <XIcon />
            Close
          </Button>
        </div>
      ) : null}
    </div>
  )
}
