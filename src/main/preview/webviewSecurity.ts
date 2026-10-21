// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The security boundary of the embedded browser. The main window hosts
 * `<webview>` guests that load untrusted pages, so:
 *
 * - only a known project's preview partition may attach (`will-attach-webview`),
 *   with an empty, `about:blank` or http(s) `src`, and the guest is forced
 *   sandboxed, isolated and without Node, with main's own guest preload
 *   (`src/preload/guest.ts`, element pick) in place of any preload the
 *   renderer named;
 * - the main window itself never navigates away from the app; http(s) links
 *   that would take it elsewhere open in the system browser;
 * - a guest's `window.open` opens http(s) URLs in the system browser and
 *   creates no window; its navigations and redirects stay on http(s);
 * - a preview partition grants only clipboard writes and fullscreen;
 * - a removed project's partition storage and cache are cleared.
 *
 * The decisions are pure functions; `createWebviewSecurity` wires them to the
 * host window's webContents and the partition sessions, which it takes as
 * arguments so it never imports Electron at runtime.
 *
 * Upstream: the `will-attach-webview` gate, the host navigation lock and the
 * preview permission list follow t3code (`apps/desktop/src/window/DesktopWindow.ts`,
 * `apps/desktop/src/preview/BrowserSession.ts`, `Manager.ts`).
 */
import { createHash } from 'node:crypto'

import type { Session, WebContents, WebPreferences } from 'electron'
import {
  PREVIEW_PARTITION_HASH_LENGTH,
  PREVIEW_PARTITION_PREFIX,
  isPreviewPartition
} from '@shared/contracts/preview'

/** The project's preview partition: `persist:dbrowser-preview-<16 hex of sha256(projectId)>`. */
export function previewPartitionFor(projectId: string): string {
  const hash = createHash('sha256').update(projectId).digest('hex')
  return `${PREVIEW_PARTITION_PREFIX}${hash.slice(0, PREVIEW_PARTITION_HASH_LENGTH)}`
}

export interface PreviewPartitions {
  /** Replaces the known projects with `projectIds` (the full current list). */
  sync(projectIds: Iterable<string>): void
  /** Whether `partition` belongs to a known project. */
  has(partition: string): boolean
  /** The known project owning `partition`, or `null`. */
  projectIdFor(partition: string): string | null
}

/**
 * The partitions of the current projects. `will-attach-webview` is
 * synchronous while the project list is read asynchronously, so main keeps
 * this in step with the project service's pushes.
 */
export function createPreviewPartitions(): PreviewPartitions {
  let byPartition = new Map<string, string>()
  return {
    sync: (projectIds) => {
      const next = new Map<string, string>()
      for (const projectId of projectIds) {
        next.set(previewPartitionFor(projectId), projectId)
      }
      byPartition = next
    },
    has: (partition) => byPartition.has(partition),
    projectIdFor: (partition) => byPartition.get(partition) ?? null
  }
}

function parseUrl(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** An absolute http or https URL. */
export function isHttpUrl(url: string): boolean {
  const parsed = parseUrl(url)
  return parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:')
}

/** A guest may start empty, on `about:blank`, or on an http(s) page. */
export function isAllowedWebviewSrc(src: string | undefined): boolean {
  return src === undefined || src === '' || src === 'about:blank' || isHttpUrl(src)
}

/**
 * The `will-attach-webview` decision: the partition must be a preview
 * partition (shape) of a known project (`isKnownPartition`), and the initial
 * `src` must be allowed. A missing partition would be the app's own default
 * session, so it is refused too.
 */
export function shouldAttachWebview(
  params: { readonly partition?: string; readonly src?: string },
  isKnownPartition: (partition: string) => boolean
): boolean {
  const { partition } = params
  return (
    isPreviewPartition(partition) && isKnownPartition(partition) && isAllowedWebviewSrc(params.src)
  )
}

/** A guest's web preferences; `preloadURL` is a `<webview>` field the typings omit. */
export type GuestWebPreferences = WebPreferences & { preloadURL?: string }

/**
 * Forces an attaching guest's preferences, whatever its `webpreferences`
 * attribute said: sandboxed, isolated, no Node anywhere, web security on,
 * and HTML fullscreen filling the webview instead of the window. Any
 * preload the renderer named is dropped; `guestPreload` (main's own, an
 * absolute path) is set instead when given.
 */
export function hardenGuestWebPreferences(
  webPreferences: GuestWebPreferences,
  guestPreload: string | null = null
): void {
  webPreferences.sandbox = true
  webPreferences.nodeIntegration = false
  webPreferences.nodeIntegrationInSubFrames = false
  webPreferences.nodeIntegrationInWorker = false
  webPreferences.contextIsolation = true
  webPreferences.webSecurity = true
  webPreferences.allowRunningInsecureContent = false
  webPreferences.disableHtmlFullscreenWindowResize = true
  delete webPreferences.preload
  delete webPreferences.preloadURL
  if (guestPreload !== null) webPreferences.preload = guestPreload
}

/**
 * What a guest's `window.open` (or `target="_blank"` link) does: http(s)
 * URLs open in the system browser, so OAuth popups keep working there; the
 * guest never gets a window, and other schemes are dropped.
 */
export function guestWindowOpenAction(url: string): 'open-external' | 'deny' {
  return isHttpUrl(url) ? 'open-external' : 'deny'
}

/** A guest navigation or redirect may only reach http(s) pages. */
export function isAllowedGuestNavigation(url: string): boolean {
  return isHttpUrl(url)
}

/**
 * The permissions a preview page gets. `clipboard-sanitized-write` backs
 * `navigator.clipboard.writeText()` (the copy buttons of error overlays);
 * `fullscreen` fills the webview only (see `hardenGuestWebPreferences`).
 * Everything else, including the camera, location and notifications, is
 * denied.
 */
const ALLOWED_PREVIEW_PERMISSIONS: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
  'fullscreen'
])

