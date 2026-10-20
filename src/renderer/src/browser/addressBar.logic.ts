// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * What the browser's URL bar opens for what the user typed. Main loads only
 * absolute http(s) URLs, so the bar adds the scheme: `http://` for loopback
 * hosts (`localhost:3000`, `127.0.0.1`, `[::1]`), `https://` for any other
 * host. Text that is not an address becomes a web search.
 *
 * Upstream: `resolveAddressBarInput` and `normalizePreviewUrl` of t3code
 * (`packages/shared/src/preview.ts`), returning `null` instead of throwing.
 */

const SEARCH_URL = 'https://duckduckgo.com/?q='

const LOOPBACK_PREFIX_PATTERN = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::|\/|$)/i
/** A bare host that is always an address: localhost, an IPv4 literal, or a bracketed IPv6 one. */
const ADDRESS_HOST_PATTERN = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\])$/i
const BARE_HOST_PORT_PATTERN = /^[^/?#:@]+:\d+(?:[/?#]|$)/
/**
 * Registered schemes that are never a bare host, so `ftp:21` or `tel:5551234`
 * is refused rather than read as host and port.
 */
const KNOWN_NON_WEB_SCHEMES: ReadonlySet<string> = new Set([
  'about:',
  'blob:',
  'chrome:',
  'data:',
  'file:',
  'ftp:',
  'javascript:',
  'mailto:',
  'sms:',
  'ssh:',
  'tel:',
  'view-source:',
  'ws:',
  'wss:'
])

function schemeOf(input: string): string | undefined {
  return /^([A-Za-z][A-Za-z\d+.-]*):/.exec(input)?.[1]?.toLowerCase().concat(':')
}

/**
 * A fully qualified http(s) URL for `input`: loopback hosts get `http://`,
 * other bare hosts `https://`; `null` for empty, unparseable or non-http(s)
 * input.
 */
export function normalizeBrowserUrl(input: string): string | null {
  const trimmed = input.trim()
  if (trimmed.length === 0) return null
  const scheme = LOOPBACK_PREFIX_PATTERN.test(trimmed) ? 'http' : 'https'
  const candidate = trimmed.includes('://') ? trimmed : `${scheme}://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  return parsed.href
}

/**
 * Turns what the user typed into the URL to open: an address as
 * `normalizeBrowserUrl` reads it, or else a web search for the text. Text is
 * an address when it has a scheme, or no spaces and a host that has a dot, a
 * port, or is localhost or an IP. `null` for empty input or an explicit
 * scheme other than http(s) (`file://`, `mailto:`, `javascript:`).
 */
export function resolveAddressBarInput(input: string): string | null {
  const trimmed = input.trim()
  if (trimmed.length === 0 || /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) {
    return normalizeBrowserUrl(trimmed)
  }
  if (!/\s/.test(trimmed)) {
    // `mailto:x` or `data:...` is an explicit scheme; `example.com:8080` or
    // `devbox:8080` is a bare host and port.
    const scheme = schemeOf(trimmed)
    if (
      scheme !== undefined &&
      (KNOWN_NON_WEB_SCHEMES.has(scheme) || !BARE_HOST_PORT_PATTERN.test(trimmed))
    ) {
      if (scheme !== 'http:' && scheme !== 'https:') return null
      return normalizeBrowserUrl(trimmed)
    }
    const authority = (trimmed.split(/[/?#]/, 1)[0] ?? '').replace(/^[^@]*@/, '')
    const host = authority.replace(/:\d+$/, '')
    const hasPort = host.length < authority.length
    if (hasPort || ADDRESS_HOST_PATTERN.test(host) || /^[^.]+(?:\.[^.]+)+\.?$/.test(host)) {
      const url = normalizeBrowserUrl(trimmed)
      // Not a usable address after all: search for it.
      if (url !== null) return url
    }
  }
  return `${SEARCH_URL}${encodeURIComponent(trimmed)}`
}
