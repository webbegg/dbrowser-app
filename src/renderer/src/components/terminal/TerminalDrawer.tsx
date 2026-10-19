// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The project page's bottom terminal drawer: a resize handle, a tab strip
 * (status dot, title, close) with new-terminal and hide buttons, and the
 * active terminal. It takes its height out of the page column, so the page
 * content above shrinks instead of being covered.
 *
 * A project whose dev server ran also gets a "Dev server" tab first: the
 * same terminal view attached to the dev server's command session, so
 * keystrokes such as Ctrl+C reach it. It has no close button; the dev
 * server control on the page starts and stops it.
 *
 * Only the active tab's view is mounted. Switching tabs re-attaches, which
 * replays the session history from the main process: one xterm instance at
 * a time, and no fitting of hidden terminals (a hidden element measures 0x0).
 *
 * dbrowser changes from upstream `ThreadTerminalDrawer`: xterm instead of
 * libghostty, no split groups, sidebar or context menus, and the tabs live
 * in `terminalStore` per project.
 */
import { ChevronDownIcon, PlusIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import type { DevServerState } from '@shared/contracts/devServer'
import { DEFAULT_RESOLVED_KEYBINDINGS, shortcutLabelForCommand } from '@shared/keybindings'
import { Button } from '@renderer/components/ui/button'
import { PanelTabCloseButton } from '@renderer/components/ui/panel-tab-close-button'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useDevServerStore } from '@renderer/devServerStore'
import { devServerStatusLabel } from '@renderer/devServerStore.logic'
import { cn } from '@renderer/lib/utils'
import { useTerminalStore, type TerminalTab } from '@renderer/terminalStore'
import { clampDrawerHeight } from '@renderer/terminalStore.logic'
import { TerminalView } from './TerminalView'

const KEYBOARD_RESIZE_STEP = 24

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

function DevServerStatusDot({ state }: { state: DevServerState }): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'size-1.5 rounded-full',
        (state.status === 'installing' || state.status === 'starting') &&
          'animate-pulse bg-warning',
        state.status === 'running' && 'bg-success',
        state.status === 'error' && 'bg-destructive',
        (state.status === 'idle' || state.status === 'stopped') && 'bg-muted-foreground'
      )}
    />
  )
}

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

function statusLabel(tab: TerminalTab): string {
  if (tab.status === 'starting') return 'starting'
  if (tab.status === 'running') return 'running'
  return tab.exitCode === null ? 'exited' : `exited with code ${tab.exitCode}`
}

/** Drag (or arrow keys) on the top edge resizes the drawer; the height is saved on release. */
function useDrawerResize(): {
  height: number
  handleProps: {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  }
} {
  const savedHeight = useTerminalStore((state) => state.drawerHeight)
  const setDrawerHeight = useTerminalStore((state) => state.setDrawerHeight)
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null)
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight)

  useEffect(() => {
    const onResize = (): void => setWindowHeight(window.innerHeight)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const height = clampDrawerHeight(dragHeight ?? savedHeight, windowHeight)

  const end = (event: PointerEvent<HTMLDivElement>, commit: boolean): void => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    document.body.style.removeProperty('user-select')
    if (commit && dragHeight !== null) setDrawerHeight(height)
    setDragHeight(null)
  }

  return {
    height,
    handleProps: {
      onPointerDown: (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: height }
        document.body.style.setProperty('user-select', 'none')
      },
      onPointerMove: (event) => {
        const active = drag.current
        if (!active || active.pointerId !== event.pointerId) return
        setDragHeight(active.startHeight + (active.startY - event.clientY))
      },
      onPointerUp: (event) => end(event, true),
      onPointerCancel: (event) => end(event, false),
      onKeyDown: (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const delta = event.key === 'ArrowUp' ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP
        setDrawerHeight(clampDrawerHeight(height + delta, windowHeight))
      }
    }
  }
}

export function TerminalDrawer({ projectId }: { projectId: string }): React.JSX.Element | null {
  const entry = useTerminalStore((state) => state.projects[projectId])
  const newTerminal = useTerminalStore((state) => state.newTerminal)
  const setActiveTerminal = useTerminalStore((state) => state.setActiveTerminal)
  const closeTerminal = useTerminalStore((state) => state.closeTerminal)
  const restartTerminal = useTerminalStore((state) => state.restartTerminal)
  const setDrawerOpen = useTerminalStore((state) => state.setDrawerOpen)
  const devServerState = useDevServerStore((state) => state.projects[projectId]?.state) ?? {
    status: 'idle'
  }
  const devServerRun = useDevServerStore((state) => state.projects[projectId]?.run ?? 0)
  const { height, handleProps } = useDrawerResize()

  if (!entry?.drawerOpen) return null
  const shortcut = shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, 'terminal.toggle')
  const hideLabel = shortcut ? `Hide terminal (${shortcut})` : 'Hide terminal'
  const activeTab = entry.tabs.find((tab) => tab.terminalId === entry.activeTerminalId) ?? null
  const devServerTerminalId = entry.devServerTerminalId
  const showDevServer =
    devServerTerminalId !== null &&
    (entry.activeTerminalId === devServerTerminalId || activeTab === null)

  return (
    <section
      aria-label="Terminal"
      className="relative flex shrink-0 flex-col border-border border-t bg-background"
      style={{ height }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        aria-valuenow={height}
        tabIndex={0}
        className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize outline-none focus-visible:bg-ring/40"
        {...handleProps}
      />
      <div className="flex h-8 shrink-0 items-center gap-1 border-border border-b px-2">
        <div
          role="tablist"
          aria-label="Terminals"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        >
          {devServerTerminalId !== null ? (
            <div
              className={cn(
                'flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs',
                showDevServer
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              )}
            >
              <DevServerStatusDot state={devServerState} />
              <button
                type="button"
                role="tab"
                aria-selected={showDevServer}
                aria-description={devServerStatusLabel(devServerState)}
                className="cursor-pointer outline-none focus-visible:underline"
                onClick={() => setActiveTerminal(projectId, devServerTerminalId)}
              >
                Dev server
              </button>
            </div>
          ) : null}
          {entry.tabs.map((tab) => {
            const selected = !showDevServer && tab.terminalId === entry.activeTerminalId
            return (
              <div
                key={tab.terminalId}
                className={cn(
                  'group/tab flex h-6 shrink-0 items-center gap-1 rounded-md ps-1 pe-2 text-xs',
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
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="New terminal"
                onClick={() => newTerminal(projectId)}
              />
            }
          >
            <PlusIcon />
          </TooltipTrigger>
          <TooltipPopup>New terminal</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Hide terminal"
                onClick={() => setDrawerOpen(projectId, false)}
              />
            }
          >
            <ChevronDownIcon />
          </TooltipTrigger>
          <TooltipPopup>{hideLabel}</TooltipPopup>
        </Tooltip>
      </div>
      <div role="tabpanel" className="min-h-0 flex-1">
        {showDevServer ? (
          <TerminalView
            // A new run re-attaches, so the view replays the session and follows the new process.
            key={`${devServerTerminalId}:${devServerRun}`}
            projectId={projectId}
            tab={devServerTab(devServerTerminalId)}
            focusOnAttach
            onRestart={() => undefined}
            onClose={() => undefined}
          />
        ) : activeTab ? (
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
    </section>
  )
}
