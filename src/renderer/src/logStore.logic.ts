/**
 * Pure helpers behind the right panel's log tabs (the Console, and the
 * Network tab after it): a project's bounded log as main reads and pushes
 * it, and the tab's view of it. No React, no bridge, so each rule is
 * unit-tested.
 *
 * Entries carry main's sequence numbers, which never restart, so a later
 * entry with the same number replaces the earlier one and "clear" is only a
 * view cursor: the tab hides what was logged up to it and main keeps its log
 * (the agent's tools still read all of it). "Seen" is another cursor: the
 * newest entry the tab showed, so the toolbar's badge counts only what came
 * after it.
 */

export interface LogItem {
  /** Main's sequence number for the entry. */
  readonly seq: number
}

export interface ProjectLog<E extends LogItem> {
  /** The newest entries, oldest first, at most the store's capacity. */
  readonly entries: readonly E[]
  /** How many older entries were dropped since the guest's log began. */
  readonly dropped: number
  /** The view cursor: entries up to this sequence number are hidden. */
  readonly clearedThrough: number
  /** The dropped count when the view was cleared; earlier drops are hidden too. */
  readonly clearedDropped: number
  /** The seen cursor: the newest sequence number the tab showed the user. */
  readonly seenThrough: number
  /** Whether main's log was read once, so pushes alone are not taken for all of it. */
  readonly loaded: boolean
}

/** A read of main's log after a cursor. */
export interface LogRead<E extends LogItem> {
  readonly entries: readonly E[]
  readonly dropped: number
}

/** A push from main; `reset` means the guest changed and its log started over. */
export interface LogBatch<E extends LogItem> extends LogRead<E> {
  readonly reset: boolean
}

export const EMPTY_PROJECT_LOG: ProjectLog<never> = {
  entries: [],
  dropped: 0,
  clearedThrough: 0,
  clearedDropped: 0,
  seenThrough: 0,
  loaded: false
}

/** Merges by sequence number (the later entry wins) and keeps the newest `capacity`. */
function mergeEntries<E extends LogItem>(
  current: readonly E[],
  incoming: readonly E[],
  capacity: number
): { entries: E[]; evicted: number } {
  const bySeq = new Map<number, E>()
  for (const entry of current) bySeq.set(entry.seq, entry)
  for (const entry of incoming) bySeq.set(entry.seq, entry)
  const merged = [...bySeq.values()].sort((a, b) => a.seq - b.seq)
  const evicted = Math.max(0, merged.length - capacity)
  return { entries: evicted > 0 ? merged.slice(evicted) : merged, evicted }
}

/** Folds the first read of main's log in, keeping what was pushed meanwhile. */
export function applyLogRead<E extends LogItem>(
  log: ProjectLog<E>,
  read: LogRead<E>,
  capacity: number
): ProjectLog<E> {
  const { entries, evicted } = mergeEntries(log.entries, read.entries, capacity)
  return { ...log, entries, dropped: Math.max(log.dropped, read.dropped) + evicted, loaded: true }
}

/** Folds a push from main in. */
export function applyLogBatch<E extends LogItem>(
  log: ProjectLog<E>,
  batch: LogBatch<E>,
  capacity: number
): ProjectLog<E> {
  const base = batch.reset ? [] : log.entries
  const { entries, evicted } = mergeEntries(base, batch.entries, capacity)
  return {
    ...log,
    entries,
    dropped: (batch.reset ? 0 : log.dropped) + batch.dropped + evicted,
    clearedDropped: batch.reset ? 0 : log.clearedDropped
  }
}

/** Hides everything logged so far; main's log is untouched. */
export function clearLogView<E extends LogItem>(log: ProjectLog<E>): ProjectLog<E> {
  const last = log.entries.at(-1)?.seq ?? log.clearedThrough
  return {
    ...log,
    clearedThrough: Math.max(log.clearedThrough, last),
    clearedDropped: log.dropped
  }
}

/** What the tab shows: entries after the view cursor that `keep` keeps, and the drops since. */
export function visibleLog<E extends LogItem>(
  log: ProjectLog<E>,
  keep: (entry: E) => boolean
): { entries: E[]; dropped: number } {
  return {
    entries: log.entries.filter((entry) => entry.seq > log.clearedThrough && keep(entry)),
    dropped: Math.max(0, log.dropped - log.clearedDropped)
  }
}

/** Whether any field contains the query, ignoring case; an empty query matches. */
export function matchesLogQuery(query: string, fields: readonly string[]): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return fields.some((field) => field.toLowerCase().includes(needle))
}

/** Marks everything logged so far as seen; the same log when nothing is new. */
export function markLogSeen<E extends LogItem>(log: ProjectLog<E>): ProjectLog<E> {
  const last = log.entries.at(-1)?.seq ?? 0
  return last > log.seenThrough ? { ...log, seenThrough: last } : log
}

/** The entries `counts` counts that came after the newest one the tab showed. */
export function unseenLogEntries<E extends LogItem>(
  log: ProjectLog<E>,
  counts: (entry: E) => boolean
): E[] {
  return log.entries.filter((entry) => entry.seq > log.seenThrough && counts(entry))
}
