/**
 * The workspace's right panel and its titlebar toggle. The panel belongs to
 * the project being viewed, once it is the active workspace: each project
 * remembers whether it is open and which tab it shows (`rightPanelStore`).
 * Its kinds are the dev server's output, which opens only when the user asks
 * for it (the toggle or a "Show output" control), the browser's console
 * (warnings and errors) and its network calls; the environment is a page of
 * its own. Pages that are not a project (home, settings, pull requests) have
 * no panel, so the toggle is disabled there, as upstream disables it without
 * an active project.
 *
 * The panel sits beside the routed page, so opening it narrows the page and
 * the browser slot with it (the slot is measured; the guest never covers the
 * panel). Closing it unmounts its content.
 */
import { useParams } from '@tanstack/react-router'

import { DEFAULT_RESOLVED_KEYBINDINGS, shortcutLabelForCommand } from '@shared/keybindings'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useProjectsStore } from '@renderer/projectsStore'
import {
  selectProjectRightPanel,
  useRightPanelStore,
  type RightPanelKind
} from '@renderer/rightPanelStore'
import { rightPanelProjectId } from '@renderer/rightPanelStore.logic'
import { ConsolePanel } from './console/ConsolePanel'
import { DevServerOutputPanel } from './devServer/DevServerOutputPanel'
import { NetworkPanel } from './network/NetworkPanel'
import { PanelLayoutControls } from './PanelLayoutControls'
import { RightPanelTabs } from './RightPanelTabs'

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
 * opens `projectId`'s panel on its last tab, and is disabled without one.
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

type RightPanelSurface = (projectId: string) => React.JSX.Element

/** What each kind shows for a project. */
const RIGHT_PANEL_CONTENT: Record<RightPanelKind, RightPanelSurface> = {
  devServer: (projectId) => <DevServerOutputPanel projectId={projectId} />,
  console: (projectId) => <ConsolePanel projectId={projectId} />,
  network: (projectId) => <NetworkPanel projectId={projectId} />
}

function RightPanelContent({
  kind,
  projectId
}: {
  kind: RightPanelKind
  projectId: string
}): React.JSX.Element {
  return RIGHT_PANEL_CONTENT[kind](projectId)
}

export function RightPanel(): React.JSX.Element | null {
  const projectId = useRightPanelProjectId()
  const panel = useRightPanelStore((state) =>
    projectId === null ? null : selectProjectRightPanel(state, projectId)
  )
  const open = useRightPanelStore((state) => state.open)
  if (projectId === null || !panel?.isOpen) return null

  return (
    <aside
      aria-label="Right panel"
      className="flex h-dvh w-[min(28rem,40vw)] shrink-0 flex-col border-l border-border bg-background"
      data-right-panel=""
    >
      <RightPanelTabs activeKind={panel.activeKind} onSelectKind={(kind) => open(projectId, kind)}>
        {/* Keyed so a project's drafts never show on another project. */}
        <RightPanelContent key={projectId} kind={panel.activeKind} projectId={projectId} />
      </RightPanelTabs>
    </aside>
  )
}
