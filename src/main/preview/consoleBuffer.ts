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
 *
 * Clearing is explicit and bounded: `clear({ through, level })` forgets only
 * the entries numbered up to `through` at or above `level`, so entries
 * logged after a reader's last read and entries its level filter skipped
 * stay. A clear of every level also forgets the drops up to `through` (the
 * reader handled that range). `clear()` without a bound forgets everything,
 * drops included (a replaced guest).
 */
import { PREVIEW_CONSOLE_CAPACITY } from '@shared/contracts/previewConsole'

/** Lowest to highest severity. */
export const CONSOLE_LEVELS = ['debug', 'info', 'warning', 'error'] as const

export type ConsoleLevel = (typeof CONSOLE_LEVELS)[number]

export function isConsoleLevel(value: unknown): value is ConsoleLevel {
  return typeof value === 'string' && (CONSOLE_LEVELS as ReadonlyArray<string>).includes(value)
}

/** How many entries a project's buffer keeps. */
export const DEFAULT_CONSOLE_CAPACITY = PREVIEW_CONSOLE_CAPACITY
/** The longest message text kept, in characters. */
export const DEFAULT_CONSOLE_TEXT_LENGTH = 4_000
const MAX_SOURCE_LENGTH = 2_000
/**
 * How many separate runs of dropped sequence numbers are remembered. Runs
 * split only where entries were cleared in between; past the cap the two
 * oldest runs merge, so only a cursor older than that many clears can see
 * cleared entries counted as dropped.
 */
const MAX_DROPPED_RUNS = 64

/** The severity rank of `level` (0 for `debug`). */
export function consoleLevelRank(level: ConsoleLevel): number {
  return CONSOLE_LEVELS.indexOf(level)
}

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

export interface ConsoleClearOptions {
  /** Only entries numbered up to and including this one. */
  readonly through: number
  /** Only entries at or above this level; all levels by default. */
  readonly level?: ConsoleLevel
}

export interface ConsoleBuffer {
  push(message: ConsoleMessageInput): void
  /** The entry the last `push` recorded (text and source cut), while it is kept. */
  newest(): ConsoleEntry | null
  read(options: ConsoleReadOptions): ConsoleRead
  /**
   * Forgets the entries `options` names, or every entry without options;
   * numbering continues. Resolves with how many entries were forgotten.
   */
  clear(options?: ConsoleClearOptions): number
  /** The newest sequence number handed out (0 before the first entry). */
  newestSeq(): number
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
  /** Runs of sequence numbers dropped for capacity, oldest first, as `[from, to]`. */
  const droppedRuns: Array<[number, number]> = []

  const recordDropped = (seq: number): void => {
    const last = droppedRuns.at(-1)
    // Contiguous unless something between them was cleared.
    if (last && last[1] === seq - 1) {
      last[1] = seq
      return
    }
    droppedRuns.push([seq, seq])
    if (droppedRuns.length > MAX_DROPPED_RUNS) {
      const [first, second] = droppedRuns.splice(0, 2) as [[number, number], [number, number]]
      droppedRuns.unshift([first[0], second[1]])
    }
  }

  /** A clear of every level up to `through` also settles the drops before it. */
  const forgetDroppedThrough = (through: number): void => {
    while (droppedRuns[0] !== undefined && droppedRuns[0][1] <= through) droppedRuns.shift()
    const first = droppedRuns[0]
    if (first !== undefined && first[0] <= through) first[0] = through + 1
  }

  const droppedAfter = (since: number): number =>
    droppedRuns.reduce(
      (count, [from, to]) => count + Math.max(0, to - Math.max(from - 1, since)),
      0
    )

  return {
    push: (message) => {
      lastSeq += 1
      const entry: ConsoleEntry = {
        seq: lastSeq,
        level: message.level,
        text: cut(message.text, maxTextLength),
        source: message.source.slice(0, MAX_SOURCE_LENGTH),
        line: message.line,
        timestamp: message.timestamp
      }
      entries.push(entry)
      while (entries.length > capacity) {
        const oldest = entries.shift()
        if (oldest) recordDropped(oldest.seq)
      }
    },

    newest: () => {
      const last = entries.at(-1)
      return last !== undefined && last.seq === lastSeq ? last : null
    },

    read: ({ since = 0, level, limit }) => {
      const minimum = level === undefined ? 0 : consoleLevelRank(level)
      const after = entries.filter((entry) => entry.seq > since)
      const matching = after.filter((entry) => consoleLevelRank(entry.level) >= minimum)
      const max = limit === undefined ? matching.length : Math.max(0, limit)
      const returned = matching.slice(0, max)
      const more = matching.length > returned.length
      // Without `more`, every entry up to the newest was returned, skipped or cleared.
      const cursor = more ? (returned.at(-1)?.seq ?? since) : Math.max(since, lastSeq)
      return { entries: returned, cursor, more, dropped: droppedAfter(since) }
    },

    clear: (clearOptions) => {
      const before = entries.length
      if (clearOptions === undefined) {
        entries = []
        droppedRuns.length = 0
        return before
      }
      if (clearOptions.level === undefined) forgetDroppedThrough(clearOptions.through)
      const minimum = clearOptions.level === undefined ? 0 : consoleLevelRank(clearOptions.level)
      entries = entries.filter(
        (entry) => entry.seq > clearOptions.through || consoleLevelRank(entry.level) < minimum
      )
      return before - entries.length
    },

    newestSeq: () => lastSeq
  }
}
