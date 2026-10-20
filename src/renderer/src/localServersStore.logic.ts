// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Pure helpers for the local servers the browser offers: which ones a
 * project shows, how the URL bar filters and walks them, and how a server is
 * labelled.
 *
 * Upstream: `PreviewLocalServerCard` of t3code
 * (`apps/web/src/components/preview/PreviewLocalServerCard.tsx`) for the
 * label; t3code has no URL bar suggestions.
 */
import type { DiscoveredLocalServer } from '@shared/contracts/localServers'

function portOf(rawUrl: string): number | null {
  try {
    const url = new URL(rawUrl)
    if (url.port !== '') return Number(url.port)
    return url.protocol === 'http:' ? 80 : url.protocol === 'https:' ? 443 : null
  } catch {
    return null
  }
}

/**
 * The servers other than the project's own running dev server, which the
 * browser already offers (and loads) on its own. Dev server URLs are
 * loopback, so the port identifies it.
 */
export function otherLocalServers(
  servers: readonly DiscoveredLocalServer[],
  devServerUrl: string | null
): readonly DiscoveredLocalServer[] {
  if (devServerUrl === null) return servers
  const port = portOf(devServerUrl)
  if (port === null) return servers
  return servers.filter((server) => server.port !== port)
}

/**
 * What the URL bar filters suggestions by: nothing while it still shows the
 * page's URL (just focused), else the typed text, trimmed and lowercased.
 */
export function suggestionQuery(draft: string, pageUrl: string): string {
  if (draft === pageUrl) return ''
  return draft.trim().toLowerCase()
}

/** The servers whose `host:port`, URL or process name contains the query. */
export function filterLocalServerSuggestions(
  servers: readonly DiscoveredLocalServer[],
  query: string
): readonly DiscoveredLocalServer[] {
  if (query === '') return servers
  return servers.filter((server) =>
    [`${server.host}:${server.port}`, server.url, server.processName ?? ''].some((text) =>
      text.toLowerCase().includes(query)
    )
  )
}

/**
 * The highlighted suggestion after an arrow key: `-1` is the typed text, and
 * moving past either end goes back to it.
 */
export function moveSuggestionIndex(index: number, delta: 1 | -1, count: number): number {
  if (count === 0) return -1
  // Positions -1..count-1, cycled.
  const position = (((index + 1 + delta) % (count + 1)) + (count + 1)) % (count + 1)
  return position - 1
}

/** The id of the URL bar suggestion at `index` of the listbox `listboxId`. */
export function suggestionOptionId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`
}

/** A server's card: its process name (or "Listening") over its `host:port`. */
export function describeLocalServer(server: DiscoveredLocalServer): {
  title: string
  description: string
} {
  return {
    title: server.processName ?? 'Listening',
    description: `${server.host}:${server.port}`
  }
}
