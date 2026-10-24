// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Which files of the pull request on screen the reader has marked viewed.
 * The marks live on GitHub, so a review carried on elsewhere picks up where
 * it was left. Presses show at once and are held over GitHub's answer until a
 * read that could have seen them comes back (`pullRequestFilesViewed.logic`);
 * presses made within 400 ms travel together. A write GitHub refuses takes its
 * presses back, says why, and reads the marks again, since part of it may have
 * landed; a token that may not write turns the ticks off.
 *
 * Ported from the upstream hook; the read goes through the shared
 * per-pull-request store, and each write names the head the reader saw.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  DesktopBridge,
  PullRequestSetFilesViewedInput,
  PullRequestSetFilesViewedResponse,
  PullRequestViewedError,
  PullRequestViewedFiles,
  PullRequestViewedFilesResponse
} from '@shared/contracts'
import {
  createPullRequestReadStore,
  usePullRequestRead,
  type PullRequestReadEntry,
  type PullRequestReadRef,
  type PullRequestReadStore
} from '../../hooks/pullRequestReadStore'
import { ipcErrorMessage } from '../../projectsStore'
import { toastManager } from '../ui/toast'
import {
  countViewedFiles,
  isFileViewed,
  isStaleViewedState,
  revertFileViewedOverlay,
  settleFileViewedOverlay,
  toFileViewedBatch,
  toFileViewedRequests,
  toFileViewedStates,
  type FileViewedOverlay,
  type FileViewedStates
} from './pullRequestFilesViewed.logic'

type ViewedBridge = Pick<DesktopBridge, 'getPullRequestViewedFiles' | 'setPullRequestFilesViewed'>

/**
 * How long presses gather before GitHub is told: ticking down a file list
 * costs one request rather than one per file.
 */
const FLUSH_DELAY_MS = 400

export const VIEWED_READ_ONLY_REASON =
  'Your GitHub access to this repository is read-only, so files cannot be marked as viewed.'
const NO_HEAD_REASON =
  'GitHub did not say which commit these changes are at, so they cannot be marked as viewed.'

interface PullRequestViewedEntry extends PullRequestReadEntry<PullRequestViewedError> {
  readonly viewed: PullRequestViewedFiles | null
}

const EMPTY_ENTRY: PullRequestViewedEntry = {
  viewed: null,
  fetchedAt: null,
  error: null,
  loading: false,
  refreshing: false
}

export function createPullRequestViewedStore(
  readBridge: () => Partial<ViewedBridge> | undefined
): PullRequestReadStore<PullRequestViewedEntry> {
  return createPullRequestReadStore<
    PullRequestViewedError,
    PullRequestViewedFilesResponse,
    PullRequestViewedEntry
  >({
    maxEntries: 20,
    empty: EMPTY_ENTRY,
    hasAnswer: (entry) => entry.viewed !== null,
    request: (input) => readBridge()?.getPullRequestViewedFiles?.(input),
    answer: (response) => ({ viewed: response.viewed }),
    failed: (message) => ({ kind: 'failed', message }),
    logLabel: 'Could not read which files are viewed.'
  })
}

function readWindowBridge(): Partial<ViewedBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestViewedStore = createPullRequestViewedStore(readWindowBridge)

function sendThroughWindow(
  input: PullRequestSetFilesViewedInput
): Promise<PullRequestSetFilesViewedResponse> {
  const send = readWindowBridge()?.setPullRequestFilesViewed
  return send
    ? send(input)
    : Promise.resolve({
        ok: false,
        error: { kind: 'failed', message: 'Pull requests are only available in the desktop app.' }
      })
}

const NO_OVERLAY: FileViewedOverlay = new Map()

export interface PullRequestFilesViewedView {
  readonly isViewed: (path: string) => boolean
  /** The file was marked viewed and has changed since. */
  readonly isStale: (path: string) => boolean
  readonly setViewed: (path: string, viewed: boolean) => void
  /** How many of the files on screen are marked. */
  readonly viewedCount: number
  /** Why the ticks cannot be pressed (read-only access, no head); null when they can. */
  readonly disabledReason: string | null
  /** Why the marks could not be read, when they could not. */
  readonly error: string | null
  /** Reads the marks again past main's cache. */
  readonly refresh: () => void
}

