/**
 * One pull request's detail as the detail panel shows it. Answers are kept
 * per pull request, so an answer that lands after the reader moved on fills
 * the entry it belongs to and never the one on screen. A pull request already
 * being read is not asked for twice; `refresh` skips main's 30 s cache and
 * wins over an older read still in flight. The last few entries are kept, so
 * going back to a pull request just seen shows it at once while it reads again.
 */
import { useEffect, useMemo } from 'react'
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type {
  DesktopBridge,
  PullRequestDetail,
  PullRequestDetailError,
  PullRequestDetailResponse
} from '@shared/contracts'
import { ipcErrorMessage } from '@renderer/projectsStore'

type PullRequestDetailBridge = Pick<DesktopBridge, 'getPullRequestDetail'>

/** Which pull request: the project main resolves the repository's credentials for. */
export interface PullRequestDetailRef {
  readonly projectId: string
  readonly repository: string
  readonly number: number
}

interface PullRequestDetailEntry {
  readonly detail: PullRequestDetail | null
  readonly fetchedAt: string | null
  /** Why the last read failed; cleared by the next answer. */
  readonly error: PullRequestDetailError | null
  /** A first read is in flight and there is no detail to show yet. */
  readonly loading: boolean
  /** An explicit refresh is in flight. */
  readonly refreshing: boolean
}

export interface PullRequestDetailView extends PullRequestDetailEntry {
  /** Reads the pull request again, bypassing main's cache. */
  readonly refresh: () => Promise<void>
}

export interface PullRequestDetailState {
  readonly entries: Readonly<Record<string, PullRequestDetailEntry>>
  /** Reads a pull request through main's short cache. */
  load: (ref: PullRequestDetailRef) => Promise<void>
  /** Reads a pull request again, bypassing the cache. */
  refresh: (ref: PullRequestDetailRef) => Promise<void>
  /** The pull request as the panel should show it. */
  view: (ref: PullRequestDetailRef) => PullRequestDetailEntry
}

const DESKTOP_ONLY = 'Pull requests are only available in the desktop app.'
/** Enough to step back and forth through a list without growing without bound. */
const MAX_ENTRIES = 20

const EMPTY_ENTRY: PullRequestDetailEntry = {
  detail: null,
  fetchedAt: null,
  error: null,
  loading: false,
  refreshing: false
}

/** A selection that has not been asked for yet reads as loading, so the panel never flashes empty. */
const UNREAD_ENTRY: PullRequestDetailEntry = { ...EMPTY_ENTRY, loading: true }

export function pullRequestDetailKey(ref: PullRequestDetailRef): string {
  return JSON.stringify([ref.projectId, ref.repository, ref.number])
}

/** The newest entries, with `key` moved to the end so it is the last to be dropped. */
function withEntry(
  entries: Readonly<Record<string, PullRequestDetailEntry>>,
  key: string,
  entry: PullRequestDetailEntry
): Record<string, PullRequestDetailEntry> {
  const rest = Object.entries(entries).filter(([candidate]) => candidate !== key)
  return Object.fromEntries([...rest.slice(-(MAX_ENTRIES - 1)), [key, entry]])
}

export function createPullRequestDetailStore(
  readBridge: () => Partial<PullRequestDetailBridge> | undefined
): UseBoundStore<StoreApi<PullRequestDetailState>> {
  /** The newest read per pull request; an answer to an older one is dropped. */
  const tickets = new Map<string, number>()
  const inFlight = new Map<string, { readonly promise: Promise<void>; readonly refresh: boolean }>()
  let sequence = 0

  return create<PullRequestDetailState>()((set, get) => {
    const entryFor = (key: string): PullRequestDetailEntry => get().entries[key] ?? EMPTY_ENTRY
    const update = (key: string, patch: Partial<PullRequestDetailEntry>): void =>
      set((state) => ({
        entries: withEntry(state.entries, key, { ...(state.entries[key] ?? EMPTY_ENTRY), ...patch })
      }))

    const ask = async (ref: PullRequestDetailRef, refresh: boolean): Promise<void> => {
      const key = pullRequestDetailKey(ref)
      const ticket = ++sequence
      tickets.set(key, ticket)
      const hasDetail = entryFor(key).detail !== null
      update(key, refresh ? { refreshing: true } : { loading: !hasDetail })

      let response: PullRequestDetailResponse
      try {
        const pending = readBridge()?.getPullRequestDetail?.({
          projectId: ref.projectId,
          repository: ref.repository,
          number: ref.number,
          ...(refresh ? { refresh: true } : {})
        })
        response = pending
          ? await pending
          : { ok: false, error: { kind: 'failed', message: DESKTOP_ONLY } }
      } catch (cause) {
        console.error('Could not load the pull request.', cause)
        response = { ok: false, error: { kind: 'failed', message: ipcErrorMessage(cause) } }
      }

      // A newer read of this pull request owns its entry now.
      if (tickets.get(key) !== ticket) return
      update(key, {
        loading: false,
        refreshing: false,
        ...(response.ok
          ? { detail: response.detail, fetchedAt: response.fetchedAt, error: null }
          : { error: response.error })
      })
    }

    const read = (ref: PullRequestDetailRef, refresh: boolean): Promise<void> => {
      const key = pullRequestDetailKey(ref)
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
      view: (ref) => get().entries[pullRequestDetailKey(ref)] ?? UNREAD_ENTRY
    }
  })
}

function readWindowBridge(): Partial<PullRequestDetailBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestDetailStore = createPullRequestDetailStore(readWindowBridge)

const NO_SELECTION: PullRequestDetailView = { ...EMPTY_ENTRY, refresh: async () => undefined }

/** The selected pull request's detail, read when the selection changes; null reads nothing. */
export function usePullRequestDetail(
  ref: PullRequestDetailRef | null,
  store: UseBoundStore<StoreApi<PullRequestDetailState>> = usePullRequestDetailStore
): PullRequestDetailView {
  const projectId = ref?.projectId
  const repository = ref?.repository
  const number = ref?.number
  const key =
    projectId === undefined || repository === undefined || number === undefined
      ? null
      : pullRequestDetailKey({ projectId, repository, number })
  const entry = store((state) => (key === null ? undefined : state.entries[key]))
  const load = store((state) => state.load)
  const refresh = store((state) => state.refresh)

  useEffect(() => {
    if (projectId === undefined || repository === undefined || number === undefined) return
    void load({ projectId, repository, number })
  }, [load, number, projectId, repository])

  return useMemo((): PullRequestDetailView => {
    if (projectId === undefined || repository === undefined || number === undefined) {
      return NO_SELECTION
    }
    return {
      ...(entry ?? UNREAD_ENTRY),
      refresh: () => refresh({ projectId, repository, number })
    }
  }, [entry, number, projectId, refresh, repository])
}
