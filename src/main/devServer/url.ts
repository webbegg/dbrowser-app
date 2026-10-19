/**
 * Pure helpers for reading the dev server URL out of its output. Only
 * loopback http and https URLs are accepted: the dev server must be local.
 */

// Matches CSI sequences (colors, cursor movement) emitted by dev tooling.
// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
const LOCAL_URL_PATTERN = /Local:\s+(https?:\/\/\S+)/
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '')
}

/** The URL of a Vite `Local:` line, or `null`. */
export function parseDevUrl(line: string): string | null {
  const match = LOCAL_URL_PATTERN.exec(stripAnsi(line))
  return match?.[1] ?? null
}

/** An http or https URL on a loopback host, without credentials. */
export function isLoopbackUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    parsed.username === '' &&
    parsed.password === '' &&
    LOOPBACK_HOSTS.has(parsed.hostname)
  )
}

/** Subframe navigation policy: only loopback pages on the exact origin the view was opened for. */
export function isAllowedFrameNavigation(url: string, allowedOrigin: string): boolean {
  if (!isLoopbackUrl(allowedOrigin) || !isLoopbackUrl(url)) return false
  return new URL(url).origin === new URL(allowedOrigin).origin
}
