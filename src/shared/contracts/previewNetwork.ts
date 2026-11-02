/**
 * The network calls of each project's embedded browser, between main and
 * the renderer. Main records them from the project's preview partition
 * (`session.webRequest`, never the debugger) in a bounded log per project
 * (`preview/guestNetwork.ts`). The renderer reads a snapshot with
 * `readPreviewNetwork` and then hears new and updated entries in batches on
 * `onPreviewNetwork`.
 *
 * Every entry has a sequence number that never restarts (not when the guest
 * is replaced), so a reader's cursor stays valid. An entry is created
 * pending when the request starts and completed in place when it finishes:
 * a completion arrives as the same `seq` with new fields, never as a new
 * entry. Credential header values are masked in main; the renderer never
 * receives them. Every payload goes through the decoders below, which
 * return `null` for malformed input and fresh objects with only the known
 * fields otherwise.
 */
import { decodePreviewProjectInput } from './preview'

/** How many entries a project's network log keeps (the renderer keeps no more). */
export const PREVIEW_NETWORK_CAPACITY = 500
/** Longest URL kept, in characters; longer ones are cut. */
export const MAX_PREVIEW_NETWORK_URL_LENGTH = 4_000
/** Longest method, resource type, status line or error text kept. */
export const MAX_PREVIEW_NETWORK_FIELD_LENGTH = 500
/** Longest header name or value kept. */
export const MAX_PREVIEW_NETWORK_HEADER_LENGTH = 1_000
/** Most headers kept per side (request, response); the rest are left out. */
export const MAX_PREVIEW_NETWORK_HEADERS = 64

/** What replaces the value of a credential header. */
export const MASKED_HEADER_VALUE = '••••••'

/** Headers whose values never leave main (compared case-insensitively). */
export const CREDENTIAL_HEADER_NAMES: ReadonlyArray<string> = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-amz-security-token'
]

export interface PreviewNetworkHeader {
  readonly name: string
  readonly value: string
}

export interface PreviewNetworkEntry {
  readonly seq: number
  /** Electron's request id, unique within the session. */
  readonly requestId: number
  readonly method: string
  readonly url: string
  /** Electron's resource type: `mainFrame`, `script`, `xhr` (fetch too), `image`, ... */
  readonly resourceType: string
  /** Milliseconds since the epoch. */
  readonly startTime: number
  /** When the response completed or the request failed; `null` while pending. */
  readonly endTime: number | null
  /** No response and no error yet. */
  readonly pending: boolean
  /** The HTTP status; `null` before headers arrived (and for a network error). */
  readonly statusCode: number | null
  readonly statusLine: string
  readonly fromCache: boolean
  /** The network error (`net::ERR_CONNECTION_REFUSED`, ...); `null` without one. */
  readonly error: string | null
  readonly requestHeaders: ReadonlyArray<PreviewNetworkHeader>
  readonly responseHeaders: ReadonlyArray<PreviewNetworkHeader>
}

/** A request failed: an HTTP status of 400 or above, or a network error. */
export function isFailedNetworkEntry(
  entry: Pick<PreviewNetworkEntry, 'statusCode' | 'error'>
): boolean {
  return entry.error !== null || (entry.statusCode !== null && entry.statusCode >= 400)
}

/** A bounded read of a project's network log (`readPreviewNetwork`). */
export interface PreviewNetworkRead {
  /** The project the read was made for. */
  readonly projectId: string
  /** Oldest first. */
  readonly entries: ReadonlyArray<PreviewNetworkEntry>
  /** Pass as `since` to read on. */
  readonly cursor: number
  /** Whether entries after `cursor` were left out. */
  readonly more: boolean
  /** Entries after `since` that the log dropped because it was full. */
  readonly dropped: number
}

/**
 * New and updated entries of one project, pushed to every window at most
 * once per short interval. An entry whose `seq` the renderer already holds
 * replaces it (a pending request completed).
 */
export interface PreviewNetworkBatch {
  readonly projectId: string
  /**
   * The log started over (a replaced or closed browser): drop every earlier
   * entry. The batch then carries every entry kept since.
   */
  readonly reset: boolean
  readonly entries: ReadonlyArray<PreviewNetworkEntry>
  /** New entries the log dropped because it was full before they could be sent. */
  readonly dropped: number
}

