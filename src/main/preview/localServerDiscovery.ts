// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Polls the port scanner while somebody wants local servers, and pushes the
 * list to them whenever it changes.
 *
 * Subscribers are windows (their webContents ids), each holding a retain
 * count. The first retain scans at once; polling then runs every
 * `LOCAL_SERVER_POLL_INTERVAL_MS` (the next scan starts once the previous one
 * finished) and stops when the last retain is released or its window goes
 * away (`drop`). A list from an earlier retained period is never served: it
 * may be minutes old. That includes a scan still in flight when the last
 * retain went away: a new period discards its result and scans afresh.
 *
 * Upstream: the retain-counted polling of t3code's `PortScanner`
 * (`apps/server/src/preview/PortScanner.ts`), with per-window subscribers.
 */
import type { DiscoveredLocalServer, LocalServersSnapshot } from '@shared/contracts/localServers'

export const LOCAL_SERVER_POLL_INTERVAL_MS = 3_000

export interface LocalServerDiscoveryDependencies {
  readonly scan: () => Promise<DiscoveredLocalServer[]>
  readonly now?: () => Date
  readonly pollIntervalMs?: number
  readonly onError?: (cause: unknown) => void
}

export interface LocalServerDiscovery {
  /**
   * Adds one retain for the subscriber; `deliver` receives the current list
   * (when there is one) and every later change.
   */
  readonly retain: (subscriberId: number, deliver: (snapshot: LocalServersSnapshot) => void) => void
  /** Removes one retain; a release without a retain is ignored. */
  readonly release: (subscriberId: number) => void
  /** Removes every retain of a subscriber that went away. */
  readonly drop: (subscriberId: number) => void
  /** Stops polling for good (app quit). */
  readonly dispose: () => void
}

interface Subscriber {
  count: number
  deliver: (snapshot: LocalServersSnapshot) => void
  /** The last snapshot handed to it. */
  delivered: LocalServersSnapshot | null
}

function serversEqual(
  left: readonly DiscoveredLocalServer[],
  right: readonly DiscoveredLocalServer[]
): boolean {
  if (left.length !== right.length) return false
  return left.every((a, index) => {
    const b = right[index]
    return (
      b !== undefined &&
      a.host === b.host &&
      a.port === b.port &&
      a.url === b.url &&
      a.processName === b.processName &&
      a.pid === b.pid
    )
  })
}

export function createLocalServerDiscovery(
  deps: LocalServerDiscoveryDependencies
): LocalServerDiscovery {
  const now = deps.now ?? (() => new Date())
  const pollIntervalMs = deps.pollIntervalMs ?? LOCAL_SERVER_POLL_INTERVAL_MS
  const onError =
    deps.onError ?? ((cause: unknown) => console.warn('Local server scan failed.', cause))
  const subscribers = new Map<number, Subscriber>()
  let snapshot: LocalServersSnapshot | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let scanning = false
  let disposed = false
  /** Counts retained periods, so a scan knows whether the one that started it is over. */
  let period = 0

  const active = (): boolean => !disposed && subscribers.size > 0

  const deliverTo = (subscriber: Subscriber): void => {
    if (snapshot === null || subscriber.delivered === snapshot) return
    subscriber.delivered = snapshot
    try {
      subscriber.deliver(snapshot)
    } catch (cause) {
      onError(cause)
    }
  }

  const stop = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const schedule = (): void => {
    if (timer !== null || !active()) return
    timer = setTimeout(() => {
      timer = null
      void tick()
    }, pollIntervalMs)
  }

  const tick = async (): Promise<void> => {
    // A scan in flight schedules the next one when it finishes.
    if (scanning || !active()) return
    scanning = true
    const scanPeriod = period
    let servers: DiscoveredLocalServer[] | null = null
    try {
      servers = await deps.scan()
    } catch (cause) {
      onError(cause)
    } finally {
      scanning = false
    }
    if (!active()) return
    if (scanPeriod !== period) {
      // Started before the last release: the period retained since scans afresh.
      void tick()
      return
    }
    if (servers !== null && (snapshot === null || !serversEqual(snapshot.servers, servers))) {
      snapshot = { servers, scannedAt: now().toISOString() }
    }
    for (const subscriber of subscribers.values()) deliverTo(subscriber)
    schedule()
  }

  const forget = (subscriberId: number): void => {
    subscribers.delete(subscriberId)
    if (subscribers.size === 0) stop()
  }

  return {
    retain: (subscriberId, deliver) => {
      if (disposed) return
      const wasIdle = subscribers.size === 0
      const subscriber = subscribers.get(subscriberId) ?? { count: 0, deliver, delivered: null }
      subscriber.count += 1
      subscriber.deliver = deliver
      subscribers.set(subscriberId, subscriber)
      if (wasIdle) {
        period += 1
        snapshot = null
        void tick()
        return
      }
      deliverTo(subscriber)
    },
    release: (subscriberId) => {
      const subscriber = subscribers.get(subscriberId)
      if (!subscriber) return
      subscriber.count -= 1
      if (subscriber.count <= 0) forget(subscriberId)
    },
    drop: forget,
    dispose: () => {
      disposed = true
      subscribers.clear()
      stop()
    }
  }
}
