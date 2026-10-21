// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The projects' embedded browsers, one `<webview>` guest per project. The
 * renderer registers a project's guest by its `webContentsId`; the guest is
 * accepted only when it is a live webview attached to the asking window on
 * the project's own preview partition, so the renderer cannot hand main any
 * other webContents. Main then:
 *
 * - pushes the guest's navigation state (URL, title, loading, history,
 *   crash, main-frame load failure, zoom) on every change;
 * - runs the toolbar actions: navigate (http(s) only, checked here because
 *   main-initiated loads skip `will-navigate`), back, forward, reload, hard
 *   reload, zoom in/out/reset (kept per project and re-applied to every guest
 *   and after every navigation) and detached DevTools;
 * - forwards the app's shortcuts out of a focused guest: keystrokes in a
 *   `<webview>` never reach the host window, so a key down that resolves to
 *   an app command (the browser's own, such as `preview.refresh`, included)
 *   is swallowed and the command is pushed to the host, so Cmd/Ctrl+R in a
 *   page reloads the page. The application menu's other View chords (Force
 *   Reload, zoom, DevTools) are kept off the app while a page has the
 *   keyboard (`isPreviewViewMenuShortcut`).
 *
 * Main-only consumers (the agent automation's debugger leases, the MCP
 * server) read a project's live guest with `guestFor`, list the open guests'
 * URL and title with `openGuests`, and hear about guest changes through
 * `onGuestChange`; none is reachable from the renderer.
 *
 * T1's `webviewSecurity` stays the security boundary (attach gate, guest
 * hardening, `window.open`); this service only drives guests that passed it.
 * Electron is reached through injected functions so tests use fakes.
 *
 * Upstream: `registerWebview`, the navigation sync, `navigate`, zoom and
 * `openDevTools` of t3code (`apps/desktop/src/preview/Manager.ts`).
 */
import type { Event, Input, Session, WebContents } from 'electron'

import {
  MAX_PREVIEW_TITLE_LENGTH,
  detachedPreviewState,
  type PreviewLoadFailure,
  type PreviewNavigateInput,
  type PreviewProjectInput,
  type PreviewRegisterInput,
  type PreviewShortcutEvent,
  type PreviewState
} from '@shared/contracts/preview'
import type { ResolvedKeybindingsConfig } from '@shared/keybindings'
import { forwardedShortcutCommand, isPreviewViewMenuShortcut } from './previewShortcuts'
import { isHttpUrl, previewPartitionFor } from './webviewSecurity'

export type PreviewServiceErrorCode =
  /** The project is not (or no longer) in the project list. */
  | 'UNKNOWN_PROJECT'
  /** The webContents id is not a live guest of the asking window on the project's partition. */
  | 'GUEST_REFUSED'
  /** The project has no registered guest. */
  | 'NOT_REGISTERED'
  /** Only absolute http(s) URLs can be loaded. */
  | 'INVALID_URL'

export class PreviewServiceError extends Error {
  override readonly name = 'PreviewServiceError'

