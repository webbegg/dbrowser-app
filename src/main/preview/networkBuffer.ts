/**
 * A bounded log of one project's network calls, kept by `GuestNetwork`.
 * Entries get increasing sequence numbers that never restart (not on
 * `clear`, not when the guest is replaced), so a reader's cursor stays
 * valid. A request is pushed pending when it starts; its response and its
 * completion or error update the same entry (same `seq`), found by Electron's
 * request id.
 *
 * The buffer keeps the newest `capacity` entries; older ones are dropped
 * (whatever their state), and a read reports how many entries after its
 * cursor were dropped that way. `clear` forgets everything, drops included.
 */
import {
  PREVIEW_NETWORK_CAPACITY,
  isFailedNetworkEntry,
  type PreviewNetworkEntry,
  type PreviewNetworkRead
} from '@shared/contracts/previewNetwork'

/** A read of one project's log; the IPC handler adds the project id. */
export type NetworkRead = Omit<PreviewNetworkRead, 'projectId'>

export interface NetworkRequestStart {
  readonly requestId: number
  readonly method: string
  readonly url: string
  readonly resourceType: string
  readonly startTime: number
}

/** The fields a later event of a request changes. */
export type NetworkRequestUpdate = Partial<
  Pick<
    PreviewNetworkEntry,
    | 'endTime'
    | 'pending'
    | 'statusCode'
    | 'statusLine'
    | 'fromCache'
    | 'error'
    | 'requestHeaders'
    | 'responseHeaders'
  >
>

export interface NetworkReadOptions {
  /** Only entries after this sequence number; 0 (all kept entries) by default. */
  readonly since?: number
  /** At most this many entries, oldest first; all by default. */
  readonly limit?: number
  /** Only failed requests (`isFailedNetworkEntry`). */
  readonly failedOnly?: boolean
  /** Only requests of this Electron resource type (`script`, `xhr`, ...). */
  readonly resourceType?: string
}

export interface NetworkBuffer {
  /** Records a new pending request; resolves with its entry. */
  start(request: NetworkRequestStart): PreviewNetworkEntry
  /** Changes the request's entry in place; null when the log no longer has it. */
  update(requestId: number, update: NetworkRequestUpdate): PreviewNetworkEntry | null
  read(options: NetworkReadOptions): NetworkRead
  /** The kept entries among `seqs`, oldest first. */
  pick(seqs: ReadonlySet<number>): PreviewNetworkEntry[]
  /** How many entries after `since` were dropped for capacity (a read's `dropped`). */
  droppedAfter(since: number): number
  /** Forgets every entry; numbering continues. */
  clear(): void
  /** The newest sequence number handed out (0 before the first entry). */
  newestSeq(): number
}

export interface NetworkBufferOptions {
  readonly capacity?: number
}

export function createNetworkBuffer(options: NetworkBufferOptions = {}): NetworkBuffer {
  const capacity = Math.max(1, options.capacity ?? PREVIEW_NETWORK_CAPACITY)
  /** The kept entries by seq; a Map keeps insertion order, which is seq order. */
  const entries = new Map<number, PreviewNetworkEntry>()
  /** Request id to the seq of its entry, for the entries still kept. */
  const byRequest = new Map<number, number>()
  let lastSeq = 0
  /**
   * The dropped sequence numbers, `[from, to]`, or null. Only the oldest
   * entries are dropped and only `clear()` forgets entries, so they are one
   * contiguous run.
   */
  let droppedRun: [number, number] | null = null

  const droppedAfter = (since: number): number =>
    droppedRun === null ? 0 : Math.max(0, droppedRun[1] - Math.max(droppedRun[0] - 1, since))

  return {
    start: (request) => {
      lastSeq += 1
      const entry: PreviewNetworkEntry = {
        seq: lastSeq,
        requestId: request.requestId,
        method: request.method,
        url: request.url,
        resourceType: request.resourceType,
        startTime: request.startTime,
        endTime: null,
        pending: true,
        statusCode: null,
        statusLine: '',
        fromCache: false,
        error: null,
        requestHeaders: [],
        responseHeaders: []
      }
      entries.set(entry.seq, entry)
      byRequest.set(request.requestId, entry.seq)
      while (entries.size > capacity) {
        const oldest = entries.values().next().value
        if (oldest === undefined) break
        entries.delete(oldest.seq)
        if (byRequest.get(oldest.requestId) === oldest.seq) byRequest.delete(oldest.requestId)
        droppedRun = droppedRun === null ? [oldest.seq, oldest.seq] : [droppedRun[0], oldest.seq]
      }
      return entry
    },

    update: (requestId, update) => {
      const seq = byRequest.get(requestId)
      const current = seq === undefined ? undefined : entries.get(seq)
      if (current === undefined) return null
      const next = { ...current, ...update }
      entries.set(current.seq, next)
      return next
    },

    read: ({ since = 0, limit, failedOnly = false, resourceType }) => {
      const matching = [...entries.values()].filter(
        (entry) =>
          entry.seq > since &&
          (!failedOnly || isFailedNetworkEntry(entry)) &&
          (resourceType === undefined || entry.resourceType === resourceType)
      )
      const max = limit === undefined ? matching.length : Math.max(0, limit)
      const returned = matching.slice(0, max)
      const more = matching.length > returned.length
      // Without `more`, every entry up to the newest was returned or skipped.
      const cursor = more ? (returned.at(-1)?.seq ?? since) : Math.max(since, lastSeq)
      return { entries: returned, cursor, more, dropped: droppedAfter(since) }
    },

    pick: (seqs) =>
      [...seqs].flatMap((seq) => entries.get(seq) ?? []).sort((a, b) => a.seq - b.seq),

    droppedAfter,

    clear: () => {
      entries.clear()
      byRequest.clear()
      droppedRun = null
    },

    newestSeq: () => lastSeq
  }
}
