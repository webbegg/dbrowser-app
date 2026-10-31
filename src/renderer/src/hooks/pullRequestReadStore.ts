/**
 * One read of a pull request kept per pull request, shared by the detail, the
 * diff and the viewed files. An answer that lands after the reader moved on
 * fills the entry it belongs to and never the one on screen. A read already
 * in flight is not asked for twice; `refresh` skips main's short cache and
 * wins over an older read still in flight. `reread` is for after a write: it
 * never joins a read in flight, which may have started before the write. Only the last `maxEntries` are
 * kept, besides any still on screen or being read, and an entry on screen
 * that goes missing is read again.
 */
import { useEffect, useMemo } from 'react'
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { PullRequestDetailInput } from '@shared/contracts'
import { ipcErrorMessage } from '@renderer/projectsStore'

/** Which pull request: the project main resolves the repository's credentials for. */
export interface PullRequestReadRef {
  readonly projectId: string
  readonly repository: string
  readonly number: number
}

/** What every entry carries besides its answer. */
export interface PullRequestReadEntry<E> {
  readonly fetchedAt: string | null
  /** Why the last read failed; cleared by the next answer. */
  readonly error: E | null
  /** A first read is in flight and there is no answer to show yet. */
  readonly loading: boolean
  /** An explicit refresh is in flight. */
  readonly refreshing: boolean
}

export interface PullRequestReadState<Entry> {
  readonly entries: Readonly<Record<string, Entry>>
  /** Reads through main's short cache. */
  load: (ref: PullRequestReadRef) => Promise<void>
  /** Reads again, bypassing the cache. */
  refresh: (ref: PullRequestReadRef) => Promise<void>
  /**
   * Reads again, bypassing the cache, with a read of its own that never joins
   * one in flight; an older read landing after it is dropped.
   */
  reread: (ref: PullRequestReadRef) => Promise<void>
  /** The entry as the screen should show it. */
  view: (ref: PullRequestReadRef) => Entry
  /** Marks a pull request as on screen, so its entry is never dropped; returns the release. */
  watch: (ref: PullRequestReadRef) => () => void
}

export type PullRequestReadStore<Entry> = UseBoundStore<StoreApi<PullRequestReadState<Entry>>>

type Answer<E> =
  { readonly ok: true; readonly fetchedAt: string } | { readonly ok: false; readonly error: E }

const DESKTOP_ONLY = 'Pull requests are only available in the desktop app.'

export function pullRequestReadKey(ref: PullRequestReadRef): string {
  return JSON.stringify([ref.projectId, ref.repository, ref.number])
}

/**
 * Whether `key` is a `pullRequestReadKey` of `projectId`, or a key built on
 * one (`<key>:<suffix>`).
 */
export function isPullRequestReadKeyOf(key: string, projectId: string): boolean {
  return key.startsWith(`${JSON.stringify([projectId]).slice(0, -1)},`)
}

/** The project of a `pullRequestReadKey`; null for anything else. */
export function pullRequestReadKeyProject(key: string): string | null {
  try {
    const parsed: unknown = JSON.parse(key)
    return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : null
  } catch {
    return null
  }
}

/**
 * The entries with `key` moved to the end, dropping the oldest ones `keep`
 * allows until at most `maxEntries` are left. An entry on screen or still
 * being read is never dropped, even if that leaves more than the limit.
 */
function withEntry<Entry>(
  entries: Readonly<Record<string, Entry>>,
  key: string,
  entry: Entry,
  maxEntries: number,
  keep: (key: string) => boolean
): Record<string, Entry> {
  const rest = Object.entries(entries).filter(([candidate]) => candidate !== key)
  let excess = rest.length + 1 - maxEntries
  const kept = rest.filter(([candidate]) => {
    if (excess <= 0 || keep(candidate)) return true
    excess -= 1
    return false
  })
  return Object.fromEntries([...kept, [key, entry]])
}

export function createPullRequestReadStore<
  E,
  R extends Answer<E>,
  Entry extends PullRequestReadEntry<E>
