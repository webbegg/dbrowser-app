/**
 * The review conversations of the pull request on screen, read the way the
 * diff and the viewed marks are (`pullRequestReadStore`), with the writes
 * that answer them: a reply, resolve and reopen. Every write reads the
 * conversations again afterwards, since part of it may have landed even when
 * it failed. A write GitHub refuses for the token turns the conversations
 * read-only for that pull request, with what to change in Settings; a review
 * refused the same way (`usePullRequestReview`) latches the same state.
 *
 * Reply drafts and which resolved conversations the reader opened are kept
 * per pull request outside React state, so a card the diff viewer unmounts
 * while scrolled away comes back as the reader left it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { DesktopBridge } from '@shared/contracts'
import type {
  PullRequestReplyToReviewThreadInput,
  PullRequestReviewThread,
  PullRequestReviewThreadError,
  PullRequestReviewThreadsResponse,
  PullRequestReviewThreadWriteResponse,
  PullRequestSetReviewThreadResolvedInput
} from '@shared/contracts/pullRequestReviewThreads'
import { ipcErrorMessage } from '@renderer/projectsStore'
import {
  createPullRequestReadStore,
  pullRequestReadKey,
  usePullRequestRead,
  type PullRequestReadEntry,
  type PullRequestReadRef,
  type PullRequestReadStore
} from './pullRequestReadStore'

type ReviewThreadsBridge = Pick<
  DesktopBridge,
  | 'getPullRequestReviewThreads'
  | 'replyToPullRequestReviewThread'
  | 'setPullRequestReviewThreadResolved'
>

export const REVIEW_THREADS_READ_ONLY_MESSAGE =
  'This token can’t write to pull requests. Give it “Pull requests: Read and write” in Settings → Source control.'
const DESKTOP_ONLY = 'Pull requests are only available in the desktop app.'

interface PullRequestReviewThreadsEntry extends PullRequestReadEntry<PullRequestReviewThreadError> {
  readonly threads: ReadonlyArray<PullRequestReviewThread> | null
  readonly truncated: boolean
}

const EMPTY_ENTRY: PullRequestReviewThreadsEntry = {
  threads: null,
  truncated: false,
  fetchedAt: null,
  error: null,
  loading: false,
  refreshing: false
}

const NO_THREADS: ReadonlyArray<PullRequestReviewThread> = []

export function createPullRequestReviewThreadsStore(
  readBridge: () => Partial<ReviewThreadsBridge> | undefined
): PullRequestReadStore<PullRequestReviewThreadsEntry> {
  return createPullRequestReadStore<
    PullRequestReviewThreadError,
    PullRequestReviewThreadsResponse,
    PullRequestReviewThreadsEntry
  >({
    maxEntries: 20,
    empty: EMPTY_ENTRY,
    hasAnswer: (entry) => entry.threads !== null,
    request: (input) => readBridge()?.getPullRequestReviewThreads?.(input),
    answer: (response) => ({
      threads: response.threads.threads,
      truncated: response.threads.truncated
    }),
    failed: (message) => ({ kind: 'failed', message }),
    logLabel: 'Could not read the review conversations.'
  })
}

function readWindowBridge(): Partial<ReviewThreadsBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestReviewThreadsStore =
  createPullRequestReviewThreadsStore(readWindowBridge)

export interface ReviewThreadsSend {
  readonly reply: (
    input: PullRequestReplyToReviewThreadInput
  ) => Promise<PullRequestReviewThreadWriteResponse>
  readonly setResolved: (
    input: PullRequestSetReviewThreadResolvedInput
  ) => Promise<PullRequestReviewThreadWriteResponse>
}

const NO_BRIDGE: PullRequestReviewThreadWriteResponse = {
  ok: false,
  error: { kind: 'failed', message: DESKTOP_ONLY }
}

const WINDOW_SEND: ReviewThreadsSend = {
  reply: (input) =>
    readWindowBridge()?.replyToPullRequestReviewThread?.(input) ?? Promise.resolve(NO_BRIDGE),
  setResolved: (input) =>
    readWindowBridge()?.setPullRequestReviewThreadResolved?.(input) ?? Promise.resolve(NO_BRIDGE)
}

export type ReviewThreadActionResult =
  { readonly ok: true } | { readonly ok: false; readonly message: string }

export interface PullRequestReviewThreadsView {
  readonly threads: ReadonlyArray<PullRequestReviewThread>
  /** GitHub had more conversations than were read. */
  readonly truncated: boolean
  readonly loading: boolean
  /** Why the conversations could not be read, when they could not. */
  readonly error: string | null
  /** GitHub refused a write for this token; writes stay off for this pull request. */
  readonly readOnlyReason: string | null
  /** Another write for this pull request (a review) was refused for the token: writes go off. */
  readonly markReadOnly: () => void
  /** Reads the conversations again past main's cache. */
  readonly refresh: () => void
  readonly reply: (threadId: string, body: string) => Promise<ReviewThreadActionResult>
  readonly setResolved: (threadId: string, resolved: boolean) => Promise<ReviewThreadActionResult>
  /** The reply being written in a thread; empty when none. */
  readonly draft: (threadId: string) => string
  readonly setDraft: (threadId: string, text: string) => void
  /** Whether the reader opened (or closed) a thread; undefined when they did neither. */
  readonly isExpanded: (threadId: string) => boolean | undefined
  readonly setExpanded: (threadId: string, expanded: boolean) => void
}

