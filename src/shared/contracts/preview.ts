/**
 * The embedded browser's guests between the renderer and the main process.
 * Each project's page loads in a `<webview>` on its own persistent partition,
 * `persist:dbrowser-preview-<16 hex>`, where the hex is the start of the
 * sha256 of the project id. Main mints the names (hashing needs Node) and is
 * the only judge of which partitions may attach: its `will-attach-webview`
 * gate refuses any partition that is not a known project's, whatever the
 * renderer asks for.
 */
import { KEYBINDING_COMMANDS, type KeybindingCommand } from '../keybindings/types'

/** Persistent: a project's cookies and storage survive restarts. */
export const PREVIEW_PARTITION_PREFIX = 'persist:dbrowser-preview-'

/** How many hex characters of the sha256 of the project id name its partition. */
export const PREVIEW_PARTITION_HASH_LENGTH = 16

// The prefix holds no regular expression metacharacters.
const PREVIEW_PARTITION_PATTERN = new RegExp(
  `^${PREVIEW_PARTITION_PREFIX}[0-9a-f]{${PREVIEW_PARTITION_HASH_LENGTH}}$`
)

/**
 * Whether `value` has the shape of a dbrowser preview partition. A shape check
 * only: main still checks that the partition belongs to a known project.
 */
export function isPreviewPartition(value: unknown): value is string {
  return typeof value === 'string' && PREVIEW_PARTITION_PATTERN.test(value)
}

/**
 * The `webpreferences` attribute of every preview `<webview>`. Main forces the
 * same values (and more) in its `will-attach-webview` gate, so this string is
 * a declaration of intent, not the security boundary.
 *
 * Whitespace-free: Electron splits the attribute on `,` without trimming, so
 * a space would turn a key into an unknown one. Values are `true`/`false`;
 * `yes`/`no` would be read as truthy strings.
 */
export const PREVIEW_WEBVIEW_PREFERENCES =
  'sandbox=true,nodeIntegration=false,contextIsolation=true'

/*
 * The preview service. The renderer registers a project's `<webview>` by its
 * `webContentsId`; main checks that it is an attached guest of the asking
 * window on the project's own partition, then pushes its navigation state
 * and runs the toolbar actions. The renderer sends only a project id, a
 * webContents id and URLs; every input goes through the decoders below,
 * which return `null` for malformed input and fresh objects with only the
 * known fields otherwise. Main checks URLs (http(s) only) itself.
 */

/** Longest accepted project id (matches the other project inputs). */
export const MAX_PREVIEW_PROJECT_ID_LENGTH = 200
/** Longest URL the renderer may ask a guest to load. */
export const MAX_PREVIEW_URL_LENGTH = 8192
/** Main truncates page titles to this length before pushing them. */
export const MAX_PREVIEW_TITLE_LENGTH = 1024

/** A main-frame load that failed (unreachable server, DNS, TLS, ...). */
export interface PreviewLoadFailure {
  readonly url: string
  /** Chromium's net error code, e.g. -102 for a refused connection. */
  readonly code: number
  readonly description: string
}

/**
 * A project's browser, pushed on every change. `attached` is false while no
 * guest is registered (or after it was destroyed); the other page fields are
 * then empty. `zoomFactor` is the project's own zoom, kept across guests.
 */
export interface PreviewState {
  readonly projectId: string
  readonly attached: boolean
  /** The main frame's URL; `''` before the first navigation. */
  readonly url: string
  readonly title: string
  /** The main frame is loading. */
  readonly loading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  /** The page's renderer process died; a successful navigation clears it. */
  readonly crashed: boolean
  /** The last main-frame load failed; cleared when a new load starts. */
  readonly failure: PreviewLoadFailure | null
  readonly zoomFactor: number
}

/** The input of every action on a project's browser. */
export interface PreviewProjectInput {
  readonly projectId: string
}

/** Registers the `<webview>` of a project (`webview.getWebContentsId()`). */
export interface PreviewRegisterInput {
  readonly projectId: string
  readonly webContentsId: number
}

