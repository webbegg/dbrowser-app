/**
 * Pure rules behind the project page's browser: what the URL bar shows,
 * which overlay covers the page (empty, unreachable, crashed, unavailable),
 * when the dev server's URL is loaded on its own, and how a crashed guest
 * recovers. No React, no bridge, so each rule is unit-tested.
 */
import type { PreviewLoadFailure, PreviewState } from '@shared/contracts/preview'

/** A guest starts on `about:blank` (it needs a `src` to attach); that is no page. */
export function isBlankPage(url: string): boolean {
  return url === '' || url === 'about:blank'
}

/** The URL bar's text when not editing: the failed URL, the page's, or nothing. */
export function displayedPageUrl(state: PreviewState): string {
  if (state.failure) return state.failure.url
  return isBlankPage(state.url) ? '' : state.url
}

/**
 * What covers the browser's slot. `page` shows the guest; every other value
 * hides it behind a state of the page itself:
 *
 * - `unavailable`: no guest could be registered (an error and no guest);
 * - `crashed`: the page's renderer process died;
 * - `unreachable`: the last main-frame load failed;
 * - `empty`: nothing loaded yet (the dev server is not running, or its URL
 *   is on its way).
 */
export type BrowserOverlay = 'page' | 'empty' | 'unreachable' | 'crashed' | 'unavailable'

export function browserOverlay(input: {
  readonly state: PreviewState
  /** The preview entry's error (failed partition read or registration). */
  readonly error: string | null
}): BrowserOverlay {
  const { state, error } = input
  if (!state.attached && error !== null) return 'unavailable'
  if (state.crashed) return 'crashed'
  if (state.failure) return 'unreachable'
  if (!state.attached || isBlankPage(state.url)) return 'empty'
  return 'page'
}

export interface AutoLoadInput {
  /** The guest is registered, so main can load a URL in it. */
  readonly attached: boolean
  /** The dev server's URL while it is `running`, else `null`. */
  readonly devServerUrl: string | null
  /** The dev server URL already handled during the current run (reset when it stops). */
  readonly handledUrl: string | null
  /** The last dev server URL handled, any run: where the dev app lives. */
  readonly homeUrl: string | null
  readonly pageUrl: string
  /** The URL of the last failed main-frame load, if any. */
  readonly failureUrl: string | null
}

/**
 * - `wait`: nothing to decide yet (no guest, no running server, or this run
 *   was already handled);
 * - `skip`: this run is handled without loading anything;
 * - `navigate`: load `url`, which handles this run.
 */
export type AutoLoadDecision =
  | { readonly kind: 'wait' }
  | { readonly kind: 'skip' }
  | { readonly kind: 'navigate'; readonly url: string }

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Whether the browser loads the dev server's URL on its own when the server
 * reaches `running`. Once per run, and never away from a page the user
 * opened elsewhere:
 *
 * - an empty browser loads the dev server URL;
 * - a page of the dev server's origin stays (Vite's client reconnects and
 *   reloads it), unless its load failed: then that same URL is retried, so
 *   the path survives a restart;
 * - a page of the previous run's origin (the server moved to another port)
 *   follows the server to its new URL;
 * - any other page stays.
 */
export function autoLoadDecision(input: AutoLoadInput): AutoLoadDecision {
  const { attached, devServerUrl, handledUrl, homeUrl, pageUrl, failureUrl } = input
  if (!attached || devServerUrl === null || devServerUrl === handledUrl) return { kind: 'wait' }
  const location = failureUrl ?? (isBlankPage(pageUrl) ? null : pageUrl)
  if (location === null) return { kind: 'navigate', url: devServerUrl }
  const origin = originOf(location)
  if (origin !== null && origin === originOf(devServerUrl)) {
    return failureUrl !== null ? { kind: 'navigate', url: failureUrl } : { kind: 'skip' }
  }
  const homeOrigin = homeUrl === null ? null : originOf(homeUrl)
  if (homeOrigin !== null && origin === homeOrigin) {
    return { kind: 'navigate', url: devServerUrl }
  }
  return { kind: 'skip' }
}

/**
 * How the crashed state's Reload recovers: a guest main still holds reloads
 * (a new renderer process replaces the dead one); a guest that is gone is
 * mounted afresh.
 */
export function crashRecoveryAction(state: PreviewState): 'reload' | 'remount' {
  return state.attached ? 'reload' : 'remount'
}

/** Friendly reasons for common Chromium net errors (from t3code's preview constants). */
const LOAD_FAILURE_REASONS: Readonly<Record<string, string>> = {
  ERR_NAME_NOT_RESOLVED: 'DNS address could not be found',
  ERR_NAME_RESOLUTION_FAILED: 'DNS address could not be found',
  ERR_CONNECTION_REFUSED: 'Connection refused',
  ERR_CONNECTION_RESET: 'Connection was reset',
  ERR_CONNECTION_CLOSED: 'Connection was closed',
  ERR_CONNECTION_TIMED_OUT: 'Connection timed out',
  ERR_INTERNET_DISCONNECTED: 'No internet connection',
  ERR_TIMED_OUT: 'Connection timed out',
  ERR_CERT_AUTHORITY_INVALID: 'Certificate authority is not trusted',
  ERR_CERT_COMMON_NAME_INVALID: 'Certificate hostname mismatch',
  ERR_CERT_DATE_INVALID: 'Certificate is expired or not yet valid',
  ERR_TOO_MANY_REDIRECTS: 'Too many redirects'
}

/** The unreachable state's wording: the host, why, and the raw error label. */
export function describeLoadFailure(failure: PreviewLoadFailure): {
  readonly host: string
  readonly reason: string
  readonly label: string
} {
  let host = failure.url
  try {
    host = new URL(failure.url).host || failure.url
  } catch {
    // Not a URL: show it as it is.
  }
  const { description, code } = failure
  const reason =
    LOAD_FAILURE_REASONS[description] ?? (description.length > 0 ? description : 'Network error')
  const label = description.length > 0 ? description : `ERR_${Math.abs(code) || 'FAILED'}`
  return { host, reason, label }
}