export function usePullRequestFilesViewed(options: {
  readonly ref: PullRequestReadRef
  /** The head of the diff on screen: what a mark is about. */
  readonly headSha: string | null
  /** The paths on screen, which is what the count counts. */
  readonly paths: ReadonlyArray<string>
  /** The viewer's permission says read-only. */
  readonly readOnly: boolean
  readonly store?: PullRequestReadStore<PullRequestViewedEntry>
  readonly send?: (
    input: PullRequestSetFilesViewedInput
  ) => Promise<PullRequestSetFilesViewedResponse>
}): PullRequestFilesViewedView {
  const { ref, headSha, paths, readOnly } = options
  const store = options.store ?? usePullRequestViewedStore
  const send = options.send ?? sendThroughWindow
  const read = usePullRequestRead(ref, store, EMPTY_ENTRY)
  const refreshRead = read.refresh
  // The last answer stays through a failure, so the ticks stay where GitHub last put them.
  const states = useMemo(() => toFileViewedStates(read.viewed), [read.viewed])
  const [overlay, setOverlay] = useState<FileViewedOverlay>(NO_OVERLAY)
  /** GitHub's own refusal of this token, which outlasts any one press. */
  const [forbidden, setForbidden] = useState<string | null>(null)

  // Presses waiting for the next flush, and, for every path a request carries, which request.
  const queued = useRef<Map<string, boolean>>(new Map())
  const sentBy = useRef<Map<string, number>>(new Map())
  const requests = useRef(0)
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const scopeKey = JSON.stringify([ref.projectId, ref.repository, ref.number])
  const scope = useRef(scopeKey)

  // GitHub's answer as it stood when a write was acknowledged, per path: the first answer that
  // differs from it is the first read that could have seen the write.
  const answeredFrom = useRef<Map<string, FileViewedStates | null>>(new Map())
  const statesRef = useRef(states)
  useEffect(() => {
    statesRef.current = states
  }, [states])

  useEffect(() => {
    const pending = new Set([...queued.current.keys(), ...sentBy.current.keys()])
    const answered = new Set<string>()
    for (const [path, from] of answeredFrom.current) {
      if (pending.has(path) || from === states) continue
      answered.add(path)
      answeredFrom.current.delete(path)
    }
    setOverlay((current) => settleFileViewedOverlay(current, states, pending, answered))
  }, [states])

  // Marks read at another head than the diff on screen are about other code: read them again.
  const readHead = read.viewed?.headSha ?? null
  useEffect(() => {
    if (headSha === null || readHead === null || readHead === headSha) return
    void refreshRead()
  }, [headSha, readHead, refreshRead])

  const flush = useCallback(() => {
    flushTimer.current = null
    const batch = toFileViewedBatch(queued.current)
    if (batch.length === 0 || headSha === null) return
    queued.current = new Map()
    const sentFrom = scope.current
    for (const request of toFileViewedRequests(batch)) {
      const id = ++requests.current
      for (const path of request.paths) sentBy.current.set(path, id)
      const pending = send({
        projectId: ref.projectId,
        repository: ref.repository,
        number: ref.number,
        paths: request.paths,
        viewed: request.viewed,
        headSha
      }).catch((cause: unknown): PullRequestSetFilesViewedResponse => ({
        ok: false,
        error: { kind: 'failed', message: ipcErrorMessage(cause) }
      }))
      void pending.then((response) => {
        const mine = request.paths.filter((path) => sentBy.current.get(path) === id)
        for (const path of mine) sentBy.current.delete(path)
        // The reader moved on; what is on screen has nothing to do with this answer.
        if (scope.current !== sentFrom) return
        if (!response.ok) {
          // GitHub never took these, so the ticks go back, only for paths this request still
          // answers for: one pressed again since waits on a request of its own.
          const owned = new Set(mine.filter((path) => !queued.current.has(path)))
          const presses = request.paths.map((path) => ({ path, viewed: request.viewed }))
          setOverlay((current) => revertFileViewedOverlay(current, presses, owned))
          if (response.error.kind === 'forbidden') setForbidden(response.error.message)
          // Part of the write may have landed before it failed (paths travel in batches), and a
          // stale head means the marks moved: either way, show what GitHub holds now.
          void refreshRead()
          if (owned.size > 0) {
            toastManager.add({
              type: 'error',
              title:
                response.error.kind === 'forbidden'
                  ? 'Cannot mark files as viewed'
                  : 'Could not update viewed files',
              description: response.error.message
            })
          }
          return
        }
        for (const path of mine) answeredFrom.current.set(path, statesRef.current)
        void refreshRead()
      })
    }
  }, [headSha, ref.number, ref.projectId, ref.repository, refreshRead, send])

  // Read through a ref: `setViewed` goes to every file header, which a new identity would rebuild.
  const flushRef = useRef(flush)
  useEffect(() => {
    flushRef.current = flush
  }, [flush])

  // Leaving the pull request sends what was pressed and drops the rest. The flush is read when
  // leaving, not when arriving: the head may have loaded or moved since. Passive cleanups run
  // before the next render's effects, so it is still the flush of the pull request being left.
  useEffect(() => {
    scope.current = scopeKey
    return () => {
      if (flushTimer.current !== null) {
        clearTimeout(flushTimer.current)
        flushTimer.current = null
        flushRef.current()
      }
      queued.current = new Map()
      sentBy.current = new Map()
      answeredFrom.current = new Map()
      setOverlay(NO_OVERLAY)
      setForbidden(null)
    }
  }, [scopeKey])

  const disabledReason = readOnly
    ? VIEWED_READ_ONLY_REASON
    : (forbidden ?? (headSha === null ? NO_HEAD_REASON : null))
  const disabledRef = useRef(disabledReason)
  useEffect(() => {
    disabledRef.current = disabledReason
  }, [disabledReason])

  const setViewed = useCallback((path: string, viewed: boolean) => {
    if (disabledRef.current !== null) return
    setOverlay((current) => new Map(current).set(path, viewed))
    queued.current.set(path, viewed)
    if (flushTimer.current !== null) clearTimeout(flushTimer.current)
    flushTimer.current = setTimeout(() => flushRef.current(), FLUSH_DELAY_MS)
  }, [])

  const isViewed = useCallback(
    (path: string) => isFileViewed(path, states, overlay),
    [overlay, states]
  )
  const isStale = useCallback(
    (path: string) => !overlay.has(path) && isStaleViewedState(states?.get(path)),
    [overlay, states]
  )
  const viewedCount = useMemo(
    () => countViewedFiles(paths, states, overlay),
    [overlay, paths, states]
  )
  const refresh = useCallback(() => void refreshRead(), [refreshRead])
  const error = read.error?.message ?? null

  return useMemo(
    () => ({ isViewed, isStale, setViewed, viewedCount, disabledReason, error, refresh }),
    [disabledReason, error, isStale, isViewed, refresh, setViewed, viewedCount]
  )
}
