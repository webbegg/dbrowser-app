/**
 * Pure helpers behind `previewStore`: a project's entry, folding a pushed or
 * answered state into it, and the zoom label. No React, no bridge, so each
 * rule is unit-tested.
 */
import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'

export interface PreviewEntry {
  /** What main last said about the project's browser. */
  readonly state: PreviewState
  /** Why the last registration or read failed, until one succeeds. */
  readonly error: string | null
}

export function emptyPreviewEntry(projectId: string): PreviewEntry {
  return { state: detachedPreviewState(projectId), error: null }
}

function samePreviewState(a: PreviewState, b: PreviewState): boolean {
  return (
    a.projectId === b.projectId &&
    a.attached === b.attached &&
    a.url === b.url &&
    a.title === b.title &&
    a.loading === b.loading &&
    a.canGoBack === b.canGoBack &&
    a.canGoForward === b.canGoForward &&
    a.crashed === b.crashed &&
    a.zoomFactor === b.zoomFactor &&
    a.failure?.url === b.failure?.url &&
    a.failure?.code === b.failure?.code &&
    a.failure?.description === b.failure?.description
  )
}

/** The entry with a new state; the same entry when nothing changed. */
export function applyPreviewState(entry: PreviewEntry, state: PreviewState): PreviewEntry {
  return samePreviewState(entry.state, state) ? entry : { ...entry, state }
}

/** The zoom indicator's label, e.g. `110%`. */
export function previewZoomPercent(zoomFactor: number): string {
  return `${Math.round(zoomFactor * 100)}%`
}
