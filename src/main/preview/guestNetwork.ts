/**
 * The network log of each project's browser. Calls come from the project's
 * preview partition (`session.webRequest`), never the CDP `Network` domain,
 * so capture works while DevTools are open and never competes with an
 * agent's debugger lease. Accepted limit: no bodies and no timing waterfall.
 *
 * This module is the only owner of the `webRequest` events of a preview
 * partition (Electron keeps one listener per event per session): any future
 * need to intercept a preview partition's requests must go through it. Its
 * listeners only observe: `onBeforeRequest` always lets the request through
 * unchanged, and the other events it uses take no callback. A redirect
 * completes the request's entry with its 3xx status (`onBeforeRedirect`);
 * the target, which Electron starts under the same request id, gets its own.
 *
 * Attribution is by partition: every request on a project's partition is
 * the project's, so service-worker requests (which may carry no
 * `webContentsId`) are kept, and dbrowser's own windows, on another session,
 * are never seen.
 *
 * Lifetime follows `GuestConsoles`: on a guest change
 * (`previewService.onGuestChange`) the listeners are removed, and put back
 * when the project has a live guest; the log is cleared when the guest is a
 * different one (or none). Navigations in the same guest keep the log.
 *
 * New and updated entries are pushed (`emit`) in one batch per project at
 * most every `pushIntervalMs`, so a chatty page cannot flood IPC; a batch
 * carries each entry's latest state once, and how many new entries the log
 * dropped before they could be sent. After a guest change the next batch
 * says the log started over (`reset`), like `GuestConsoles`, and carries
 * every entry kept since.
 */
import type { Session, WebContents } from 'electron'

import {
  CREDENTIAL_HEADER_NAMES,
  MASKED_HEADER_VALUE,
  MAX_PREVIEW_NETWORK_FIELD_LENGTH,
  MAX_PREVIEW_NETWORK_HEADERS,
  MAX_PREVIEW_NETWORK_HEADER_LENGTH,
  MAX_PREVIEW_NETWORK_URL_LENGTH,
  type PreviewNetworkBatch,
  type PreviewNetworkEntry,
  type PreviewNetworkHeader,
  type PreviewNetworkRead
} from '@shared/contracts/previewNetwork'

import {
  createNetworkBuffer,
  type NetworkBuffer,
  type NetworkReadOptions,
  type NetworkRequestUpdate
} from './networkBuffer'

/** The part of a session this module uses. */
export type NetworkSession = Pick<Session, 'webRequest'>

export interface GuestNetworkOptions {
  /** The project's live registered guest, or null (`previewService.guestFor`). */
  readonly guestFor: (projectId: string) => WebContents | null
  /** The session of the project's preview partition. */
  readonly sessionFor: (projectId: string) => NetworkSession
  /** Milliseconds since the epoch, for events without a timestamp; `Date.now` by default. */
  readonly now?: () => number
  readonly capacity?: number
  /** Receives the batches of new and updated entries; nothing is pushed without it. */
  readonly emit?: (batch: PreviewNetworkBatch) => void
  /** The shortest time between two batches of a project; `NETWORK_PUSH_INTERVAL_MS` by default. */
  readonly pushIntervalMs?: number
}

/** How often a project's new and updated entries are pushed, at most. */
export const NETWORK_PUSH_INTERVAL_MS = 100

export interface GuestNetwork {
  /** Follows the project's current guest; call on every guest change. */
  guestChanged(projectId: string): void
  read(projectId: string, options: NetworkReadOptions): PreviewNetworkRead
  /** The newest sequence number of the project's log (0 when empty or unknown). */
  newestSeq(projectId: string): number
  /** Removes every listener. */
  dispose(): void
}

interface ProjectNetwork {
  readonly buffer: NetworkBuffer
  contents: WebContents | null
  detach: () => void
  /** The entries changed since the last batch. */
  readonly unsent: Set<number>
  /** The newest sequence number the last batch accounted for. */
  pushed: number
  /** The next batch must say the log started over. */
  resetPending: boolean
  timer: ReturnType<typeof setTimeout> | null
}

type Details = Record<string, unknown>

const EMPTY_READ: PreviewNetworkRead = { entries: [], cursor: 0, more: false, dropped: 0 }

/** `value` cut to at most `max` characters, the last one an ellipsis when cut. */
function cut(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

/** A string detail, cut to `max` (`''` for anything else). */
function text(value: unknown, max = MAX_PREVIEW_NETWORK_FIELD_LENGTH): string {
  return typeof value === 'string' ? cut(value, max) : ''
}

/** A non-negative integer detail (request id, status code), or null. */
function count(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null
}

const CREDENTIAL_HEADERS: ReadonlySet<string> = new Set(CREDENTIAL_HEADER_NAMES)

/**
 * Electron's header record as name/value pairs (one per value), bounded,
 * credential values masked.
 */
function headersOf(value: unknown): PreviewNetworkHeader[] {
  if (typeof value !== 'object' || value === null) return []
  const headers: PreviewNetworkHeader[] = []
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    const masked = CREDENTIAL_HEADERS.has(name.toLowerCase())
    for (const item of Array.isArray(raw) ? raw : [raw]) {
      if (headers.length === MAX_PREVIEW_NETWORK_HEADERS) return headers
      headers.push({
        name: cut(name, MAX_PREVIEW_NETWORK_HEADER_LENGTH),
        value: masked ? MASKED_HEADER_VALUE : cut(String(item), MAX_PREVIEW_NETWORK_HEADER_LENGTH)
      })
    }
  }
  return headers
}

