/**
 * A project's browser actions, shared by its toolbar, its "…" menu and its
 * shortcuts (typed in its chrome, or forwarded out of its focused page):
 * open a URL, reload (a failed load opens its URL again: main reloads the
 * current URL instead of navigating), focus the URL bar, zoom and DevTools.
 * They run through `previewStore`, read at call time; a refused action
 * becomes a toast.
 */
import type { PreviewCommand } from '@renderer/components/GlobalShortcuts.logic'
import { toastManager } from '@renderer/components/ui/toast'
import { usePreviewStore } from '@renderer/previewStore'

export function reportPreviewFailure(title: string, cause: unknown): void {
  toastManager.add({
    type: 'error',
    title,
    description: cause instanceof Error ? cause.message : 'An error occurred.'
  })
}

/** Opens an absolute http(s) URL. */
export function openPreviewUrl(projectId: string, url: string): void {
  void usePreviewStore
    .getState()
    .navigatePreview(projectId, url)
    .catch((cause: unknown) => reportPreviewFailure('Could not open the page', cause))
}

/** Reloads the page, or opens a failed URL again. */
export function refreshPreview(projectId: string): void {
  const store = usePreviewStore.getState()
  const failure = store.projects[projectId]?.state.failure
  if (failure) {
    openPreviewUrl(projectId, failure.url)
    return
  }
  void store
    .reload(projectId)
    .catch((cause: unknown) => reportPreviewFailure('Could not reload the page', cause))
}

/** Focuses and selects the project's URL bar, when its page shows it. */
export function focusPreviewUrl(projectId: string): void {
  const chrome = Array.from(document.querySelectorAll<HTMLElement>('[data-preview-chrome]')).find(
    (element) => element.dataset.previewChrome === projectId
  )
  const input = chrome?.querySelector<HTMLInputElement>('[data-preview-url-input]')
  if (!input) return
  input.focus()
  input.select()
}

type ZoomAction = 'zoomIn' | 'zoomOut' | 'resetZoom'

export function zoomPreview(projectId: string, action: ZoomAction): void {
  void usePreviewStore
    .getState()
    [action](projectId)
    .catch((cause: unknown) => reportPreviewFailure('Could not zoom the page', cause))
}

export function openPreviewDevTools(projectId: string): void {
  void usePreviewStore
    .getState()
    .openDevTools(projectId)
    .catch((cause: unknown) => reportPreviewFailure('Could not open DevTools', cause))
}

export function runPreviewCommand(projectId: string, command: PreviewCommand): void {
  switch (command) {
    case 'preview.refresh':
      refreshPreview(projectId)
      return
    case 'preview.focusUrl':
      focusPreviewUrl(projectId)
      return
    case 'preview.zoomIn':
      zoomPreview(projectId, 'zoomIn')
      return
    case 'preview.zoomOut':
      zoomPreview(projectId, 'zoomOut')
      return
    case 'preview.resetZoom':
      zoomPreview(projectId, 'resetZoom')
      return
    case 'preview.devtools':
      openPreviewDevTools(projectId)
      return
  }
}