export function isAllowedPreviewPermission(permission: string): boolean {
  return ALLOWED_PREVIEW_PERMISSIONS.has(permission)
}

/**
 * Whether `url` is the app's own renderer. `appUrl` is the URL the window
 * loaded: the Vite dev server in development (any page of that origin) or
 * the bundled `index.html` in production (that file, any query or hash).
 */
export function isAppUrl(url: string, appUrl: string): boolean {
  const target = parseUrl(url)
  const app = parseUrl(appUrl)
  if (!target || !app) return false
  return app.protocol === 'file:'
    ? target.protocol === 'file:' && target.host === app.host && target.pathname === app.pathname
    : target.origin === app.origin
}

/**
 * The main window's `will-navigate` decision: the app's own renderer
 * (`isAppUrl`) is allowed; anything else is prevented, and http(s) targets
 * open in the system browser. Hash routing does not fire `will-navigate` at
 * all.
 */
export function hostNavigationAction(
  url: string,
  appUrl: string
): 'allow' | 'open-external' | 'deny' {
  if (isAppUrl(url, appUrl)) return 'allow'
  return isHttpUrl(url) ? 'open-external' : 'deny'
}

export interface WebviewSecurity {
  /** Installs the gate, the navigation lock and the guest handling on a host window. */
  attach(host: WebContents, appUrl: string): void
  /** Clears a project's partition storage and cache; failures are logged, never thrown. */
  clearProject(projectId: string): Promise<void>
}

export function createWebviewSecurity(options: {
  readonly isKnownPartition: (partition: string) => boolean
  /** Main's guest preload (absolute path), or `null` for guests without one. */
  readonly guestPreload: string | null
  /** `shell.openExternal`; only ever called with http(s) URLs. */
  readonly openExternal: (url: string) => Promise<void> | void
  /** `session.fromPartition`. */
  readonly sessionFor: (partition: string) => Session
  readonly warn?: (message: string, cause?: unknown) => void
}): WebviewSecurity {
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const permissionsInstalled = new Set<string>()

  const openExternal = (url: string): void => {
    const failed = (cause: unknown): void =>
      warn('Could not open a link in the system browser.', cause)
    try {
      Promise.resolve(options.openExternal(url)).catch(failed)
    } catch (cause) {
      failed(cause)
    }
  }

  const installPermissions = (partition: string): void => {
    if (permissionsInstalled.has(partition)) return
    permissionsInstalled.add(partition)
    const session = options.sessionFor(partition)
    session.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(isAllowedPreviewPermission(permission))
    })
    session.setPermissionCheckHandler((_webContents, permission) =>
      isAllowedPreviewPermission(permission)
    )
  }

  const hardenGuest = (guest: WebContents): void => {
    guest.setWindowOpenHandler(({ url }) => {
      if (guestWindowOpenAction(url) === 'open-external') openExternal(url)
      return { action: 'deny' }
    })
    guest.on('will-navigate', (event) => {
      if (!isAllowedGuestNavigation(event.url)) event.preventDefault()
    })
    guest.on('will-redirect', (event) => {
      if (!isAllowedGuestNavigation(event.url)) event.preventDefault()
    })
  }

  return {
    attach: (host, appUrl) => {
      host.on('will-attach-webview', (event, webPreferences, params) => {
        if (!shouldAttachWebview(params, options.isKnownPartition)) {
          event.preventDefault()
          return
        }
        hardenGuestWebPreferences(webPreferences, options.guestPreload)
        installPermissions(params.partition)
      })
      host.on('did-attach-webview', (_event, guest) => hardenGuest(guest))
      host.on('will-navigate', (event) => {
        const action = hostNavigationAction(event.url, appUrl)
        if (action === 'allow') return
        event.preventDefault()
        if (action === 'open-external') openExternal(event.url)
      })
    },
    clearProject: async (projectId) => {
      const partition = previewPartitionFor(projectId)
      let session: Session
      try {
        session = options.sessionFor(partition)
      } catch (cause) {
        warn('Could not clear the browser data of a removed project.', cause)
        return
      }
      // Independent: a failure to clear one never leaves the other behind.
      // Each call runs inside `then` so a synchronous throw settles too.
      const [storage, cache] = await Promise.allSettled([
        Promise.resolve().then(() => session.clearStorageData()),
        Promise.resolve().then(() => session.clearCache())
      ])
      if (storage.status === 'rejected') {
        warn('Could not clear the browser storage of a removed project.', storage.reason)
      }
      if (cache.status === 'rejected') {
        warn('Could not clear the browser cache of a removed project.', cache.reason)
      }
    }
  }
}
