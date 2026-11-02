// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Pure state of the right panel, per project: whether it is open and which
 * tab it shows. Upstream keeps an ordered set of surfaces per chat thread;
 * dbrowser keys by project and has one fixed tab per kind, so a project only
 * remembers its visibility and active kind.
 *
 * Kinds are listed in tab order: the dev server's output, then the browser's
 * console and its network calls (the environment became a page of its own);
 * later phases add theirs here.
 */

export const RIGHT_PANEL_KINDS = ['devServer', 'console', 'network'] as const
export type RightPanelKind = (typeof RIGHT_PANEL_KINDS)[number]

/** The tab a project's panel opens on the first time. */
export const DEFAULT_RIGHT_PANEL_KIND: RightPanelKind = RIGHT_PANEL_KINDS[0]

export interface ProjectRightPanel {
  readonly isOpen: boolean
  /** The tab the panel shows, kept while it is hidden so reopening restores it. */
  readonly activeKind: RightPanelKind
}

export type RightPanelByProject = Readonly<Record<string, ProjectRightPanel>>

export const CLOSED_RIGHT_PANEL: ProjectRightPanel = {
  isOpen: false,
  activeKind: DEFAULT_RIGHT_PANEL_KIND
}

export function isRightPanelKind(value: unknown): value is RightPanelKind {
  return typeof value === 'string' && (RIGHT_PANEL_KINDS as readonly string[]).includes(value)
}

export function projectRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string
): ProjectRightPanel {
  return byProjectId[projectId] ?? CLOSED_RIGHT_PANEL
}

function withProject(
  byProjectId: RightPanelByProject,
  projectId: string,
  next: ProjectRightPanel
): RightPanelByProject {
  const current = byProjectId[projectId]
  if (current && current.isOpen === next.isOpen && current.activeKind === next.activeKind) {
    return byProjectId
  }
  return { ...byProjectId, [projectId]: next }
}

/** Shows the project's panel on `kind`. */
export function openRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string,
  kind: RightPanelKind
): RightPanelByProject {
  return withProject(byProjectId, projectId, { isOpen: true, activeKind: kind })
}

/** Hides the project's panel, keeping its tab. */
export function closeRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string
): RightPanelByProject {
  const current = byProjectId[projectId]
  if (!current?.isOpen) return byProjectId
  return withProject(byProjectId, projectId, { ...current, isOpen: false })
}

/** Shows the project's panel on its last tab, or hides it. */
export function toggleRightPanel(
  byProjectId: RightPanelByProject,
  projectId: string
): RightPanelByProject {
  const current = projectRightPanel(byProjectId, projectId)
  return withProject(byProjectId, projectId, { ...current, isOpen: !current.isOpen })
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
 * fields of well-formed entries; an unknown kind (one since removed, like
 * the old Environment tab) falls back to the default tab. Anything else
 * (the global v1 payload included) reads as nothing.
 */
export function decodePersistedRightPanel(value: unknown): RightPanelByProject {
  if (!isRecord(value) || !isRecord(value.byProjectId)) return {}
  const decoded: Record<string, ProjectRightPanel> = {}
  for (const [projectId, entry] of Object.entries(value.byProjectId)) {
    if (!isRecord(entry)) continue
    decoded[projectId] = {
      isOpen: entry.isOpen === true,
      activeKind: isRightPanelKind(entry.activeKind) ? entry.activeKind : DEFAULT_RIGHT_PANEL_KIND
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
