/**
 * A bounded log of one project's console messages, read by the
 * `preview_console` MCP tool. Entries get increasing sequence numbers that
 * never restart (not on `clear`, not when the guest is replaced), so a
 * reader's cursor (`since`, the last sequence number it saw) stays valid.
 *
 * The buffer keeps the newest `capacity` entries; older ones are dropped,
 * and a read reports how many entries after its cursor were dropped that
 * way (cleared entries are not counted). Text and source are cut to a
 * bounded length so one huge message cannot hold much memory.
 */

export type ConsoleLevel = 'debug' | 'info' | 'warning' | 'error'

/** Lowest to highest severity. */
export const CONSOLE_LEVELS: ReadonlyArray<ConsoleLevel> = ['debug', 'info', 'warning', 'error']

/** How many entries a project's buffer keeps. */
export const DEFAULT_CONSOLE_CAPACITY = 500
/** The longest message text kept, in characters. */
export const DEFAULT_CONSOLE_TEXT_LENGTH = 4_000
const MAX_SOURCE_LENGTH = 2_000

export interface ConsoleMessageInput {
  readonly level: ConsoleLevel
  readonly text: string
  /** The script or document URL that logged it. */
  readonly source: string
  readonly line: number
  /** Milliseconds since the epoch. */
  readonly timestamp: number
}

export interface ConsoleEntry extends ConsoleMessageInput {
  readonly seq: number
}

export interface ConsoleReadOptions {
  /** Only entries after this sequence number; 0 (all kept entries) by default. */
  readonly since?: number
  /** Only entries at or above this level. */
  readonly level?: ConsoleLevel
  /** At most this many entries, oldest first; all by default. */
  readonly limit?: number
}

export interface ConsoleRead {
  readonly entries: ConsoleEntry[]
  /** Pass as `since` to read on: the last entry returned or skipped by the filter. */
  readonly cursor: number
  /** Whether matching entries after `cursor` were left out by `limit`. */
  readonly more: boolean
  /** Entries after `since` that the buffer dropped because it was full. */
  readonly dropped: number
}

export interface ConsoleBuffer {
  push(message: ConsoleMessageInput): void
  read(options: ConsoleReadOptions): ConsoleRead
  /** Forgets every entry; numbering continues. */
  clear(): void
}

export interface ConsoleBufferOptions {
  readonly capacity?: number
  readonly maxTextLength?: number
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}… [${text.length - max} more characters]`
}

export function createConsoleBuffer(options: ConsoleBufferOptions = {}): ConsoleBuffer {
  const capacity = Math.max(1, options.capacity ?? DEFAULT_CONSOLE_CAPACITY)
  const maxTextLength = options.maxTextLength ?? DEFAULT_CONSOLE_TEXT_LENGTH
  let entries: ConsoleEntry[] = []
  let lastSeq = 0
  /** Every entry up to here was cleared, not dropped. */
  let clearedThrough = 0

  return {
    push: (message) => {
      lastSeq += 1
      entries.push({
        seq: lastSeq,
        level: message.level,
        text: cut(message.text, maxTextLength),
        source: message.source.slice(0, MAX_SOURCE_LENGTH),
        line: message.line,
        timestamp: message.timestamp
      })
      if (entries.length > capacity) entries = entries.slice(entries.length - capacity)
    },

    read: ({ since = 0, level, limit }) => {
      const minimum = level === undefined ? 0 : CONSOLE_LEVELS.indexOf(level)
      const after = entries.filter((entry) => entry.seq > since)
      const matching = after.filter((entry) => CONSOLE_LEVELS.indexOf(entry.level) >= minimum)
      const max = limit === undefined ? matching.length : Math.max(0, limit)
      const returned = matching.slice(0, max)
      const more = matching.length > returned.length
      // Without `more`, every entry up to the newest was returned, skipped or cleared.
      const cursor = more ? (returned.at(-1)?.seq ?? since) : Math.max(since, lastSeq)
      const oldest = entries[0]?.seq
      const dropped =
        oldest === undefined ? 0 : Math.max(0, oldest - 1 - Math.max(since, clearedThrough))
      return { entries: returned, cursor, more, dropped }
    },

    clear: () => {
      entries = []
      clearedThrough = lastSeq
    }
  }
}
