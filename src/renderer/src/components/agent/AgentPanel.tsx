/**
 * The agent panel between the rail and the page: Claude running in a shell
 * in the active workspace's folder (see `agentPanelStore`). Its header sits
 * in the titlebar strip; its right edge resizes it. Hiding it keeps the
 * session running; once the shell exits, the panel offers a restart.
 */
import { BotIcon, RotateCcwIcon, XIcon } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { clampAgentPanelWidth, useAgentPanelStore } from '@renderer/agentPanelStore'
import { useXtermTheme } from '@renderer/components/terminal/useXtermTheme'
import { XtermPane, type XtermSessionSource } from '@renderer/components/terminal/XtermPane'
import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'

const KEYBOARD_RESIZE_STEP = 24

/** Drag (or arrow keys) on the right edge resizes the panel; the width is saved on release. */
function usePanelResize(): {
  width: number
  handleProps: {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  }
} {
  const savedWidth = useAgentPanelStore((state) => state.width)
  const setWidth = useAgentPanelStore((state) => state.setWidth)
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const width = clampAgentPanelWidth(dragWidth ?? savedWidth)

  const end = (event: PointerEvent<HTMLDivElement>, commit: boolean): void => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    document.body.style.removeProperty('user-select')
    if (commit && dragWidth !== null) setWidth(width)
    setDragWidth(null)
  }

  return {
    width,
    handleProps: {
      onPointerDown: (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }
        document.body.style.setProperty('user-select', 'none')
      },
      onPointerMove: (event) => {
        const active = drag.current
        if (!active || active.pointerId !== event.pointerId) return
        setDragWidth(active.startWidth + (event.clientX - active.startX))
      },
      onPointerUp: (event) => end(event, true),
      onPointerCancel: (event) => end(event, false),
      onKeyDown: (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        setWidth(
          width + (event.key === 'ArrowRight' ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP)
        )
      }
    }
  }
}

export function AgentPanel({ projectId }: { projectId: string }): React.JSX.Element | null {
  const session = useAgentPanelStore((state) => state.session)
  const hide = useAgentPanelStore((state) => state.hide)
  const restart = useAgentPanelStore((state) => state.restart)
  const xtermTheme = useXtermTheme()
  const { width, handleProps } = usePanelResize()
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
        tabIndex={0}
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize outline-none focus-visible:bg-ring/40"
        {...handleProps}
      />
    </aside>
  )
}