export interface PreviewNavigateInput {
  readonly projectId: string
  /** Must be an absolute http(s) URL; main refuses anything else. */
  readonly url: string
}

/**
 * An app shortcut pressed while a guest had the keyboard. Keystrokes inside
 * a focused `<webview>` never reach the host window, so main resolves the
 * chord against the app keybindings, swallows it, and pushes the command.
 */
export interface PreviewShortcutEvent {
  readonly projectId: string
  readonly command: KeybindingCommand
}

/** Longest failure message of a screenshot copy. */
export const MAX_PREVIEW_SCREENSHOT_ERROR_LENGTH = 1_000

/**
 * The browser menu's "Copy screenshot": main captures the page
 * (`webContents.capturePage`, never the debugger) and writes it to the
 * clipboard. The size is in device pixels.
 */
export type PreviewScreenshotCopyResult =
  | { readonly ok: true; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly error: string }

/** The state of a project without a registered guest. */
export function detachedPreviewState(projectId: string, zoomFactor = 1): PreviewState {
  return {
    projectId,
    attached: false,
    url: '',
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    failure: null,
    zoomFactor
  }
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProjectId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= MAX_PREVIEW_PROJECT_ID_LENGTH
  )
}

const COMMANDS: ReadonlySet<string> = new Set(KEYBINDING_COMMANDS)

function decodeLoadFailure(value: unknown): PreviewLoadFailure | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const { url, code, description } = value
  if (typeof url !== 'string' || !Number.isInteger(code) || typeof description !== 'string') {
    return undefined
  }
  return { url, code: code as number, description }
}

export function decodePreviewState(value: unknown): PreviewState | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { attached, url, title, loading, canGoBack, canGoForward, crashed, zoomFactor } = value
  const flags = [attached, loading, canGoBack, canGoForward, crashed]
  if (!flags.every((flag) => typeof flag === 'boolean')) return null
  if (typeof url !== 'string' || typeof title !== 'string') return null
  if (typeof zoomFactor !== 'number' || !Number.isFinite(zoomFactor) || zoomFactor <= 0) {
    return null
  }
  const failure = decodeLoadFailure(value.failure)
  if (failure === undefined) return null
  return {
    projectId: value.projectId,
    attached: attached as boolean,
    url,
    title,
    loading: loading as boolean,
    canGoBack: canGoBack as boolean,
    canGoForward: canGoForward as boolean,
    crashed: crashed as boolean,
    failure,
    zoomFactor
  }
}

export function decodePreviewProjectInput(value: unknown): PreviewProjectInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  return { projectId: value.projectId }
}

export function decodePreviewRegisterInput(value: unknown): PreviewRegisterInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { webContentsId } = value
  if (!Number.isSafeInteger(webContentsId) || (webContentsId as number) <= 0) return null
  return { projectId: value.projectId, webContentsId: webContentsId as number }
}

export function decodePreviewNavigateInput(value: unknown): PreviewNavigateInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { url } = value
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_PREVIEW_URL_LENGTH) {
    return null
  }
  return { projectId: value.projectId, url }
}

export function decodePreviewShortcutEvent(value: unknown): PreviewShortcutEvent | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { command } = value
  if (typeof command !== 'string' || !COMMANDS.has(command)) return null
  return { projectId: value.projectId, command: command as KeybindingCommand }
}

function isImageSide(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

export function decodePreviewScreenshotCopyResult(
  value: unknown
): PreviewScreenshotCopyResult | null {
  if (!isRecord(value)) return null
  const { ok, width, height, error } = value
  if (ok === true) {
    return isImageSide(width) && isImageSide(height) ? { ok, width, height } : null
  }
  if (ok === false && typeof error === 'string' && error.length > 0) {
    return error.length <= MAX_PREVIEW_SCREENSHOT_ERROR_LENGTH ? { ok, error } : null
  }
  return null
}
