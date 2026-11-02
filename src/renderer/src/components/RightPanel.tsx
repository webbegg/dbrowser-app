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
 * panel). Closing it unmounts its content.
 */
import { useParams } from '@tanstack/react-router'

import { DEFAULT_RESOLVED_KEYBINDINGS, shortcutLabelForCommand } from '@shared/keybindings'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { useProjectsStore } from '@renderer/projectsStore'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { rightPanelProjectId } from '@renderer/rightPanelStore.logic'
import { PanelLayoutControls } from './PanelLayoutControls'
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
  const isOpen = useRightPanelStore(
    (state) => projectId !== null && selectProjectRightPanel(state, projectId).isOpen
  )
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

/**
 * The pull request header, at titlebar height: it owns the window's
 * trailing corner, so it reserves the Windows/Linux controls overlay and is
 * a drag region in Electron. An empty shell until the PR slice fills it.
 */
function RightPanelHeader(): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-border border-b px-3',
        isElectron && 'drag-region wco:pr-(--workspace-native-controls-inset)'
      )}
      data-right-panel-region="header"
    />
  )
}

export function RightPanel(): React.JSX.Element | null {
  const projectId = useRightPanelProjectId()
  const layout = useRightPanelStore((state) =>
    projectId === null ? null : selectProjectRightPanel(state, projectId)
  )
  const selectFileTab = useRightPanelStore((state) => state.selectFileTab)
  if (projectId === null || !layout?.isOpen) return null

  return (
    <aside
      aria-label="Right panel"
      className="flex h-dvh w-[min(28rem,40vw)] shrink-0 flex-col border-l border-border bg-background"
      data-right-panel=""
    >
      <RightPanelHeader />
      <RightPanelFileTabs
        projectId={projectId}
        activeTab={layout.fileTab}
        onSelectTab={(tab) => selectFileTab(projectId, tab)}
      />
      <RightPanelBottomPanel key={projectId} projectId={projectId} layout={layout} />
    </aside>
  )
}
