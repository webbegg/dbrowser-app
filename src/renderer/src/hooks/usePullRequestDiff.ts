/**
 * One pull request's changes as the Code tab shows them, read the way
 * `usePullRequestDetail` reads the detail (`pullRequestReadStore`): answers
 * are kept per pull request, so an answer that lands after the reader moved
 * on fills the entry it belongs to and never the one on screen. A diff
 * already being read is not asked for twice; `refresh` skips main's 30 s
 * cache and wins over an older read still in flight. Diffs can be large, so
 * only the last four are kept, besides any still on screen or being read.
 */
import type {
  DesktopBridge,
  PullRequestDiff,
  PullRequestDiffError,
  PullRequestDiffResponse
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

type PullRequestDiffBridge = Pick<DesktopBridge, 'getPullRequestDiff'>

/** Which pull request: the project main resolves the repository's credentials for. */
export type PullRequestDiffRef = PullRequestReadRef

interface PullRequestDiffEntry extends PullRequestReadEntry<PullRequestDiffError> {
  readonly diff: PullRequestDiff | null
}

export interface PullRequestDiffView extends PullRequestDiffEntry {
  /** Reads the diff again, bypassing main's cache. */
  readonly refresh: () => Promise<void>
}

export type PullRequestDiffState = PullRequestReadState<PullRequestDiffEntry>

/** A diff can hold tens of megabytes, so only the last few are kept. */
const MAX_ENTRIES = 4

const EMPTY_ENTRY: PullRequestDiffEntry = {
  diff: null,
  fetchedAt: null,
  error: null,
  loading: false,
  refreshing: false
}

export const pullRequestDiffKey = pullRequestReadKey

export function createPullRequestDiffStore(
  readBridge: () => Partial<PullRequestDiffBridge> | undefined
): PullRequestReadStore<PullRequestDiffEntry> {
  return createPullRequestReadStore<
    PullRequestDiffError,
    PullRequestDiffResponse,
    PullRequestDiffEntry
  >({
    maxEntries: MAX_ENTRIES,
    empty: EMPTY_ENTRY,
    hasAnswer: (entry) => entry.diff !== null,
    request: (input) => readBridge()?.getPullRequestDiff?.(input),
    answer: (response) => ({ diff: response.diff }),
    failed: (message) => ({ kind: 'failed', message }),
    logLabel: 'Could not load the pull request changes.'
  })
}

function readWindowBridge(): Partial<PullRequestDiffBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestDiffStore = createPullRequestDiffStore(readWindowBridge)

/** The selected pull request's diff, read when the selection changes; null reads nothing. */
export function usePullRequestDiff(
  ref: PullRequestDiffRef | null,
  store: PullRequestReadStore<PullRequestDiffEntry> = usePullRequestDiffStore
): PullRequestDiffView {
  return usePullRequestRead(ref, store, EMPTY_ENTRY)
}
