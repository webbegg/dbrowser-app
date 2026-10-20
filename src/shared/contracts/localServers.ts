// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Local server discovery: loopback HTTP servers listening on the machine
 * (a dev server the user started in their own terminal or agent), offered
 * by the embedded browser's empty state and URL bar.
 *
 * Main scans only while a window retains discovery (`retainLocalServers`),
 * and pushes the list whenever it changes. Every pushed value goes through
 * the decoders below, which return `null` for malformed input and fresh
 * objects with only the known fields otherwise.
 *
 * Upstream: `DiscoveredLocalServer` of t3code
 * (`packages/contracts/src/preview.ts`), without its terminal owner.
 */

/** Most servers one snapshot carries. */
export const MAX_LOCAL_SERVERS = 64
/** Longest server URL (t3code's preview URL limit). */
export const MAX_LOCAL_SERVER_URL_LENGTH = 2048
/** Longest process name. */
export const MAX_LOCAL_SERVER_PROCESS_NAME_LENGTH = 256
const MAX_HOST_LENGTH = 255

/** A loopback server that answered an HTTP(S) probe with a page. */
export interface DiscoveredLocalServer {
  /** How the URL names the machine, `localhost`. */
  readonly host: string
  readonly port: number
  /** The page to open: `http://localhost:<port>`, or `https://` when only TLS answered. */
  readonly url: string
  /** The listening process's command name, when the OS tells. */
  readonly processName: string | null
  readonly pid: number | null
}

export interface LocalServersSnapshot {
  /** Sorted by port. */
  readonly servers: readonly DiscoveredLocalServer[]
  /** ISO time of the scan that found them. */
  readonly scannedAt: string
}

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  '0.0.0.0'
])

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPort(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) < 65536
}

/**
 * The port an http(s) URL connects to: its explicit port, else 80 for http
 * and 443 for https; `null` for a malformed or non-http(s) URL.
 */
export function httpUrlPort(raw: string | URL): number | null {
  let url: URL
  try {
    url = typeof raw === 'string' ? new URL(raw) : raw
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.port !== '') return Number(url.port)
  return url.protocol === 'http:' ? 80 : 443
}

/** An http(s) URL on a loopback host whose port is `port`. */
function isLoopbackUrlOnPort(value: unknown, port: number): value is string {
  if (typeof value !== 'string' || value.length > MAX_LOCAL_SERVER_URL_LENGTH) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (!LOOPBACK_HOSTNAMES.has(url.hostname)) return false
  // `null` (not http(s)) never equals a port.
  return httpUrlPort(url) === port
}

export function decodeDiscoveredLocalServer(value: unknown): DiscoveredLocalServer | null {
  if (!isRecord(value)) return null
  const { host, port, url, processName, pid } = value
  if (typeof host !== 'string' || host.length === 0 || host.length > MAX_HOST_LENGTH) return null
  if (!isPort(port) || !isLoopbackUrlOnPort(url, port)) return null
  if (
    processName !== null &&
    (typeof processName !== 'string' ||
      processName.length === 0 ||
      processName.length > MAX_LOCAL_SERVER_PROCESS_NAME_LENGTH)
  ) {
    return null
  }
  if (pid !== null && (!Number.isSafeInteger(pid) || (pid as number) <= 0)) return null
  return { host, port, url, processName, pid: pid as number | null }
}

/** Drops malformed servers and keeps at most `MAX_LOCAL_SERVERS`. */
export function decodeLocalServersSnapshot(value: unknown): LocalServersSnapshot | null {
  if (!isRecord(value)) return null
  const { servers, scannedAt } = value
  if (!Array.isArray(servers) || typeof scannedAt !== 'string') return null
  const decoded: DiscoveredLocalServer[] = []
  for (const raw of servers) {
    if (decoded.length >= MAX_LOCAL_SERVERS) break
    const server = decodeDiscoveredLocalServer(raw)
    if (server !== null) decoded.push(server)
  }
  return { servers: decoded, scannedAt }
}
