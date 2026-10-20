/**
 * A project's browser state and actions, shared by its titlebar controls and
 * its surface: the state main pushed, the overlay that covers the surface
 * (see `browserOverlay`), and the toolbar and overlay actions. Actions go
 * through `previewStore`; a refused action becomes a toast. A failed load is
 * retried by opening its URL again (main reloads the current URL instead of
 * navigating).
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

function reportFailure(title: string, cause: unknown): void {
  toastManager.add({
    type: 'error',
    title,
    description: cause instanceof Error ? cause.message : 'An error occurred.'
  })
}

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
}

export function useProjectBrowser(projectId: string): ProjectBrowser {
  const entry = usePreviewStore((current) => current.projects[projectId])
  const navigatePreview = usePreviewStore((current) => current.navigatePreview)
  const goBack = usePreviewStore((current) => current.goBack)
  const goForward = usePreviewStore((current) => current.goForward)
  const reload = usePreviewStore((current) => current.reload)
  const remount = useBrowserSurfaceStore((current) => current.remount)
  const state = entry?.state ?? detachedPreviewState(projectId)
  const error = entry?.error ?? null
  const overlay: BrowserOverlay = isElectron ? browserOverlay({ state, error }) : 'unavailable'

  const open = (url: string): void => {
    void navigatePreview(projectId, url).catch((cause: unknown) =>
      reportFailure('Could not open the page', cause)
    )
  }

  return {
    state,
    error,
    overlay,
    open,
    goBack: () =>
      void goBack(projectId).catch((cause: unknown) => reportFailure('Could not go back', cause)),
    goForward: () =>
      void goForward(projectId).catch((cause: unknown) =>
        reportFailure('Could not go forward', cause)
      ),
    retry: () => {
      if (state.failure) open(state.failure.url)
      else
        void reload(projectId).catch((cause: unknown) =>
          reportFailure('Could not reload the page', cause)
        )
    },
    recoverCrash: () => {
      if (crashRecoveryAction(state) === 'remount') {
        remount(projectId)
        return
      }
      // The guest may be gone by now: mount a fresh one then.
      void reload(projectId).catch(() => remount(projectId))
    },
    remount: () => remount(projectId)
  }
}

export function reportInvalidAddress(): void {
  toastManager.add({
    type: 'error',
    title: 'Could not open the page',
    description: 'Only http and https pages can be opened.'
  })
}
