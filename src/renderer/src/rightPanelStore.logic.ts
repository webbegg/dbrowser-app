// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Pure state of the right panel, per project: its layout. Upstream keeps an
 * ordered set of surfaces per chat thread; dbrowser keys by project and
 * stacks fixed regions (a header, the file tabs, then a bottom panel with
 * its own tabs), so a project remembers whether the panel is open, which
 * file tab and which bottom tab it shows, the bottom panel's height,
 * whether it is collapsed to its tab row, whether Changes shows a flat
 * list or a folder tree, and how wide the panel is.
 *
 * Tabs are listed in tab order.
 */

export const RIGHT_PANEL_FILE_TABS = ['allFiles', 'changes', 'checks', 'review'] as const
export type RightPanelFileTab = (typeof RIGHT_PANEL_FILE_TABS)[number]

export const RIGHT_PANEL_BOTTOM_TABS = ['run', 'terminal', 'console', 'network'] as const
export type RightPanelBottomTab = (typeof RIGHT_PANEL_BOTTOM_TABS)[number]

/** How the Changes tab lays out its files: a flat list, or a folder tree. */
export const RIGHT_PANEL_CHANGES_VIEWS = ['list', 'tree'] as const
export type RightPanelChangesView = (typeof RIGHT_PANEL_CHANGES_VIEWS)[number]

export const DEFAULT_RIGHT_PANEL_FILE_TAB: RightPanelFileTab = 'changes'
export const DEFAULT_RIGHT_PANEL_BOTTOM_TAB: RightPanelBottomTab = 'run'

/** The bottom panel's height, in pixels, before the user drags the split. */
export const DEFAULT_BOTTOM_PANEL_HEIGHT = 280
export const MIN_BOTTOM_PANEL_HEIGHT = 120
/** What the split always leaves to the file area above it. */
export const MIN_FILE_AREA_HEIGHT = 160

/** The panel's width, in pixels, until the user drags its left edge. */
export const DEFAULT_RIGHT_PANEL_WIDTH = 352
// The panel only widens: its tab rows ("All files, Changes N, Checks, Review"
// and the view toggles) need about its default width, so it never shrinks below
// it; a window too narrow for it hides it instead (`workspaceLayout.logic.ts`).
export const MIN_RIGHT_PANEL_WIDTH = DEFAULT_RIGHT_PANEL_WIDTH
export const MAX_RIGHT_PANEL_WIDTH = 640

export interface ProjectRightPanel {
  readonly isOpen: boolean
  /** Kept while the panel is hidden so reopening restores it. */
  readonly fileTab: RightPanelFileTab
  readonly bottomTab: RightPanelBottomTab
  /** The bottom panel's height in pixels while expanded. */
  readonly bottomHeight: number
  /** Whether the bottom panel shows only its tab row. */
  readonly bottomCollapsed: boolean
  /** The list/tree toggle on the file tab row. */
  readonly changesView: RightPanelChangesView
  /** The width the user dragged the panel to; absent until then (see `rightPanelWidth`). */
  readonly width?: number
}

export type RightPanelByProject = Readonly<Record<string, ProjectRightPanel>>

export const CLOSED_RIGHT_PANEL: ProjectRightPanel = {
  isOpen: false,
  fileTab: DEFAULT_RIGHT_PANEL_FILE_TAB,
  bottomTab: DEFAULT_RIGHT_PANEL_BOTTOM_TAB,
  bottomHeight: DEFAULT_BOTTOM_PANEL_HEIGHT,
  bottomCollapsed: false,
  changesView: 'list'
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

export function isRightPanelFileTab(value: unknown): value is RightPanelFileTab {
  return isOneOf(RIGHT_PANEL_FILE_TABS, value)
}

export function isRightPanelBottomTab(value: unknown): value is RightPanelBottomTab {
  return isOneOf(RIGHT_PANEL_BOTTOM_TABS, value)
}

export function isRightPanelChangesView(value: unknown): value is RightPanelChangesView {
  return isOneOf(RIGHT_PANEL_CHANGES_VIEWS, value)
}

function isHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function projectRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string
): ProjectRightPanel {
  return byProjectId[projectId] ?? CLOSED_RIGHT_PANEL
}

