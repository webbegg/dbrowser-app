/**
 * The right panel's bottom panel: a split handle on its top edge, a tab row
 * (Run, Terminal, Console, Network and a + that opens a new terminal, with
 * the dev server's play button and the collapse chevron at its trailing
 * edge) and the active tab's content. The active tab is underlined.
 * Collapsing keeps only the tab row (the content unmounts, so a log tab
 * stops marking its entries seen); picking a tab expands it again. The
 * height is the project's, clamped to the window and saved when a drag
 * ends.
 */
import { Tabs } from '@base-ui/react/tabs'
import { ChevronDownIcon, ChevronUpIcon, PlusIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { ConsolePanel } from '@renderer/components/console/ConsolePanel'
import { DevServerRunButton } from '@renderer/components/devServer/DevServerRunButton'
import { DevServerRunPanel } from '@renderer/components/devServer/DevServerRunPanel'
import { useDevServerRun } from '@renderer/components/devServer/useDevServerRun'
import { NetworkPanel } from '@renderer/components/network/NetworkPanel'
import { TerminalPanel } from '@renderer/components/terminal/TerminalPanel'
import { Button } from '@renderer/components/ui/button'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/utils'
import { useProjectsStore } from '@renderer/projectsStore'
import {
  RIGHT_PANEL_BOTTOM_TABS,
  useRightPanelStore,
  type ProjectRightPanel,
  type RightPanelBottomTab
} from '@renderer/rightPanelStore'
import { clampBottomPanelHeight } from '@renderer/rightPanelStore.logic'
import { openNewTerminal } from '@renderer/rightPanelTerminals'

const BOTTOM_TAB_TITLES: Record<RightPanelBottomTab, string> = {
  run: 'Run',
  terminal: 'Terminal',
  console: 'Console',
  network: 'Network'
}

const KEYBOARD_RESIZE_STEP = 16

interface SplitHandleProps {
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
}

/** Drag (or arrow keys) on the split resizes the bottom panel; the height is saved on release. */
function useBottomPanelResize(
  projectId: string,
  savedHeight: number
): { height: number; handleProps: SplitHandleProps } {
  const setBottomHeight = useRightPanelStore((state) => state.setBottomHeight)
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null)
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight)

  useEffect(() => {
    const onResize = (): void => setWindowHeight(window.innerHeight)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const height = clampBottomPanelHeight(dragHeight ?? savedHeight, windowHeight)

  const end = (event: PointerEvent<HTMLDivElement>, commit: boolean): void => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    drag.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // The capture may already be gone.
    }
    document.body.style.removeProperty('user-select')
    if (commit && dragHeight !== null) setBottomHeight(projectId, height)
    setDragHeight(null)
  }

  return {
    height,
    handleProps: {
      onPointerDown: (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // Without capture the drag still follows moves over the handle.
        }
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
        setBottomHeight(projectId, clampBottomPanelHeight(height + delta, windowHeight))
      }
    }
  }
}

function BottomPanelContent({
  tab,
  projectId,
  run
}: {
  tab: RightPanelBottomTab
  projectId: string
  run: () => void
}): React.JSX.Element {
  switch (tab) {
    case 'run':
      return <DevServerRunPanel projectId={projectId} run={run} />
    case 'terminal':
      return <TerminalPanel projectId={projectId} />
    case 'console':
      return <ConsolePanel projectId={projectId} />
    case 'network':
      return <NetworkPanel projectId={projectId} />
  }
}

export function RightPanelBottomPanel({
  projectId,
  layout
}: {
  projectId: string
  layout: ProjectRightPanel
}): React.JSX.Element {
  const selectBottomTab = useRightPanelStore((state) => state.selectBottomTab)
  const toggleBottomCollapsed = useRightPanelStore((state) => state.toggleBottomCollapsed)
  const projectTitle = useProjectsStore(
    (state) => state.projects?.find((project) => project.id === projectId)?.title ?? ''
  )
  const { run, dialog } = useDevServerRun(projectId, projectTitle)
  const { height, handleProps } = useBottomPanelResize(projectId, layout.bottomHeight)
  const collapsed = layout.bottomCollapsed

  return (
    <section
      className="relative flex shrink-0 flex-col border-border border-t"
      style={collapsed ? undefined : { height }}
      data-right-panel-region="bottom"
    >
      {collapsed ? null : (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize bottom panel"
          aria-valuenow={height}
          tabIndex={0}
          className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize outline-none focus-visible:bg-ring/40"
          {...handleProps}
        />
      )}
      <Tabs.Root
        value={layout.bottomTab}
        onValueChange={(value: RightPanelBottomTab) => selectBottomTab(projectId, value)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div
          className={cn(
            'flex h-8 shrink-0 items-stretch gap-1 px-2',
            !collapsed && 'border-border border-b'
          )}
        >
          <div className="flex min-w-0 flex-1 items-stretch gap-1.5">
            <Tabs.List aria-label="Bottom panel" className="flex min-w-0 items-stretch gap-3">
              {RIGHT_PANEL_BOTTOM_TABS.map((tab) => (
                <Tabs.Tab
                  key={tab}
                  value={tab}
                  // Picking the shown tab of a collapsed panel still expands it.
                  onClick={() => selectBottomTab(projectId, tab)}
                  className={cn(
                    '-mb-px flex shrink-0 cursor-pointer items-center border-transparent border-b-2 px-0.5 text-muted-foreground text-xs outline-none',
                    'hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                    'data-[active]:border-foreground data-[active]:font-medium data-[active]:text-foreground'
                  )}
                >
                  {BOTTOM_TAB_TITLES[tab]}
                </Tabs.Tab>
              ))}
            </Tabs.List>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="New terminal"
                    className="self-center"
                    onClick={() => openNewTerminal(projectId)}
                  />
                }
              >
                <PlusIcon />
              </TooltipTrigger>
              <TooltipPopup>New terminal</TooltipPopup>
            </Tooltip>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <DevServerRunButton projectId={projectId} run={run} />
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={collapsed ? 'Expand bottom panel' : 'Collapse bottom panel'}
              aria-expanded={!collapsed}
              onClick={() => toggleBottomCollapsed(projectId)}
            >
              {collapsed ? <ChevronUpIcon /> : <ChevronDownIcon />}
            </Button>
          </div>
        </div>
        {collapsed ? null : (
          <Tabs.Panel
            value={layout.bottomTab}
            className="flex min-h-0 flex-1 flex-col outline-none"
            data-right-panel-bottom-content=""
          >
            {/* Keyed so a project's drafts never show on another project. */}
            <BottomPanelContent
              key={projectId}
              tab={layout.bottomTab}
              projectId={projectId}
              run={run}
            />
          </Tabs.Panel>
        )}
      </Tabs.Root>
      {dialog}
    </section>
  )
}
