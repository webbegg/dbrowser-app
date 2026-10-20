// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Where the browser host puts a project's `<webview>`: fixed over its slot's
 * rect while the slot shows it, and off-screen otherwise. A hidden guest is
 * moved, never unmounted: unmounting a `<webview>` destroys its page.
 *
 * Upstream: `resolveHostedBrowserWebviewWrapperStyle` of t3code
 * (`apps/web/src/browser/hostedBrowserWebviewStyle.ts`), without recording
 * or picture-in-picture.
 */

/** A slot's rect in window coordinates, in whole CSS pixels. */
export interface SurfaceRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface HostedWebviewStyle {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly zIndex: number
  readonly pointerEvents: 'auto' | 'none'
  readonly visibility: 'visible' | 'hidden'
}

export const HIDDEN_WEBVIEW_OFFSET = -100_000
/** Above the page content, below dialogs and popovers. */
const SHOWN_Z_INDEX = 30
/** The size of a guest that was never shown. */
const DEFAULT_HIDDEN_SIZE = { width: 1280, height: 800 } as const

/** A measured rect (`getBoundingClientRect()`), rounded, at least one pixel each way. */
export function surfaceRectOf(rect: {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}): SurfaceRect {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height))
  }
}

export function sameSurfaceRect(a: SurfaceRect | null, b: SurfaceRect): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/**
 * The fixed wrapper's style. A hidden guest keeps its last size so its page
 * does not reflow, and is `visibility: hidden` unless `keepPaintable`:
 * Electron can blank a macOS guest for good after it was hidden that way,
 * so macOS guests stay paintable off-screen (as upstream does).
 */
export function hostedWebviewStyle(input: {
  readonly rect: SurfaceRect | null
  readonly visible: boolean
  readonly keepPaintable: boolean
}): HostedWebviewStyle {
  const { rect, visible, keepPaintable } = input
  if (visible && rect) {
    return {
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height,
      zIndex: SHOWN_Z_INDEX,
      pointerEvents: 'auto',
      visibility: 'visible'
    }
  }
  return {
    left: HIDDEN_WEBVIEW_OFFSET,
    top: HIDDEN_WEBVIEW_OFFSET,
    width: rect?.width ?? DEFAULT_HIDDEN_SIZE.width,
    height: rect?.height ?? DEFAULT_HIDDEN_SIZE.height,
    zIndex: -1,
    pointerEvents: 'none',
    visibility: keepPaintable ? 'visible' : 'hidden'
  }
}