export interface PreviewNetworkReadInput {
  readonly projectId: string
  /** Only entries after this sequence number; 0 (every kept entry) by default. */
  readonly since: number
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

export function decodePreviewNetworkReadInput(value: unknown): PreviewNetworkReadInput | null {
  const project = decodePreviewProjectInput(value)
  if (!project || !isRecord(value)) return null
  const { since = 0 } = value
  if (!isCount(since)) return null
  return { projectId: project.projectId, since }
}

function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}

function decodeHeaders(value: unknown): PreviewNetworkHeader[] | null {
  if (!Array.isArray(value) || value.length > MAX_PREVIEW_NETWORK_HEADERS) return null
  const headers: PreviewNetworkHeader[] = []
  for (const header of value) {
    if (!isRecord(header)) return null
    const { name, value: headerValue } = header
    if (
      !isBoundedString(name, MAX_PREVIEW_NETWORK_HEADER_LENGTH) ||
      !isBoundedString(headerValue, MAX_PREVIEW_NETWORK_HEADER_LENGTH)
    ) {
      return null
    }
    headers.push({ name, value: headerValue })
  }
  return headers
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function decodePreviewNetworkEntry(value: unknown): PreviewNetworkEntry | null {
  if (!isRecord(value)) return null
  const { seq, requestId, method, url, resourceType, startTime, endTime } = value
  const { pending, statusCode, statusLine, fromCache, error } = value
  if (!isCount(seq) || seq === 0 || !isCount(requestId)) return null
  if (
    !isBoundedString(method, MAX_PREVIEW_NETWORK_FIELD_LENGTH) ||
    !isBoundedString(url, MAX_PREVIEW_NETWORK_URL_LENGTH) ||
    !isBoundedString(resourceType, MAX_PREVIEW_NETWORK_FIELD_LENGTH) ||
    !isBoundedString(statusLine, MAX_PREVIEW_NETWORK_FIELD_LENGTH)
  ) {
    return null
  }
  if (!isTime(startTime) || (endTime !== null && !isTime(endTime))) return null
  if (typeof pending !== 'boolean' || typeof fromCache !== 'boolean') return null
  if (statusCode !== null && !isCount(statusCode)) return null
  if (error !== null && !isBoundedString(error, MAX_PREVIEW_NETWORK_FIELD_LENGTH)) return null
  const requestHeaders = decodeHeaders(value.requestHeaders)
  const responseHeaders = decodeHeaders(value.responseHeaders)
  if (!requestHeaders || !responseHeaders) return null
  return {
    seq,
    requestId,
    method,
    url,
    resourceType,
    startTime,
    endTime,
    pending,
    statusCode,
    statusLine,
    fromCache,
    error,
    requestHeaders,
    responseHeaders
  }
}

function decodeEntries(value: unknown): PreviewNetworkEntry[] | null {
  if (!Array.isArray(value) || value.length > PREVIEW_NETWORK_CAPACITY) return null
  const entries: PreviewNetworkEntry[] = []
  for (const item of value) {
    const entry = decodePreviewNetworkEntry(item)
    if (!entry) return null
    entries.push(entry)
  }
  return entries
}

export function decodePreviewNetworkRead(value: unknown): PreviewNetworkRead | null {
  const project = decodePreviewProjectInput(value)
  if (!project || !isRecord(value)) return null
  const { cursor, more, dropped } = value
  if (!isCount(cursor) || typeof more !== 'boolean' || !isCount(dropped)) return null
  const entries = decodeEntries(value.entries)
  if (!entries) return null
  return { projectId: project.projectId, entries, cursor, more, dropped }
}

export function decodePreviewNetworkBatch(value: unknown): PreviewNetworkBatch | null {
  const project = decodePreviewProjectInput(value)
  if (!project || !isRecord(value)) return null
  const { reset, dropped } = value
  if (typeof reset !== 'boolean' || !isCount(dropped)) return null
  const entries = decodeEntries(value.entries)
  if (!entries) return null
  return { projectId: project.projectId, reset, entries, dropped }
}