export function createGuestNetwork(options: GuestNetworkOptions): GuestNetwork {
  const now = options.now ?? Date.now
  const projects = new Map<string, ProjectNetwork>()
  const emit = options.emit
  const pushIntervalMs = options.pushIntervalMs ?? NETWORK_PUSH_INTERVAL_MS

  const flush = (projectId: string, project: ProjectNetwork): void => {
    project.timer = null
    const { buffer } = project
    const reset = project.resetPending
    // After a reset the buffer holds only entries since, so a read from 0
    // sends all of them; the drops count the new entries never sent.
    const since = reset ? 0 : project.pushed
    const entries = reset ? buffer.read({ since: 0 }).entries : buffer.pick(project.unsent)
    const { dropped } = buffer.read({ since, limit: 0 })
    project.pushed = buffer.newestSeq()
    project.resetPending = false
    project.unsent.clear()
    if (!emit || (!reset && entries.length === 0 && dropped === 0)) return
    emit({ projectId, reset, entries, dropped })
  }

  const schedule = (projectId: string, project: ProjectNetwork): void => {
    if (!emit || project.timer !== null) return
    project.timer = setTimeout(() => flush(projectId, project), pushIntervalMs)
  }

  const cancelPush = (project: ProjectNetwork): void => {
    if (project.timer !== null) clearTimeout(project.timer)
    project.timer = null
    project.unsent.clear()
  }

  /** Queues a changed entry for the project's next batch. */
  const changed = (
    projectId: string,
    project: ProjectNetwork,
    entry: PreviewNetworkEntry | null
  ): void => {
    if (!emit || entry === null) return
    project.unsent.add(entry.seq)
    schedule(projectId, project)
  }

  const timeOf = (details: Details): number =>
    typeof details.timestamp === 'number' && Number.isFinite(details.timestamp)
      ? details.timestamp
      : now()

  const attach = (projectId: string, project: ProjectNetwork, contents: WebContents): void => {
    const { webRequest } = options.sessionFor(projectId)
    const buffer = project.buffer
    /** Updates the entry of the request `details` names, if the log has it. */
    const update = (details: Details, fields: NetworkRequestUpdate): void => {
      const requestId = count(details.id)
      if (requestId === null) return
      changed(projectId, project, buffer.update(requestId, fields))
    }

    webRequest.onBeforeRequest((details, callback) => {
      try {
        const raw = details as unknown as Details
        const requestId = count(raw.id)
        if (requestId === null) return
        const entry = buffer.start({
          requestId,
          method: text(raw.method),
          url: text(raw.url, MAX_PREVIEW_NETWORK_URL_LENGTH),
          resourceType: text(raw.resourceType),
          startTime: timeOf(raw)
        })
        changed(projectId, project, entry)
      } finally {
        callback({})
      }
    })
    webRequest.onSendHeaders((details) => {
      const raw = details as unknown as Details
      update(raw, { requestHeaders: headersOf(raw.requestHeaders) })
    })
    webRequest.onResponseStarted((details) => {
      const raw = details as unknown as Details
      update(raw, {
        statusCode: count(raw.statusCode),
        statusLine: text(raw.statusLine),
        fromCache: raw.fromCache === true,
        responseHeaders: headersOf(raw.responseHeaders)
      })
    })
    // A redirect ends this entry with its 3xx response; Electron then starts
    // the same request id again, which records the target as its own entry.
    webRequest.onBeforeRedirect((details) => {
      const raw = details as unknown as Details
      update(raw, {
        pending: false,
        endTime: timeOf(raw),
        statusCode: count(raw.statusCode),
        statusLine: text(raw.statusLine),
        fromCache: raw.fromCache === true,
        ...(raw.responseHeaders === undefined
          ? {}
          : { responseHeaders: headersOf(raw.responseHeaders) })
      })
    })
    webRequest.onCompleted((details) => {
      const raw = details as unknown as Details
      update(raw, {
        pending: false,
        endTime: timeOf(raw),
        statusCode: count(raw.statusCode),
        statusLine: text(raw.statusLine),
        fromCache: raw.fromCache === true,
        ...(raw.responseHeaders === undefined
          ? {}
          : { responseHeaders: headersOf(raw.responseHeaders) })
      })
    })
    webRequest.onErrorOccurred((details) => {
      const raw = details as unknown as Details
      update(raw, {
        pending: false,
        endTime: timeOf(raw),
        fromCache: raw.fromCache === true,
        error: text(raw.error) || 'Request failed'
      })
    })

    project.contents = contents
    project.detach = () => {
      webRequest.onBeforeRequest(null)
      webRequest.onSendHeaders(null)
      webRequest.onResponseStarted(null)
      webRequest.onBeforeRedirect(null)
      webRequest.onCompleted(null)
      webRequest.onErrorOccurred(null)
      project.contents = null
      project.detach = () => undefined
    }
  }

  return {
    guestChanged: (projectId) => {
      const live = options.guestFor(projectId)
      const contents = live && !live.isDestroyed() ? live : null
      let project = projects.get(projectId)
      if (project?.contents === contents) return
      if (!project) {
        project = {
          buffer: createNetworkBuffer({ capacity: options.capacity }),
          contents: null,
          detach: () => undefined,
          unsent: new Set(),
          pushed: 0,
          resetPending: false,
          timer: null
        }
        projects.set(projectId, project)
      }
      project.detach()
      project.buffer.clear()
      cancelPush(project)
      project.resetPending = true
      schedule(projectId, project)
      if (contents) attach(projectId, project, contents)
    },

    read: (projectId, readOptions) =>
      projects.get(projectId)?.buffer.read(readOptions) ?? EMPTY_READ,

    newestSeq: (projectId) => projects.get(projectId)?.buffer.newestSeq() ?? 0,

    dispose: () => {
      for (const project of projects.values()) {
        project.detach()
        cancelPush(project)
      }
    }
  }
}
