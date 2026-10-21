/**
 * A project's browser actions, shared by its toolbar, its "…" menu and its
 * shortcuts (typed in its chrome, or forwarded out of its focused page):
 * open a URL, reload (a failed load opens its URL again: main reloads the
 * current URL instead of navigating), focus the URL bar, zoom and DevTools.
 * They run through `previewStore`, read at call time; a refused action
 * becomes a toast. "Copy screenshot" (menu only) asks main to copy the page
 * to the clipboard and confirms with a toast.
 */
import type { DesktopBridge } from '@shared/contracts'
import { decodePreviewScreenshotCopyResult } from '@shared/contracts/preview'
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

function readDesktopBridge(): Partial<DesktopBridge> | undefined {
  return (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

const COPY_SCREENSHOT_FAILED = 'Could not copy a screenshot'

/** Copies a PNG of the project's page to the clipboard; a toast says how it went. */
export async function copyPreviewScreenshot(
  projectId: string,
  readBridge: () => Partial<DesktopBridge> | undefined = readDesktopBridge
): Promise<void> {
  const copy = readBridge()?.copyPreviewScreenshot
  if (!copy) {
    reportPreviewFailure(COPY_SCREENSHOT_FAILED, new Error('Screenshots need the desktop app.'))
    return
  }
  try {
    const result = decodePreviewScreenshotCopyResult(await copy({ projectId }))
    if (result?.ok) {
      toastManager.add({
        type: 'success',
        title: 'Screenshot copied',
        description: `${result.width} × ${result.height} pixels`
      })
      return
    }
    toastManager.add({
      type: 'error',
      title: COPY_SCREENSHOT_FAILED,
      description: result?.error ?? 'An error occurred.'
    })
  } catch (cause) {
    reportPreviewFailure(COPY_SCREENSHOT_FAILED, cause)
  }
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
