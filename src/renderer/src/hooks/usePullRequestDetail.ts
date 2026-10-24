/**
 * One pull request's detail as the detail panel shows it, through the shared
 * per-pull-request read (`pullRequestReadStore`). Answers are kept per pull
 * request, so an answer that lands after the reader moved on fills the entry
 * it belongs to and never the one on screen. A pull request already being
 * read is not asked for twice; `refresh` skips main's 30 s cache and wins over
 * an older read still in flight. The last few entries are kept, so going back
 * to a pull request just seen shows it at once while it reads again; one
 * still on screen or being read is never dropped.
 */
import type {
  DesktopBridge,
  PullRequestDetail,
  PullRequestDetailError,
  PullRequestDetailResponse
} from '@shared/contracts'
import {
  createPullRequestReadStore,
  pullRequestReadKey,
  usePullRequestRead,
  type PullRequestReadEntry,
  type PullRequestReadRef,
  type PullRequestReadState,
  type PullRequestReadStore
} from './pullRequestReadStore'

type PullRequestDetailBridge = Pick<DesktopBridge, 'getPullRequestDetail'>

/** Which pull request: the project main resolves the repository's credentials for. */
export type PullRequestDetailRef = PullRequestReadRef

interface PullRequestDetailEntry extends PullRequestReadEntry<PullRequestDetailError> {
  readonly detail: PullRequestDetail | null
}

export interface PullRequestDetailView extends PullRequestDetailEntry {
  /** Reads the pull request again, bypassing main's cache. */
  readonly refresh: () => Promise<void>
}

export type PullRequestDetailState = PullRequestReadState<PullRequestDetailEntry>

/** Enough to step back and forth through a list without growing without bound. */
const MAX_ENTRIES = 20

const EMPTY_ENTRY: PullRequestDetailEntry = {
  detail: null,
  fetchedAt: null,
  error: null,
  loading: false,
  refreshing: false
}

export const pullRequestDetailKey = pullRequestReadKey

export function createPullRequestDetailStore(
  readBridge: () => Partial<PullRequestDetailBridge> | undefined
): PullRequestReadStore<PullRequestDetailEntry> {
  return createPullRequestReadStore<
    PullRequestDetailError,
    PullRequestDetailResponse,
    PullRequestDetailEntry
  >({
    maxEntries: MAX_ENTRIES,
    empty: EMPTY_ENTRY,
    hasAnswer: (entry) => entry.detail !== null,
    request: (input) => readBridge()?.getPullRequestDetail?.(input),
    answer: (response) => ({ detail: response.detail }),
    failed: (message) => ({ kind: 'failed', message }),
    logLabel: 'Could not load the pull request.'
  })
}

function readWindowBridge(): Partial<PullRequestDetailBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestDetailStore = createPullRequestDetailStore(readWindowBridge)

/** The selected pull request's detail, read when the selection changes; null reads nothing. */
export function usePullRequestDetail(
  ref: PullRequestDetailRef | null,
  store: PullRequestReadStore<PullRequestDetailEntry> = usePullRequestDetailStore
): PullRequestDetailView {
  return usePullRequestRead(ref, store, EMPTY_ENTRY)
}
