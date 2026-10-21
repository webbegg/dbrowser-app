/**
 * One pull request's changes as the Code tab shows them, read the way
 * `usePullRequestDetail` reads the detail: answers are kept per pull request,
 * so an answer that lands after the reader moved on fills the entry it
 * belongs to and never the one on screen. A diff already being read is not
 * asked for twice; `refresh` skips main's 30 s cache and wins over an older
 * read still in flight. Diffs can be large, so only the last four are kept,
 * besides any still on screen or being read.
 */
import { useEffect, useMemo } from 'react'
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type {
  DesktopBridge,
  PullRequestDiff,
  PullRequestDiffError,
  PullRequestDiffResponse
} from '@shared/contracts'
import { ipcErrorMessage } from '@renderer/projectsStore'

type PullRequestDiffBridge = Pick<DesktopBridge, 'getPullRequestDiff'>

/** Which pull request: the project main resolves the repository's credentials for. */
export interface PullRequestDiffRef {
  readonly projectId: string
  readonly repository: string
  readonly number: number
}

interface PullRequestDiffEntry {
  readonly diff: PullRequestDiff | null
  readonly fetchedAt: string | null
  /** Why the last read failed; cleared by the next answer. */
  readonly error: PullRequestDiffError | null
  /** A first read is in flight and there is no diff to show yet. */
  readonly loading: boolean
  /** An explicit refresh is in flight. */
  readonly refreshing: boolean
}

export interface PullRequestDiffView extends PullRequestDiffEntry {
  /** Reads the diff again, bypassing main's cache. */
  readonly refresh: () => Promise<void>
}

export interface PullRequestDiffState {
  readonly entries: Readonly<Record<string, PullRequestDiffEntry>>
  /** Reads a diff through main's short cache. */
  load: (ref: PullRequestDiffRef) => Promise<void>
  /** Reads a diff again, bypassing the cache. */
  refresh: (ref: PullRequestDiffRef) => Promise<void>
  /** The diff as the tab should show it. */
  view: (ref: PullRequestDiffRef) => PullRequestDiffEntry
  /** Marks a pull request as on screen, so its entry is never dropped; returns the release. */
  watch: (ref: PullRequestDiffRef) => () => void
}

const DESKTOP_ONLY = 'Pull requests are only available in the desktop app.'
/** A diff can hold tens of megabytes, so only the last few are kept. */
const MAX_ENTRIES = 4

const EMPTY_ENTRY: PullRequestDiffEntry = {
  diff: null,
  fetchedAt: null,
  error: null,
  loading: false,
  refreshing: false
}

/** A selection that has not been asked for yet reads as loading, so the tab never flashes empty. */
const UNREAD_ENTRY: PullRequestDiffEntry = { ...EMPTY_ENTRY, loading: true }

export function pullRequestDiffKey(ref: PullRequestDiffRef): string {
  return JSON.stringify([ref.projectId, ref.repository, ref.number])
}

/**
 * The entries with `key` moved to the end, dropping the oldest ones `keep`
 * allows until at most `MAX_ENTRIES` are left. An entry on screen or still
 * being read is never dropped, even if that leaves more than the limit.
 */
function withEntry(
  entries: Readonly<Record<string, PullRequestDiffEntry>>,
  key: string,
  entry: PullRequestDiffEntry,
  keep: (key: string) => boolean
): Record<string, PullRequestDiffEntry> {
  const rest = Object.entries(entries).filter(([candidate]) => candidate !== key)
  let excess = rest.length + 1 - MAX_ENTRIES
  const kept = rest.filter(([candidate]) => {
    if (excess <= 0 || keep(candidate)) return true
    excess -= 1
    return false
  })
  return Object.fromEntries([...kept, [key, entry]])
}

export function createPullRequestDiffStore(
  readBridge: () => Partial<PullRequestDiffBridge> | undefined
): UseBoundStore<StoreApi<PullRequestDiffState>> {
  /** The newest read per pull request; an answer to an older one is dropped. */
  const tickets = new Map<string, number>()
  const inFlight = new Map<string, { readonly promise: Promise<void>; readonly refresh: boolean }>()
  /** How many readers show each pull request right now. */
  const watchers = new Map<string, number>()
  let sequence = 0
  const keep = (key: string): boolean => watchers.has(key) || inFlight.has(key)

  return create<PullRequestDiffState>()((set, get) => {
    const entryFor = (key: string): PullRequestDiffEntry => get().entries[key] ?? EMPTY_ENTRY
    const update = (key: string, patch: Partial<PullRequestDiffEntry>): void =>
      set((state) => ({
        entries: withEntry(
          state.entries,
          key,
          { ...(state.entries[key] ?? EMPTY_ENTRY), ...patch },
          keep
        )
      }))

    const ask = async (ref: PullRequestDiffRef, refresh: boolean): Promise<void> => {
      const key = pullRequestDiffKey(ref)
      const ticket = ++sequence
      tickets.set(key, ticket)
      const hasDiff = entryFor(key).diff !== null
      update(key, refresh ? { refreshing: true } : { loading: !hasDiff })

      let response: PullRequestDiffResponse
      try {
        const pending = readBridge()?.getPullRequestDiff?.({
          projectId: ref.projectId,
          repository: ref.repository,
          number: ref.number,
          ...(refresh ? { refresh: true } : {})
        })
        response = pending
          ? await pending
          : { ok: false, error: { kind: 'failed', message: DESKTOP_ONLY } }
      } catch (cause) {
        console.error('Could not load the pull request changes.', cause)
        response = { ok: false, error: { kind: 'failed', message: ipcErrorMessage(cause) } }
      }

      // A newer read of this diff owns its entry now.
      if (tickets.get(key) !== ticket) return
      update(key, {
        loading: false,
        refreshing: false,
        ...(response.ok
          ? { diff: response.diff, fetchedAt: response.fetchedAt, error: null }
          : { error: response.error })
      })
    }

    const read = (ref: PullRequestDiffRef, refresh: boolean): Promise<void> => {
      const key = pullRequestDiffKey(ref)
      const current = inFlight.get(key)
      // A plain read is answered by whatever is already in flight; a refresh
      // only by another refresh.
      if (current && (!refresh || current.refresh)) return current.promise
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
      view: (ref) => get().entries[pullRequestDiffKey(ref)] ?? UNREAD_ENTRY,
      watch: (ref) => {
        const key = pullRequestDiffKey(ref)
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

function readWindowBridge(): Partial<PullRequestDiffBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestDiffStore = createPullRequestDiffStore(readWindowBridge)

const NO_SELECTION: PullRequestDiffView = { ...EMPTY_ENTRY, refresh: async () => undefined }

/** The selected pull request's diff, read when the selection changes; null reads nothing. */
export function usePullRequestDiff(
  ref: PullRequestDiffRef | null,
  store: UseBoundStore<StoreApi<PullRequestDiffState>> = usePullRequestDiffStore
): PullRequestDiffView {
  const projectId = ref?.projectId
  const repository = ref?.repository
  const number = ref?.number
  const key =
    projectId === undefined || repository === undefined || number === undefined
      ? null
      : pullRequestDiffKey({ projectId, repository, number })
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

  return useMemo((): PullRequestDiffView => {
    if (projectId === undefined || repository === undefined || number === undefined) {
      return NO_SELECTION
    }
    return {
      ...(entry ?? UNREAD_ENTRY),
      refresh: () => refresh({ projectId, repository, number })
    }
  }, [entry, number, projectId, refresh, repository])
}