export function usePullRequestReviewThreads(
  ref: PullRequestReadRef,
  options: {
    readonly store?: PullRequestReadStore<PullRequestReviewThreadsEntry>
    readonly send?: ReviewThreadsSend
  } = {}
): PullRequestReviewThreadsView {
  const store = options.store ?? usePullRequestReviewThreadsStore
  const send = options.send ?? WINDOW_SEND
  const read = usePullRequestRead(ref, store, EMPTY_ENTRY)
  const refreshRead = read.refresh
  const { projectId, repository, number } = ref
  const scopeKey = pullRequestReadKey({ projectId, repository, number })
  const scope = useRef(scopeKey)
  const drafts = useRef(new Map<string, string>())
  const expanded = useRef(new Map<string, boolean>())
  const [readOnlyReason, setReadOnlyReason] = useState<string | null>(null)
  const readOnlyRef = useRef<string | null>(null)

  useEffect(() => {
    scope.current = scopeKey
    return () => {
      drafts.current = new Map()
      expanded.current = new Map()
      readOnlyRef.current = null
      setReadOnlyReason(null)
    }
  }, [scopeKey])

  const markReadOnly = useCallback(() => {
    readOnlyRef.current = REVIEW_THREADS_READ_ONLY_MESSAGE
    setReadOnlyReason(REVIEW_THREADS_READ_ONLY_MESSAGE)
  }, [])

  const write = useCallback(
    async (
      threadId: string,
      run: () => Promise<PullRequestReviewThreadWriteResponse>
    ): Promise<ReviewThreadActionResult> => {
      if (readOnlyRef.current !== null) return { ok: false, message: readOnlyRef.current }
      const sentFrom = scope.current
      const sentDrafts = drafts.current
      let response: PullRequestReviewThreadWriteResponse
      try {
        response = await run()
      } catch (cause) {
        response = { ok: false, error: { kind: 'failed', message: ipcErrorMessage(cause) } }
      }
      // Part of a failed write may have landed: either way, show what GitHub holds now, from a
      // read of its own: one already in flight may have started before the write.
      void store.getState().reread({ projectId, repository, number })
      if (response.ok) {
        sentDrafts.delete(threadId)
        return { ok: true }
      }
      if (response.error.kind === 'forbidden') {
        if (scope.current === sentFrom) markReadOnly()
        return { ok: false, message: REVIEW_THREADS_READ_ONLY_MESSAGE }
      }
      return { ok: false, message: response.error.message }
    },
    [markReadOnly, number, projectId, repository, store]
  )

  const reply = useCallback(
    (threadId: string, body: string) =>
      write(threadId, () => send.reply({ projectId, repository, number, threadId, body })),
    [number, projectId, repository, send, write]
  )
  const setResolved = useCallback(
    (threadId: string, resolved: boolean) =>
      write(threadId, () =>
        send.setResolved({ projectId, repository, number, threadId, resolved })
      ),
    [number, projectId, repository, send, write]
  )
  const draft = useCallback((threadId: string) => drafts.current.get(threadId) ?? '', [])
  const setDraft = useCallback((threadId: string, text: string) => {
    if (text.length === 0) drafts.current.delete(threadId)
    else drafts.current.set(threadId, text)
  }, [])
  const isExpanded = useCallback((threadId: string) => expanded.current.get(threadId), [])
  const setExpanded = useCallback((threadId: string, open: boolean) => {
    expanded.current.set(threadId, open)
  }, [])
  const refresh = useCallback(() => void refreshRead(), [refreshRead])

  const threads = read.threads ?? NO_THREADS
  const error = read.error?.message ?? null
  return useMemo(
    () => ({
      threads,
      truncated: read.truncated,
      loading: read.loading,
      error,
      readOnlyReason,
      markReadOnly,
      refresh,
      reply,
      setResolved,
      draft,
      setDraft,
      isExpanded,
      setExpanded
    }),
    [
      draft,
      error,
      isExpanded,
      read.loading,
      read.truncated,
      readOnlyReason,
      markReadOnly,
      refresh,
      reply,
      setDraft,
      setExpanded,
      setResolved,
      threads
    ]
  )
}
