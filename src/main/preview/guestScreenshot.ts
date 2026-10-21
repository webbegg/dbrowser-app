/**
 * The browser menu's "Copy screenshot": captures a project's guest with
 * `webContents.capturePage()` and writes the image to the clipboard. The
 * capture reads the compositor, not the debugger, so it works while
 * DevTools are open and never starts or ends an agent's debugger lease.
 *
 * A guest that has not painted yet (just attached, or a window that was
 * hidden) can capture as an empty image, so an empty or failed capture is
 * tried again: `CAPTURE_ATTEMPTS` times in all, `CAPTURE_RETRY_DELAY_MS`
 * apart. Electron is reached through injected functions so tests use fakes.
 */
import {
  MAX_PREVIEW_SCREENSHOT_ERROR_LENGTH,
  type PreviewScreenshotCopyResult
} from '@shared/contracts/preview'

export const CAPTURE_ATTEMPTS = 3
export const CAPTURE_RETRY_DELAY_MS = 150

/** A captured image, as far as copying needs it (Electron's `NativeImage`). */
export interface CapturedImage {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
}

export interface ScreenshotCopierOptions<TImage extends CapturedImage> {
  /** The project's live guest (`previewService.guestFor`), or null. */
  readonly guestFor: (projectId: string) => { capturePage(): Promise<TImage> } | null
  /** Writes the image to the clipboard (Electron 44: `clipboard.write` of a PNG item). */
  readonly writeImage: (image: TImage) => Promise<void> | void
  readonly sleep?: (ms: number) => Promise<void>
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function failure(error: string): PreviewScreenshotCopyResult {
  return { ok: false, error: error.slice(0, MAX_PREVIEW_SCREENSHOT_ERROR_LENGTH) }
}

export function createScreenshotCopier<TImage extends CapturedImage>(
  options: ScreenshotCopierOptions<TImage>
): (projectId: string) => Promise<PreviewScreenshotCopyResult> {
  const sleep = options.sleep ?? wait
  const copy = async (image: TImage): Promise<PreviewScreenshotCopyResult> => {
    try {
      await options.writeImage(image)
    } catch (cause) {
      return failure(`Could not write to the clipboard: ${messageOf(cause)}`)
    }
    const { width, height } = image.getSize()
    return { ok: true, width, height }
  }
  return async (projectId) => {
    let lastError = 'The page has not been drawn yet. Try again in a moment.'
    for (let attempt = 1; attempt <= CAPTURE_ATTEMPTS; attempt++) {
      if (attempt > 1) await sleep(CAPTURE_RETRY_DELAY_MS)
      const guest = options.guestFor(projectId)
      if (!guest) return failure('The browser is not open for this project.')
      try {
        const image = await guest.capturePage()
        if (!image.isEmpty()) return await copy(image)
      } catch (cause) {
        lastError = `Could not capture the page: ${messageOf(cause)}`
      }
    }
    return failure(lastError)
  }
}
