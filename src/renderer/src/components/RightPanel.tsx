/**
 * The workspace's right panel and its titlebar toggle. The panel belongs to
 * the project being viewed, once it is the active workspace: each project
 * remembers its layout (`rightPanelStore`). Pages that are not a project
 * (home, settings, pull requests) have no panel, so the toggle is disabled
 * there, as upstream disables it without an active project.
 *
 * The layout follows a merge-readiness sidebar, top to bottom: a pull
 * request header, the file tabs (All files, Changes, Checks, Review), the
 * active file tab's content, and a resizable, collapsible bottom panel with
 * the dev server's Run output and the browser's Console and Network logs.
 *
 * The panel sits beside the routed page, so opening it narrows the page and
 * the browser slot with it (the slot is measured; the guest never covers the
 * panel). Closing it unmounts its content. Its left edge resizes it (the
 * width is remembered per project), and the width it renders is the one the
 * window leaves it beside the agent panel (`useWorkspaceFit`): a panel hidden
 * for lack of room is not rendered, and the toggle reads off until it is.
 */
import { useParams } from '@tanstack/react-router'
import { useEffect, type KeyboardEvent } from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, shortcutLabelForCommand } from '@shared/keybindings'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { useResizeDrag } from '@renderer/hooks/useResizeDrag'
import { useWorkspaceFit } from '@renderer/hooks/useWorkspaceFit'
import {
  clampRightPanelWidth,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  rightPanelProjectId
} from '@renderer/rightPanelStore.logic'
import { maxRenderableWidth, useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'
import { PanelLayoutControls } from './PanelLayoutControls'
import { PullRequestHeader } from './rightPanel/PullRequestHeader'
import { RightPanelBottomPanel } from './rightPanel/RightPanelBottomPanel'
import { RightPanelFileTabs } from './rightPanel/RightPanelFileTabs'

/** The project whose panel the window shows, or `null` off the active workspace's page. */
function useRightPanelProjectId(): string | null {
  const routeProjectId = useParams({
    strict: false,
    select: (params) => params.projectId ?? null
  })
  const projects = useProjectsStore((state) => state.projects)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  return rightPanelProjectId(routeProjectId, projects, activeProjectId)
}

/**
 * The titlebar toggle every workspace page shows at its trailing edge; it
 * opens `projectId`'s panel on its last layout, and is disabled without one.
 */
export function RightPanelToggle({ projectId }: { projectId: string | null }): React.JSX.Element {
  const open = useRightPanelStore(
    (state) => projectId !== null && selectProjectRightPanel(state, projectId).isOpen
  )
  // Pressed means shown: an open panel hidden for room is off, and its toggle brings it back.
  const { rightWidth } = useWorkspaceFit(projectId)
  const isOpen = open && rightWidth !== null
  const toggle = useRightPanelStore((state) => state.toggle)
  return (
    <PanelLayoutControls
      rightPanelAvailable={projectId !== null}
      rightPanelOpen={isOpen}
      rightPanelShortcutLabel={shortcutLabelForCommand(
        DEFAULT_RESOLVED_KEYBINDINGS,
        'rightPanel.toggle'
      )}
      rightPanelUnavailableLabel="Open a project to use the right panel"
      onToggleRightPanel={() => {
        if (projectId !== null) toggle(projectId)
      }}
    />
  )
}

const KEYBOARD_RESIZE_STEP = 24

/**
 * The separator on the panel's left edge: drag (or ArrowLeft / ArrowRight)
 * to widen or narrow the panel. The width is saved as it changes, within the
 * bounds and the room the browser leaves; a drag starts from the width shown.
 */
function RightPanelResizeHandle({
  projectId,
  width
}: {
  projectId: string
  width: number
}): React.JSX.Element {
  const setWidth = useRightPanelStore((state) => state.setWidth)

  /** Saves `next` within the bounds, with the panel in front so the other one gives way. */
  const apply = (next: number): number => {
    useWorkspaceLayoutStore.getState().bringToFront('right')
    const saved = Math.min(
      clampRightPanelWidth(next),
      Math.max(MIN_RIGHT_PANEL_WIDTH, maxRenderableWidth('right', projectId))
    )
    setWidth(projectId, saved)
    return saved
  }

  const { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture } =
    useResizeDrag<HTMLDivElement>(
      () => ({ width, edge: 'left', resize: apply, finish: () => undefined }),
      projectId
    )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    apply(width + (event.key === 'ArrowLeft' ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP))
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize right panel"
      aria-valuenow={width}
      aria-valuemin={MIN_RIGHT_PANEL_WIDTH}
      aria-valuemax={MAX_RIGHT_PANEL_WIDTH}
      tabIndex={0}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize outline-none focus-visible:bg-ring/40"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onKeyDown={onKeyDown}
    />
  )
}

export function RightPanel(): React.JSX.Element | null {
  const projectId = useRightPanelProjectId()
  const layout = useRightPanelStore((state) =>
    projectId === null ? null : selectProjectRightPanel(state, projectId)
  )
  const selectFileTab = useRightPanelStore((state) => state.selectFileTab)
  const setRightProjectId = useWorkspaceLayoutStore((state) => state.setRightProjectId)
  const { rightWidth } = useWorkspaceFit(projectId)

  // Tell the window's layout this page mounts the project's panel, so it takes room here only.
  useEffect(() => {
    setRightProjectId(projectId)
    return () => setRightProjectId(null)
  }, [projectId, setRightProjectId])

  if (projectId === null || !layout?.isOpen || rightWidth === null) return null

  return (
    <aside
      aria-label="Right panel"
      className="relative flex h-dvh shrink-0 flex-col border-l border-border bg-background"
      style={{ width: rightWidth }}
      data-right-panel=""
    >
      <RightPanelResizeHandle projectId={projectId} width={rightWidth} />
      <PullRequestHeader projectId={projectId} />
      <RightPanelFileTabs
        projectId={projectId}
        activeTab={layout.fileTab}
        onSelectTab={(tab) => selectFileTab(projectId, tab)}
      />
      <RightPanelBottomPanel key={projectId} projectId={projectId} layout={layout} />
    </aside>
  )
}