function sameLayout(a: ProjectRightPanel, b: ProjectRightPanel): boolean {
  return (
    a.isOpen === b.isOpen &&
    a.fileTab === b.fileTab &&
    a.bottomTab === b.bottomTab &&
    a.bottomHeight === b.bottomHeight &&
    a.bottomCollapsed === b.bottomCollapsed &&
    a.changesView === b.changesView &&
    a.width === b.width
  )
}

/** Applies `change` to the project's layout; an unchanged layout returns the same map. */
function updateProject(
  byProjectId: RightPanelByProject,
  projectId: string,
  change: Partial<ProjectRightPanel>
): RightPanelByProject {
  const current = byProjectId[projectId]
  const next = { ...(current ?? CLOSED_RIGHT_PANEL), ...change }
  if (current && sameLayout(current, next)) return byProjectId
  return { ...byProjectId, [projectId]: next }
}

/** Shows the project's panel on its last layout, or hides it. */
export function toggleRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string
): RightPanelByProject {
  const current = projectRightPanel(byProjectId, projectId)
  return updateProject(byProjectId, projectId, { isOpen: !current.isOpen })
}

/** Hides the project's panel, keeping its layout. */
export function closeRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string
): RightPanelByProject {
  if (!byProjectId[projectId]?.isOpen) return byProjectId
  return updateProject(byProjectId, projectId, { isOpen: false })
}

/** Shows the project's panel on `tab` of the bottom panel, expanded so the tab is visible. */
export function openRightPanelBottomTab(
  byProjectId: RightPanelByProject,
  projectId: string,
  tab: RightPanelBottomTab
): RightPanelByProject {
  return updateProject(byProjectId, projectId, {
    isOpen: true,
    bottomTab: tab,
    bottomCollapsed: false
  })
}

/** Whether the panel is open with `tab` showing in its expanded bottom panel. */
export function isRightPanelBottomTabShown(
  layout: ProjectRightPanel,
  tab: RightPanelBottomTab
): boolean {
  return layout.isOpen && layout.bottomTab === tab && !layout.bottomCollapsed
}

export function selectRightPanelFileTab(
  byProjectId: RightPanelByProject,
  projectId: string,
  tab: RightPanelFileTab
): RightPanelByProject {
  return updateProject(byProjectId, projectId, { fileTab: tab })
}

export function setRightPanelChangesView(
  byProjectId: RightPanelByProject,
  projectId: string,
  view: RightPanelChangesView
): RightPanelByProject {
  return updateProject(byProjectId, projectId, { changesView: view })
}

/** Picking a bottom tab shows it, so a collapsed bottom panel expands. */
export function selectRightPanelBottomTab(
  byProjectId: RightPanelByProject,
  projectId: string,
  tab: RightPanelBottomTab
): RightPanelByProject {
  return updateProject(byProjectId, projectId, { bottomTab: tab, bottomCollapsed: false })
}

export function toggleRightPanelBottomCollapsed(
  byProjectId: RightPanelByProject,
  projectId: string
): RightPanelByProject {
  const current = projectRightPanel(byProjectId, projectId)
  return updateProject(byProjectId, projectId, { bottomCollapsed: !current.bottomCollapsed })
}

/** Saves the split; the height is clamped where it renders, against the panel's own height. */
export function setRightPanelBottomHeight(
  byProjectId: RightPanelByProject,
  projectId: string,
  height: number
): RightPanelByProject {
  if (!isHeight(height)) return byProjectId
  return updateProject(byProjectId, projectId, { bottomHeight: Math.round(height) })
}

