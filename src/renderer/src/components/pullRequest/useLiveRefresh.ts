// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Keeping what a reader is looking at true: a view reads again when the
 * reader comes back to the window and on an interval while it is showing.
 * Every moment is bounded by the same minimum interval, the first arrival
 * spends nothing (the view's own first read is already on its way), and the
 * interval stops while the window is hidden or nobody has touched it for a
 * while — a page left open overnight must not spend the host's rate limit.
 */
import { useEffect, useId, useRef } from 'react'

/** Long enough that alt-tabbing through windows does not become a request per tab stop. */
export const LIVE_REFRESH_MIN_INTERVAL_MS = 10_000

/** The upstream default; callers may pass a shorter `intervalMs`. */
export const LIVE_REFRESH_INTERVAL_MS = 5 * 60_000

/** How long a showing window goes untouched before it stops reading. */
export const LIVE_REFRESH_IDLE_AFTER_MS = 6 * 60_000

/** Only while the window is showing, and not again straight away. */
export function shouldLiveRefresh(input: {
  readonly visible: boolean
  readonly now: number
  readonly lastRefreshedAt: number
}): boolean {
  return input.visible && input.now - input.lastRefreshedAt >= LIVE_REFRESH_MIN_INTERVAL_MS
}

/** A view nobody has read this session is left alone: mounting it starts its own read. */
export function shouldRefreshOnArrival(input: {
  readonly visible: boolean
  readonly now: number
  readonly lastRefreshedAt: number | undefined
}): boolean {
  return (
    input.lastRefreshedAt !== undefined &&
    shouldLiveRefresh({ ...input, lastRefreshedAt: input.lastRefreshedAt })
  )
}

/** The same rule as any other read, plus the reader having been here recently. */
export function shouldRefreshOnInterval(input: {
  readonly visible: boolean
  readonly now: number
  readonly lastRefreshedAt: number
  readonly lastInteractedAt: number
}): boolean {
  return input.now - input.lastInteractedAt < LIVE_REFRESH_IDLE_AFTER_MS && shouldLiveRefresh(input)
}

/** When each view last read, kept outside React because a remount must not reset it. */
const lastRefreshedAtByView = new Map<string, number>()

/** When the reader last did anything; shared because a person is present in the window. */
let lastInteractedAt = 0
const interactionWatchers = new Set<() => void>()
const INTERACTION_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const
const noteInteraction = (): void => {
  const now = Date.now()
  const wasIdle = now - lastInteractedAt >= LIVE_REFRESH_IDLE_AFTER_MS
  lastInteractedAt = now
  if (wasIdle) for (const resume of interactionWatchers) resume()
}

function watchInteraction(resume: () => void): () => void {
  if (interactionWatchers.size === 0) {
    lastInteractedAt = Date.now()
    for (const event of INTERACTION_EVENTS) {
      document.addEventListener(event, noteInteraction, { passive: true })
    }
  }
  interactionWatchers.add(resume)
  return () => {
    interactionWatchers.delete(resume)
    if (interactionWatchers.size > 0) return
    for (const event of INTERACTION_EVENTS) {
      document.removeEventListener(event, noteInteraction)
    }
  }
}

export function useLiveRefresh(
  refresh: (() => void) | null,
  options: {
    readonly enabled?: boolean
    readonly key?: string
    readonly intervalMs?: number
  } = {}
): void {
  const { enabled = true, key, intervalMs = LIVE_REFRESH_INTERVAL_MS } = options
  // Held in a ref so a fresh closure every render does not re-arm the listeners.
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  })
  const fallbackViewId = useId()
  const viewId = key ?? fallbackViewId

  useEffect(() => {
    if (!enabled) return
    const read = (now: number): void => {
      if (latest.current === null) return
      lastRefreshedAtByView.set(viewId, now)
      latest.current()
    }
    const visible = (): boolean => document.visibilityState === 'visible'
    const onArrival = (): void => {
      const now = Date.now()
      if (now - lastInteractedAt >= LIVE_REFRESH_IDLE_AFTER_MS) return
      const lastRefreshedAt = lastRefreshedAtByView.get(viewId)
      if (lastRefreshedAt === undefined) {
        lastRefreshedAtByView.set(viewId, now)
        return
      }
      if (shouldRefreshOnArrival({ visible: visible(), now, lastRefreshedAt })) read(now)
    }
    const onInterval = (): void => {
      const now = Date.now()
      const lastRefreshedAt = lastRefreshedAtByView.get(viewId) ?? now
      if (shouldRefreshOnInterval({ visible: visible(), now, lastRefreshedAt, lastInteractedAt })) {
        read(now)
      }
    }

    let timer: ReturnType<typeof setInterval> | undefined
    // The timer exists only while the window is showing.
    const syncTimer = (): void => {
      clearInterval(timer)
      timer = visible() ? setInterval(onInterval, intervalMs) : undefined
    }
    const onVisibilityChange = (): void => {
      onArrival()
      syncTimer()
    }

    const stopWatchingInteraction = watchInteraction(() => {
      onArrival()
      syncTimer()
    })
    onArrival()
    syncTimer()
    window.addEventListener('focus', onArrival)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onArrival)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stopWatchingInteraction()
    }
  }, [enabled, viewId, intervalMs])
}
