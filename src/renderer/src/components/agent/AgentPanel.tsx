/**
 * The agent panel between the rail and the page: Claude running in a shell
 * in the active workspace's folder (see `agentPanelStore`). Its header sits
 * in the titlebar strip; its right edge resizes it. Hiding it keeps the
 * session running; once the shell exits, the panel offers a restart.
 *
 * It renders the width the shell fits it to (`width`, see `useWorkspaceFit`),
 * which is its stored width unless the window has less room; dragging the
 * edge starts from the width shown and saves the new stored width.
 */
import { BotIcon, RotateCcwIcon, XIcon } from 'lucide-react'
import { useMemo } from 'react'

import {
  clampAgentPanelWidth,
  MAX_AGENT_PANEL_WIDTH,
  MIN_AGENT_PANEL_WIDTH,
  useAgentPanelStore
} from '@renderer/agentPanelStore'
import { useXtermTheme } from '@renderer/components/terminal/useXtermTheme'
import { XtermPane, type XtermSessionSource } from '@renderer/components/terminal/XtermPane'
import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { usePanelEdgeResize } from '@renderer/hooks/usePanelEdgeResize'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'

export function AgentPanel({
  projectId,
  width: fittedWidth
}: {
  projectId: string
  /** The width to render, from the window's fit; the stored width without one. */
  width?: number
}): React.JSX.Element | null {
  const session = useAgentPanelStore((state) => state.session)
  const savedWidth = useAgentPanelStore((state) => state.width)
  const hide = useAgentPanelStore((state) => state.hide)
  const restart = useAgentPanelStore((state) => state.restart)
  const xtermTheme = useXtermTheme()
  const setWidth = useAgentPanelStore((state) => state.setWidth)
  const storedWidth = clampAgentPanelWidth(savedWidth)
  const width = fittedWidth ?? storedWidth
  const { handleProps, reachableMaxWidth } = usePanelEdgeResize<HTMLDivElement>({
    panel: 'agent',
    projectId,
    edge: 'right',
    width,
    storedWidth,
    minWidth: MIN_AGENT_PANEL_WIDTH,
    maxWidth: MAX_AGENT_PANEL_WIDTH,
    clamp: clampAgentPanelWidth,
    save: setWidth
  })
  const source = useMemo<XtermSessionSource>(
    () => ({
      attach: (size, view) => useAgentPanelStore.getState().attach({ projectId, ...size }, view),
      write: (data) => useAgentPanelStore.getState().write(data),
      resize: (cols, rows) => useAgentPanelStore.getState().resize(cols, rows)
    }),
    [projectId]
  )

  if (!session || session.projectId !== projectId) return null
  const exited = session.status === 'exited'
  const exitMessage =
    session.error ??
    (session.exitCode === null ? 'Process exited' : `Process exited (code ${session.exitCode})`)

  return (
    <aside
      aria-label="Claude agent"
      className="relative flex h-dvh shrink-0 flex-col border-border border-r bg-background"
      style={{ width }}
    >
      <div
        className={cn(
          'flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-border border-b px-3',
          isElectron && 'drag-region'
        )}
      >
        <BotIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium text-sm">Claude</span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Hide agent"
          className={cn(isElectron && '[-webkit-app-region:no-drag]')}
          onClick={hide}
        >
          <XIcon />
        </Button>
      </div>
      <div
        className="relative flex min-h-0 flex-1 flex-col"
        style={{ backgroundColor: xtermTheme.background }}
      >
        <XtermPane
          sessionKey={`${session.terminalId}:${projectId}:${session.generation}`}
          source={source}
          theme={xtermTheme}
          focusOnAttach
          disableStdin={exited}
          className="min-h-0 flex-1 py-1 ps-2"
        />
        {session.status === 'starting' ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground text-xs">
            <Spinner size="sm" />
            Starting Claude…
          </div>
        ) : null}
        {exited ? (
          <div
            role="status"
            className="flex shrink-0 items-center gap-2 border-border border-t bg-background px-3 py-1.5 text-muted-foreground text-xs"
          >
            <span className="min-w-0 flex-1 truncate">{exitMessage}</span>
            <Button size="micro" variant="outline" onClick={restart}>
              <RotateCcwIcon />
              Restart
            </Button>
          </div>
        ) : null}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize agent panel"
        aria-valuenow={width}
        aria-valuemin={MIN_AGENT_PANEL_WIDTH}
        aria-valuemax={reachableMaxWidth}
        tabIndex={0}
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize outline-none focus-visible:bg-ring/40"
        {...handleProps}
      />
    </aside>
  )
}
