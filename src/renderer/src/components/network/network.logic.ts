/**
 * How the Network tab names and groups a request. Electron reports raw
 * resource types (`mainFrame`, `xhr`, ...); the tab groups them the way
 * DevTools does, into the few kinds a user filters by.
 */
import type { PreviewNetworkEntry } from '@shared/contracts/previewNetwork'

/** The resource-type groups the tab filters by, in filter order. */
export const NETWORK_TYPE_GROUPS = [
  'document',
  'script',
  'stylesheet',
  'image',
  'fetch',
  'other'
] as const
export type NetworkTypeGroup = (typeof NETWORK_TYPE_GROUPS)[number]

/** Each group's short label, as the row and the filter show it. */
export const NETWORK_TYPE_LABELS: Record<NetworkTypeGroup, string> = {
  document: 'Doc',
  script: 'JS',
  stylesheet: 'CSS',
  image: 'Img',
  fetch: 'Fetch/XHR',
  other: 'Other'
}

const GROUP_OF_TYPE: Readonly<Record<string, NetworkTypeGroup>> = {
  mainFrame: 'document',
  subFrame: 'document',
  script: 'script',
  stylesheet: 'stylesheet',
  image: 'image',
  xhr: 'fetch',
  fetch: 'fetch'
}

/** The group of an Electron resource type; anything unlisted is `other`. */
export function networkTypeGroup(resourceType: string): NetworkTypeGroup {
  return Object.hasOwn(GROUP_OF_TYPE, resourceType)
    ? (GROUP_OF_TYPE[resourceType] as NetworkTypeGroup)
    : 'other'
}

export function networkTypeLabel(resourceType: string): string {
  return NETWORK_TYPE_LABELS[networkTypeGroup(resourceType)]
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/**
 * The URL column's text: the path, query and hash for a request on the previewed
 * page's own origin, the full URL for any other origin or when the page URL is
 * empty or not a URL.
 */
export function networkUrlLabel(url: string, pageUrl: string): string {
  const page = parseUrl(pageUrl)
  const target = parseUrl(url)
  if (page === null || target === null || page.origin === 'null') return url
  if (target.origin !== page.origin) return url
  return `${target.pathname}${target.search}${target.hash}`
}

/**
 * The seq of the newest main-frame request, where the current page load began;
 * 0 when there is none. Sub-frame requests are not navigations of the page.
 */
export function lastNavigationSeq(entries: readonly PreviewNetworkEntry[]): number {
  let seq = 0
  for (const entry of entries) {
    if (entry.resourceType === 'mainFrame' && entry.seq > seq) seq = entry.seq
  }
  return seq
}

/** The status column: the HTTP status, the network error, or "Pending". */
export function networkStatus(entry: PreviewNetworkEntry): string {
  if (entry.error !== null) return entry.error
  if (entry.statusCode !== null) return String(entry.statusCode)
  return entry.pending ? 'Pending' : ''
}

/** How long the request took, e.g. `250 ms` or `1.2 s`; empty while pending. */
export function networkDuration(entry: PreviewNetworkEntry): string {
  if (entry.endTime === null) return ''
  const ms = Math.max(0, Math.round(entry.endTime - entry.startTime))
  return ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`
}