>(options: {
  readonly maxEntries: number
  /** An entry nothing has been read for. */
  readonly empty: Entry
  /** Whether the entry holds an answer, so a plain reread is not a first load. */
  readonly hasAnswer: (entry: Entry) => boolean
  /** Sends the read; undefined when no desktop bridge answers. */
  readonly request: (input: PullRequestDetailInput) => Promise<R> | undefined
  /** The fields a successful answer sets besides `fetchedAt`. */
  readonly answer: (response: Extract<R, { readonly ok: true }>) => Partial<Entry>
  /** The error to show when the read could not be sent or threw. */
  readonly failed: (message: string) => E
  /** Logged with a read that threw. */
  readonly logLabel: string
}): PullRequestReadStore<Entry> {
  /** The newest read per pull request; an answer to an older one is dropped. */
  const tickets = new Map<string, number>()
  const inFlight = new Map<string, { readonly promise: Promise<void>; readonly refresh: boolean }>()
  /** How many readers show each pull request right now. */
  const watchers = new Map<string, number>()
  let sequence = 0
  const keep = (key: string): boolean => watchers.has(key) || inFlight.has(key)
  /** A selection that has not been asked for yet reads as loading, so the screen never flashes empty. */
  const unread: Entry = { ...options.empty, loading: true }

  return create<PullRequestReadState<Entry>>()((set, get) => {
    const entryFor = (key: string): Entry => get().entries[key] ?? options.empty
    const update = (key: string, patch: Partial<Entry>): void =>
      set((state) => ({
        entries: withEntry(
          state.entries,
          key,
          { ...(state.entries[key] ?? options.empty), ...patch },
          options.maxEntries,
          keep
        )
      }))

    const ask = async (ref: PullRequestReadRef, refresh: boolean): Promise<void> => {
      const key = pullRequestReadKey(ref)
      const ticket = ++sequence
      tickets.set(key, ticket)
      const hasAnswer = options.hasAnswer(entryFor(key))
      update(key, (refresh ? { refreshing: true } : { loading: !hasAnswer }) as Partial<Entry>)

      let response: R | { readonly ok: false; readonly error: E }
      try {
        const pending = options.request({
          projectId: ref.projectId,
          repository: ref.repository,
          number: ref.number,
          ...(refresh ? { refresh: true } : {})
        })
        response = pending ? await pending : { ok: false, error: options.failed(DESKTOP_ONLY) }
      } catch (cause) {
        console.error(options.logLabel, cause)
        response = { ok: false, error: options.failed(ipcErrorMessage(cause)) }
      }

      // A newer read of this pull request owns its entry now.
      if (tickets.get(key) !== ticket) return
      update(key, {
        loading: false,
        refreshing: false,
        ...(response.ok
          ? {
              ...options.answer(response as Extract<R, { readonly ok: true }>),
              fetchedAt: response.fetchedAt,
              error: null
            }
          : { error: response.error })
      } as Partial<Entry>)
    }

    const read = (ref: PullRequestReadRef, refresh: boolean, fresh = false): Promise<void> => {
      const key = pullRequestReadKey(ref)
      const current = inFlight.get(key)
      // A plain read is answered by whatever is already in flight; a refresh
      // only by another refresh; a fresh read by nothing but itself.
      if (!fresh && current && (!refresh || current.refresh)) return current.promise
      const promise = ask(ref, refresh).finally(() => {
        if (inFlight.get(key)?.promise === promise) inFlight.delete(key)
      })
      inFlight.set(key, { promise, refresh })
      return promise
    }

    return {
      entries: {},
      load: (ref) => read(ref, false),
      refresh: (ref) => read(ref, true),
      reread: (ref) => read(ref, true, true),
      view: (ref) => get().entries[pullRequestReadKey(ref)] ?? unread,
      watch: (ref) => {
        const key = pullRequestReadKey(ref)
        watchers.set(key, (watchers.get(key) ?? 0) + 1)
        let released = false
        return () => {
          if (released) return
          released = true
          const count = (watchers.get(key) ?? 1) - 1
          if (count > 0) watchers.set(key, count)
          else watchers.delete(key)
        }
      }
    }
  })
}

/**
 * The selected pull request's entry, read when the selection changes and
 * kept on screen while it is shown; null reads nothing and answers `empty`.
 */
export function usePullRequestRead<Entry extends PullRequestReadEntry<unknown>>(
  ref: PullRequestReadRef | null,
  store: PullRequestReadStore<Entry>,
  empty: Entry
): Entry & { readonly refresh: () => Promise<void> } {
  const projectId = ref?.projectId
  const repository = ref?.repository
  const number = ref?.number
  const key =
    projectId === undefined || repository === undefined || number === undefined
      ? null
      : pullRequestReadKey({ projectId, repository, number })
  const entry = store((state) => (key === null ? undefined : state.entries[key]))
  const load = store((state) => state.load)
  const refresh = store((state) => state.refresh)
  const watch = store((state) => state.watch)
  const missing = entry === undefined

  // A new selection is kept on screen and read.
  useEffect(() => {
    if (projectId === undefined || repository === undefined || number === undefined) return
    const release = watch({ projectId, repository, number })
    void load({ projectId, repository, number })
    return release
  }, [load, number, projectId, repository, watch])

  // An entry on screen that goes missing is read again; a read already in
  // flight answers instead of a second one.
  useEffect(() => {
    if (!missing || projectId === undefined || repository === undefined || number === undefined) {
      return
    }
    void load({ projectId, repository, number })
  }, [load, missing, number, projectId, repository])

  return useMemo(() => {
    if (projectId === undefined || repository === undefined || number === undefined) {
      return { ...empty, refresh: async () => undefined }
    }
    return {
      ...(entry ?? { ...empty, loading: true }),
      refresh: () => refresh({ projectId, repository, number })
    }
  }, [empty, entry, number, projectId, refresh, repository])
}
