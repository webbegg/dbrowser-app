/**
 * What the workspace launcher lists, which workspace it has selected, and
 * what its button says. The words for what a switch stops come from main's
 * preview (`describeSwitchStops`); the launcher never guesses what runs.
 */
import type { Project, WorkspaceSwitchPreview } from '@shared/contracts'
import { normalizeSearchText } from '@renderer/lib/utils'
import { describeSwitchStops } from './switchWorkspace.logic'

type LauncherWorkspace = Pick<Project, 'id' | 'title'>

/** Main's preview of leaving the active workspace for the selected one. */
export type LauncherPreview =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly preview: WorkspaceSwitchPreview }
  | { readonly status: 'failed' }

export type LauncherNotice =
  | { readonly kind: 'stops'; readonly heading: string; readonly items: readonly string[] }
  | { readonly kind: 'quiet'; readonly text: string }

export interface LauncherAction {
  readonly label: string
  readonly notice: LauncherNotice | null
  /** `false` until the launcher can say what leaving stops. */
  readonly ready: boolean
}

/** Every workspace, most recently opened first, matching `query` by title or folder. */
export function listLauncherWorkspaces(projects: readonly Project[], query: string): Project[] {
  const needle = normalizeSearchText(query)
  return projects
    .filter(
      (project) =>
        needle === '' ||
        normalizeSearchText(`${project.title} ${project.workspaceRoot}`).includes(needle)
    )
    .sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
}

/**
 * The picked workspace while the list still shows it; otherwise the most
 * recent one that is not active, since the launcher is for going elsewhere.
 */
export function selectLauncherWorkspace<T extends LauncherWorkspace>(
  list: readonly T[],
  selectedId: string | null,
  activeProjectId: string | null
): T | null {
  return (
    list.find((project) => project.id === selectedId) ??
    list.find((project) => project.id !== activeProjectId) ??
    list[0] ??
    null
  )
}

/** The id `delta` rows away from `selectedId`, clamped to the list. */
export function moveLauncherSelection(
  list: readonly LauncherWorkspace[],
  selectedId: string | null,
  delta: number
): string | null {
  if (list.length === 0) return null
  const index = Math.max(
    0,
    list.findIndex((project) => project.id === selectedId)
  )
  return list[Math.min(list.length - 1, Math.max(0, index + delta))]?.id ?? null
}

/** The button and the notice above it for the selected workspace. */
export function describeLauncherAction({
  selected,
  active,
  preview
}: {
  readonly selected: LauncherWorkspace
  readonly active: LauncherWorkspace | null
  readonly preview: LauncherPreview | null
}): LauncherAction {
  const open = `Open ${selected.title}`
  if (active?.id === selected.id) {
    return { label: `Back to ${selected.title}`, notice: null, ready: true }
  }
  if (active === null) return { label: open, notice: null, ready: true }
  if (preview === null || preview.status === 'loading') {
    return { label: open, notice: null, ready: false }
  }
  if (preview.status === 'failed') {
    return {
      label: open,
      notice: { kind: 'quiet', text: `Could not check what is running in ${active.title}.` },
      ready: true
    }
  }
  const { closes, needsConfirm } = preview.preview
  return {
    label: needsConfirm ? `Stop ${active.title} and open ${selected.title}` : open,
    notice:
      closes.length > 0
        ? {
            kind: 'stops',
            heading: `Leaving ${active.title} stops:`,
            items: describeSwitchStops(closes)
          }
        : { kind: 'quiet', text: `Nothing is running in ${active.title}.` },
    ready: true
  }
}
