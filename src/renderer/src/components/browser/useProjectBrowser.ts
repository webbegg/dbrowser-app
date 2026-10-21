/**
 * A project's browser state and actions, shared by its titlebar controls, its
 * "…" menu and its surface: the state main pushed, the overlay that covers
 * the surface (see `browserOverlay`), and the toolbar, menu and overlay
 * actions (see `previewCommands`; a refused action becomes a toast).
 */
import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import { useBrowserSurfaceStore } from '@renderer/browser/browserSurfaceStore'
import {
  browserOverlay,
  crashRecoveryAction,
  type BrowserOverlay
} from '@renderer/browser/browserView.logic'
import { toastManager } from '@renderer/components/ui/toast'
import { isElectron } from '@renderer/lib/env'
import { usePreviewStore } from '@renderer/previewStore'
import {
  copyPreviewScreenshot,
  openPreviewDevTools,
  openPreviewUrl,
  refreshPreview,
  reportPreviewFailure,
  zoomPreview
} from './previewCommands'

export interface ProjectBrowser {
  readonly state: PreviewState
  /** Why the browser could not start, if it could not. */
  readonly error: string | null
  readonly overlay: BrowserOverlay
  /** Opens an absolute http(s) URL. */
  readonly open: (url: string) => void
  readonly goBack: () => void
  readonly goForward: () => void
  /** Reloads the page, or opens a failed URL again. */
  readonly retry: () => void
  /** The crashed state's Reload: reloads the guest, or mounts a fresh one. */
  readonly recoverCrash: () => void
  /** Mounts a fresh guest (the unavailable state's Retry). */
  readonly remount: () => void
  readonly zoomIn: () => void
  readonly zoomOut: () => void
  readonly resetZoom: () => void
  readonly openDevTools: () => void
  /** Copies a PNG of the page to the clipboard (a toast confirms). */
  readonly copyScreenshot: () => void
}

export function useProjectBrowser(projectId: string): ProjectBrowser {
  const entry = usePreviewStore((current) => current.projects[projectId])
  const goBack = usePreviewStore((current) => current.goBack)
  const goForward = usePreviewStore((current) => current.goForward)
  const reload = usePreviewStore((current) => current.reload)
  const remount = useBrowserSurfaceStore((current) => current.remount)
  const state = entry?.state ?? detachedPreviewState(projectId)
  const error = entry?.error ?? null
  const overlay: BrowserOverlay = isElectron ? browserOverlay({ state, error }) : 'unavailable'

  return {
    state,
    error,
    overlay,
    open: (url) => openPreviewUrl(projectId, url),
    goBack: () =>
      void goBack(projectId).catch((cause: unknown) =>
        reportPreviewFailure('Could not go back', cause)
      ),
    goForward: () =>
      void goForward(projectId).catch((cause: unknown) =>
        reportPreviewFailure('Could not go forward', cause)
      ),
    retry: () => refreshPreview(projectId),
    recoverCrash: () => {
      if (crashRecoveryAction(state) === 'remount') {
        remount(projectId)
        return
      }
      // The guest may be gone by now: mount a fresh one then.
      void reload(projectId).catch(() => remount(projectId))
    },
    remount: () => remount(projectId),
    zoomIn: () => zoomPreview(projectId, 'zoomIn'),
    zoomOut: () => zoomPreview(projectId, 'zoomOut'),
    resetZoom: () => zoomPreview(projectId, 'resetZoom'),
    openDevTools: () => openPreviewDevTools(projectId),
    copyScreenshot: () => void copyPreviewScreenshot(projectId)
  }
}

export function reportInvalidAddress(): void {
  toastManager.add({
    type: 'error',
    title: 'Could not open the page',
    description: 'Only http and https pages can be opened.'
  })
}
