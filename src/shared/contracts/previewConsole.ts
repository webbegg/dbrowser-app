/**
 * The console log of a project's embedded browser, for the right panel's
 * Console tab. Main keeps it (`guestConsoles.ts`, the same log
 * `preview_console` reads); the renderer reads it once (`previewConsoleRead`,
 * from a cursor) and then follows the batches main pushes to every window
 * (`previewConsoleEntries`, at most one per project per short interval).
 * Only warnings and errors cross: the tab shows nothing below.
 *
 * Every payload goes through the decoders below on arrival, which return
 * `null` for malformed input and fresh objects with only the known fields.
 */

/** Lowest to highest severity (the levels main records). */
export const PREVIEW_CONSOLE_LEVELS = ['debug', 'info', 'warning', 'error'] as const
export type PreviewConsoleLevel = (typeof PREVIEW_CONSOLE_LEVELS)[number]

/** How many entries a project's log keeps, in main and in the renderer. */
export const PREVIEW_CONSOLE_CAPACITY = 500
/** At most this many entries in one read or batch. */
export const MAX_PREVIEW_CONSOLE_ENTRIES = PREVIEW_CONSOLE_CAPACITY
/** Longest accepted message text (main cuts longer ones and says by how much). */
export const MAX_PREVIEW_CONSOLE_TEXT_LENGTH = 8_192
/** Longest accepted source URL. */
export const MAX_PREVIEW_CONSOLE_SOURCE_LENGTH = 2_000
const MAX_PROJECT_ID_LENGTH = 200

export interface PreviewConsoleEntry {
  /** Increasing per project; never restarts, not even for a new guest. */
  readonly seq: number
  readonly level: PreviewConsoleLevel
  readonly text: string
  /** The script or document URL that logged it; `''` when unknown. */
  readonly source: string
  readonly line: number
  /** Milliseconds since the epoch. */
  readonly timestamp: number
}

export interface PreviewConsoleReadInput {
  readonly projectId: string
  /** Only entries after this sequence number; 0 for every kept entry. */
  readonly since: number
}

export interface PreviewConsoleRead {
  readonly projectId: string
  /** Warnings and errors after `since`, oldest first. */
  readonly entries: PreviewConsoleEntry[]
  /** The newest sequence number the read accounts for. */
  readonly cursor: number
  /** Entries after `since` the log dropped because it was full. */
  readonly dropped: number
}

/** New warnings and errors of one project, pushed by main. */
export interface PreviewConsoleBatch {
  readonly projectId: string
  /** The log started over (a replaced or closed browser): drop every earlier entry. */
  readonly reset: boolean
  readonly entries: PreviewConsoleEntry[]
  readonly cursor: number
  /** Entries dropped for capacity since the previous batch. */
  readonly dropped: number
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROJECT_ID_LENGTH
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function isLevel(value: unknown): value is PreviewConsoleLevel {
  return (
    typeof value === 'string' && (PREVIEW_CONSOLE_LEVELS as ReadonlyArray<string>).includes(value)
  )
}

export function decodePreviewConsoleEntry(value: unknown): PreviewConsoleEntry | null {
  if (!isRecord(value)) return null
  const { seq, level, text, source, line, timestamp } = value
  if (!isCount(seq) || seq === 0 || !isLevel(level) || !isCount(line)) return null
  if (typeof text !== 'string' || text.length > MAX_PREVIEW_CONSOLE_TEXT_LENGTH) return null
  if (typeof source !== 'string' || source.length > MAX_PREVIEW_CONSOLE_SOURCE_LENGTH) return null
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return null
  return { seq, level, text, source, line, timestamp }
}

function decodeEntries(value: unknown): PreviewConsoleEntry[] | null {
  if (!Array.isArray(value) || value.length > MAX_PREVIEW_CONSOLE_ENTRIES) return null
  const entries: PreviewConsoleEntry[] = []
  for (const item of value) {
    const entry = decodePreviewConsoleEntry(item)
    if (!entry) return null
    entries.push(entry)
  }
  return entries
}

export function decodePreviewConsoleReadInput(value: unknown): PreviewConsoleReadInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId) || !isCount(value.since)) return null
  return { projectId: value.projectId, since: value.since }
}

export function decodePreviewConsoleRead(value: unknown): PreviewConsoleRead | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { cursor, dropped } = value
  if (!isCount(cursor) || !isCount(dropped)) return null
  const entries = decodeEntries(value.entries)
  if (!entries) return null
  return { projectId: value.projectId, entries, cursor, dropped }
}

export function decodePreviewConsoleBatch(value: unknown): PreviewConsoleBatch | null {
  if (!isRecord(value) || typeof value.reset !== 'boolean') return null
  const read = decodePreviewConsoleRead(value)
  return read ? { ...read, reset: value.reset } : null
}
