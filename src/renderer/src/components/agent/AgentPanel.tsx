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
import { useMemo, type KeyboardEvent } from 'react'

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
import { useResizeDrag } from '@renderer/hooks/useResizeDrag'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { maxRenderableWidth, useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'

const KEYBOARD_RESIZE_STEP = 24

/**
 * Drag (or arrow keys) on the right edge resizes the panel from `width`, the
 * width shown. The stored width is saved as it changes, within the bounds and
 * the room the browser leaves.
 */
function usePanelResize(
  projectId: string,
  width: number
): {
  handleProps: Omit<ReturnType<typeof useResizeDrag<HTMLDivElement>>, 'refresh'> & {
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  }
} {
  const setWidth = useAgentPanelStore((state) => state.setWidth)

  /** Saves `next` within the bounds, with the panel in front so the other one gives way. */
  const apply = (next: number): number => {
    useWorkspaceLayoutStore.getState().bringToFront('agent')
    const saved = Math.min(
      clampAgentPanelWidth(next),
      Math.max(MIN_AGENT_PANEL_WIDTH, maxRenderableWidth('agent', projectId))
    )
    setWidth(saved)
    return saved
  }

  const { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture } =
    useResizeDrag<HTMLDivElement>(
      () => ({ width, edge: 'right', resize: apply, finish: () => undefined }),
      projectId
    )

  return {
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture,
      onKeyDown: (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        apply(width + (event.key === 'ArrowRight' ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP))
      }
    }
  }
}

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
  const width = fittedWidth ?? clampAgentPanelWidth(savedWidth)
  const { handleProps } = usePanelResize(projectId, width)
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
        aria-valuemax={MAX_AGENT_PANEL_WIDTH}
        tabIndex={0}
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize outline-none focus-visible:bg-ring/40"
        {...handleProps}
      />
    </aside>
  )
}