  constructor(
    readonly code: PreviewServiceErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** Discrete zoom levels mirroring Chrome's preset list. */
const ZOOM_LEVELS: ReadonlyArray<number> = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0
]
const DEFAULT_ZOOM_FACTOR = 1
const ZOOM_EPSILON = 0.001

/** The ladder index at or just below `current`. */
function findZoomStep(current: number): number {
  const index = ZOOM_LEVELS.findIndex(
    (level) => Math.abs(level - current) < ZOOM_EPSILON || level > current
  )
  if (index < 0) return ZOOM_LEVELS.length - 1
  return Math.abs(ZOOM_LEVELS[index] - current) < ZOOM_EPSILON ? index : index - 1
}

/** The next zoom level in `direction`, clamped to the ladder's ends. */
export function nextZoomFactor(current: number, direction: 'in' | 'out'): number {
  const step = findZoomStep(current)
  if (direction === 'in') return ZOOM_LEVELS[Math.min(step + 1, ZOOM_LEVELS.length - 1)]
  return ZOOM_LEVELS[Math.max(step - 1, 0)]
}

/** Aborted loads (a newer navigation replaced them) are not failures. */
const ERR_ABORTED = -3

export interface PreviewServiceOptions {
  /** `webContents.fromId`. */
  readonly fromId: (webContentsId: number) => WebContents | null
  /** `session.fromPartition`. */
  readonly sessionFor: (partition: string) => Session
  /** Whether the project is in the current project list. */
  readonly isKnownProject: (projectId: string) => boolean
  /** Receives every state change (main broadcasts them to the windows). */
  readonly emit: (state: PreviewState) => void
  /** Receives a forwarded app shortcut with the window hosting the guest. */
  readonly emitShortcut: (event: PreviewShortcutEvent, host: WebContents) => void
  /** `process.platform`. */
  readonly platform: string
  /** The app keybindings forwarded out of a focused guest. */
  readonly keybindings: ResolvedKeybindingsConfig
  readonly warn?: (message: string, cause?: unknown) => void
}

export interface PreviewService {
  /**
   * Registers the project's guest; `host` is the webContents that asked
   * (the IPC sender). Replaces a previous guest of the project. Rejects with
   * `GUEST_REFUSED` unless the id is a live webview of `host` on the
   * project's partition.
   */
  register(input: PreviewRegisterInput, host: WebContents): Promise<PreviewState>
  /** The project's current state (detached when no guest is registered). */
  getState(input: PreviewProjectInput): PreviewState
  /**
   * The partition the project's `<webview>` must use. Main mints the name
   * (hashing needs Node); rejects with `UNKNOWN_PROJECT` for other ids.
   */
  partition(input: PreviewProjectInput): string
  /** Loads an http(s) URL; the current URL is reloaded instead. A failed load is pushed, not thrown. */
  navigate(input: PreviewNavigateInput): Promise<PreviewState>
  goBack(input: PreviewProjectInput): Promise<PreviewState>
  goForward(input: PreviewProjectInput): Promise<PreviewState>
  reload(input: PreviewProjectInput): Promise<PreviewState>
  /** Reloads bypassing the cache. */
  hardReload(input: PreviewProjectInput): Promise<PreviewState>
  /** Zoom works without a guest too: it is the project's, applied on register. */
  zoomIn(input: PreviewProjectInput): Promise<PreviewState>
  zoomOut(input: PreviewProjectInput): Promise<PreviewState>
  resetZoom(input: PreviewProjectInput): Promise<PreviewState>
  /** Opens the guest's DevTools in their own window, or focuses them when open. */
  openDevTools(input: PreviewProjectInput): Promise<PreviewState>
  /** Detaches a removed project's guest and forgets the project. */
  removeProject(projectId: string): void
  /** Main only: the project's live registered guest, or null. */
  guestFor(projectId: string): WebContents | null
  /**
   * Main only: the known projects with a live guest, with its URL and
   * (truncated) title. Reads the webContents only; never the debugger.
   */
  openGuests(): PreviewGuestSummary[]
  /**
   * Main only: calls `listener` when a project's guest is registered,
   * replaced or destroyed, or the project is removed. Returns the unsubscribe.
   */
  onGuestChange(listener: (projectId: string) => void): () => void
}

/** A project's open browser page, read from its guest. */
export interface PreviewGuestSummary {
  readonly projectId: string
  readonly url: string
  readonly title: string
}

interface AttachedGuest {
  readonly contents: WebContents
  readonly host: WebContents
  readonly detach: () => void
}

interface PreviewEntry {
  guest: AttachedGuest | null
  zoomFactor: number
  crashed: boolean
  failure: PreviewLoadFailure | null
  /** The last state pushed, so unchanged states are not pushed again. */
  pushed: PreviewState | null
}

function sameState(a: PreviewState, b: PreviewState): boolean {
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

export function createPreviewService(options: PreviewServiceOptions): PreviewService {
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const entries = new Map<string, PreviewEntry>()
  const guestListeners = new Set<(projectId: string) => void>()

  const guestChanged = (projectId: string): void => {
    for (const listener of guestListeners) {
      try {
        listener(projectId)
      } catch (cause) {
        warn('A browser guest listener failed.', cause)
      }
    }
  }

  const requireKnown = (projectId: string): PreviewEntry => {
    if (!options.isKnownProject(projectId)) {
      throw new PreviewServiceError('UNKNOWN_PROJECT', 'Unknown project.')
    }
    let entry = entries.get(projectId)
    if (!entry) {
      entry = {
        guest: null,
        zoomFactor: DEFAULT_ZOOM_FACTOR,
        crashed: false,
        failure: null,
        pushed: null
      }
      entries.set(projectId, entry)
    }
    return entry
  }

  const requireGuest = (projectId: string): WebContents => {
    const contents = requireKnown(projectId).guest?.contents
    if (!contents || contents.isDestroyed()) {
      throw new PreviewServiceError('NOT_REGISTERED', 'The browser is not ready yet.')
    }
    return contents
  }

  const stateOf = (projectId: string, entry: PreviewEntry): PreviewState => {
    const contents = entry.guest?.contents
    if (!contents || contents.isDestroyed()) {
      return detachedPreviewState(projectId, entry.zoomFactor)
    }
    return {
      projectId,
      attached: true,
      url: contents.getURL(),
      title: contents.getTitle().slice(0, MAX_PREVIEW_TITLE_LENGTH),
      loading: contents.isLoadingMainFrame(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      crashed: entry.crashed,
      failure: entry.failure,
      zoomFactor: entry.zoomFactor
    }
  }

  /** Pushes the project's state when it changed; returns it either way. */
  const push = (projectId: string): PreviewState => {
    const entry = entries.get(projectId)
    if (!entry) return detachedPreviewState(projectId)
    const state = stateOf(projectId, entry)
    if (entry.pushed === null || !sameState(entry.pushed, state)) {
      entry.pushed = state
      options.emit(state)
    }
    return state
  }

  /**
   * Asserts the project's zoom on the guest. It is never read back: a guest
   * attaching while the app UI is zoomed inherits the app's level, and
   * Chromium keeps zoom per origin, so it is set again after navigations.
   */
  const applyZoom = (entry: PreviewEntry): void => {
    const contents = entry.guest?.contents
    if (!contents || contents.isDestroyed()) return
    try {
      contents.setZoomFactor(entry.zoomFactor)
    } catch (cause) {
      warn('Could not set the browser zoom.', cause)
    }
  }

  const attach = (projectId: string, contents: WebContents, host: WebContents): AttachedGuest => {
    const current = (): PreviewEntry | null => {
      const entry = entries.get(projectId)
      return entry?.guest?.contents === contents ? entry : null
    }
    const sync = (): void => {
      if (current()) push(projectId)
    }
    const startedLoading = (): void => {
      const entry = current()
      if (!entry) return
      entry.failure = null
      push(projectId)
    }
    const navigated = (): void => {
      const entry = current()
      if (!entry) return
      entry.crashed = false
      entry.failure = null
      applyZoom(entry)
      push(projectId)
    }
    const navigatedInPage = (_event: Event, _url: string, isMainFrame: boolean): void => {
      if (isMainFrame) sync()
    }
    const failed = (
      _event: Event,
      code: number,
      description: string,
      url: string,
      isMainFrame: boolean
    ): void => {
      const entry = current()
      if (!entry || !isMainFrame || code === ERR_ABORTED) return
      entry.failure = { url, code, description }
      push(projectId)
    }
    const gone = (): void => {
      const entry = current()
      if (!entry) return
      entry.crashed = true
      push(projectId)
    }
    const destroyed = (): void => {
      const entry = current()
      if (!entry) return
      entry.guest?.detach()
      entry.guest = null
      entry.crashed = false
      entry.failure = null
      push(projectId)
      guestChanged(projectId)
    }
    const beforeInput = (event: Event, input: Input): void => {
      if (!current()) return
      // The menu's View chords act on the app window: keep them off it.
      if (input.type === 'keyDown') {
        contents.setIgnoreMenuShortcuts(isPreviewViewMenuShortcut(input, options.platform))
      }
      const command = forwardedShortcutCommand(input, options)
      if (command === null) return
      event.preventDefault()
      // A held chord fires once; its repeats are swallowed too.
      if (input.isAutoRepeat || host.isDestroyed()) return
      options.emitShortcut({ projectId, command }, host)
    }

    contents.on('did-start-loading', startedLoading)
    contents.on('did-stop-loading', sync)
    contents.on('did-navigate', navigated)
    contents.on('did-navigate-in-page', navigatedInPage)
    contents.on('page-title-updated', sync)
    contents.on('did-fail-load', failed)
    contents.on('render-process-gone', gone)
    contents.on('destroyed', destroyed)
    contents.on('before-input-event', beforeInput)

    return {
      contents,
      host,
      detach: () => {
        contents.off('did-start-loading', startedLoading)
        contents.off('did-stop-loading', sync)
        contents.off('did-navigate', navigated)
        contents.off('did-navigate-in-page', navigatedInPage)
        contents.off('page-title-updated', sync)
        contents.off('did-fail-load', failed)
        contents.off('render-process-gone', gone)
        contents.off('destroyed', destroyed)
        contents.off('before-input-event', beforeInput)
      }
    }
  }

  /** Whether `contents` is a live webview of `host` on the project's own partition. */
  const isProjectGuest = (
    contents: WebContents | null,
    host: WebContents,
    projectId: string
  ): contents is WebContents =>
    contents !== null &&
    !contents.isDestroyed() &&
    contents.getType() === 'webview' &&
    contents.hostWebContents === host &&
    contents.session === options.sessionFor(previewPartitionFor(projectId))

  /** Runs a page action on the project's guest, then answers its state. */
  const onGuest = async (
    input: PreviewProjectInput,
    action: (contents: WebContents) => void
  ): Promise<PreviewState> => {
    action(requireGuest(input.projectId))
    return push(input.projectId)
  }

  const setZoom = async (
    input: PreviewProjectInput,
    next: (current: number) => number
  ): Promise<PreviewState> => {
    const entry = requireKnown(input.projectId)
    entry.zoomFactor = next(entry.zoomFactor)
    applyZoom(entry)
    return push(input.projectId)
  }

  return {
    register: async ({ projectId, webContentsId }, host) => {
      const entry = requireKnown(projectId)
      const contents = options.fromId(webContentsId)
      if (!isProjectGuest(contents, host, projectId)) {
        throw new PreviewServiceError('GUEST_REFUSED', 'This browser view cannot be registered.')
      }
      if (entry.guest?.contents !== contents) {
        entry.guest?.detach()
        entry.guest = attach(projectId, contents, host)
        entry.crashed = false
        entry.failure = null
        guestChanged(projectId)
      }
      applyZoom(entry)
      return push(projectId)
    },

    getState: ({ projectId }) => stateOf(projectId, requireKnown(projectId)),

    partition: ({ projectId }) => {
      if (!options.isKnownProject(projectId)) {
        throw new PreviewServiceError('UNKNOWN_PROJECT', 'Unknown project.')
      }
      return previewPartitionFor(projectId)
    },

    navigate: async ({ projectId, url }) => {
      if (!isHttpUrl(url)) {
        throw new PreviewServiceError('INVALID_URL', 'Only http and https pages can be opened.')
      }
      const contents = requireGuest(projectId)
      if (contents.getURL() === url) {
        contents.reload()
      } else {
        // A failed or replaced load rejects; the failure reaches the
        // renderer through `did-fail-load` instead.
        contents.loadURL(url).catch(() => undefined)
      }
      return push(projectId)
    },

    goBack: (input) =>
      onGuest(input, (contents) => {
        if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
      }),

    goForward: (input) =>
      onGuest(input, (contents) => {
        if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
      }),

    reload: (input) => onGuest(input, (contents) => contents.reload()),

    hardReload: (input) => onGuest(input, (contents) => contents.reloadIgnoringCache()),

    zoomIn: (input) => setZoom(input, (current) => nextZoomFactor(current, 'in')),

    zoomOut: (input) => setZoom(input, (current) => nextZoomFactor(current, 'out')),

    resetZoom: (input) => setZoom(input, () => DEFAULT_ZOOM_FACTOR),

    openDevTools: (input) =>
      onGuest(input, (contents) => {
        if (contents.isDevToolsOpened()) {
          contents.devToolsWebContents?.focus()
          return
        }
        contents.openDevTools({ mode: 'detach' })
      }),

    removeProject: (projectId) => {
      entries.get(projectId)?.guest?.detach()
      entries.delete(projectId)
      guestChanged(projectId)
    },

    guestFor: (projectId) => {
      if (!options.isKnownProject(projectId)) return null
      const contents = entries.get(projectId)?.guest?.contents
      return contents && !contents.isDestroyed() ? contents : null
    },

    openGuests: () => {
      const summaries: PreviewGuestSummary[] = []
      for (const [projectId, entry] of entries) {
        const contents = entry.guest?.contents
        if (!contents || contents.isDestroyed() || !options.isKnownProject(projectId)) continue
        summaries.push({
          projectId,
          url: contents.getURL(),
          title: contents.getTitle().slice(0, MAX_PREVIEW_TITLE_LENGTH)
        })
      }
      return summaries
    },

    onGuestChange: (listener) => {
      guestListeners.add(listener)
      return () => guestListeners.delete(listener)
    }
  }
}