/**
 * The bottom panel's rendered height inside a panel `panelHeight` pixels
 * tall: at least its minimum, and never so tall that the file area above it
 * drops below its own minimum.
 */
export function clampBottomPanelHeight(height: number, panelHeight: number): number {
  const safe = Number.isFinite(height) ? Math.round(height) : DEFAULT_BOTTOM_PANEL_HEIGHT
  const max = Math.max(MIN_BOTTOM_PANEL_HEIGHT, Math.floor(panelHeight - MIN_FILE_AREA_HEIGHT))
  return Math.min(Math.max(safe, MIN_BOTTOM_PANEL_HEIGHT), max)
}

export function clampRightPanelWidth(width: number): number {
  const safe = Number.isFinite(width) ? Math.round(width) : DEFAULT_RIGHT_PANEL_WIDTH
  return Math.min(Math.max(safe, MIN_RIGHT_PANEL_WIDTH), MAX_RIGHT_PANEL_WIDTH)
}

/** The width the project's panel is stored at: what it saved, else the default. */
export function rightPanelWidth(layout: ProjectRightPanel): number {
  return layout.width === undefined ? DEFAULT_RIGHT_PANEL_WIDTH : clampRightPanelWidth(layout.width)
}

/** Saves the project's panel width, clamped to the panel's bounds. */
export function setRightPanelWidth(
  byProjectId: RightPanelByProject,
  projectId: string,
  width: number
): RightPanelByProject {
  if (!isHeight(width)) return byProjectId
  return updateProject(byProjectId, projectId, { width: clampRightPanelWidth(width) })
}

export function forgetRightPanelProject(
  byProjectId: RightPanelByProject,
  projectId: string
): RightPanelByProject {
  if (!(projectId in byProjectId)) return byProjectId
  const next = { ...byProjectId }
  delete next[projectId]
  return next
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Reads the persisted `{ byProjectId }` payload back, keeping only the known
 * fields of well-formed entries; a field that is missing, of the wrong type
 * or an unknown tab falls back to its default. Anything else reads as
 * nothing.
 */
export function decodePersistedRightPanel(value: unknown): RightPanelByProject {
  if (!isRecord(value) || !isRecord(value.byProjectId)) return {}
  const decoded: Record<string, ProjectRightPanel> = {}
  for (const [projectId, entry] of Object.entries(value.byProjectId)) {
    if (!isRecord(entry)) continue
    decoded[projectId] = {
      isOpen: entry.isOpen === true,
      fileTab: isRightPanelFileTab(entry.fileTab) ? entry.fileTab : DEFAULT_RIGHT_PANEL_FILE_TAB,
      bottomTab: isRightPanelBottomTab(entry.bottomTab)
        ? entry.bottomTab
        : DEFAULT_RIGHT_PANEL_BOTTOM_TAB,
      bottomHeight: isHeight(entry.bottomHeight)
        ? Math.round(entry.bottomHeight)
        : DEFAULT_BOTTOM_PANEL_HEIGHT,
      bottomCollapsed: entry.bottomCollapsed === true,
      // Layouts saved before the toggle existed have no view, and read as the list.
      changesView: isRightPanelChangesView(entry.changesView) ? entry.changesView : 'list',
      // Layouts saved before the panel was resizable have no width, and render the default.
      ...(isHeight(entry.width) ? { width: clampRightPanelWidth(entry.width) } : {})
    }
  }
  return decoded
}

/**
 * The project whose panel the window shows: the routed project, once it is
 * in the loaded project list and is the active workspace. Other pages (home,
 * settings, pull requests), a project that is not found, and a project the
 * window is still switching to have no panel.
 */
export function rightPanelProjectId(
  routeProjectId: string | null,
  projects: ReadonlyArray<{ readonly id: string }> | null,
  activeProjectId: string | null
): string | null {
  if (routeProjectId === null || projects === null || routeProjectId !== activeProjectId) {
    return null
  }
  return projects.some((project) => project.id === routeProjectId) ? routeProjectId : null
}
