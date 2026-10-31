// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The review being written for the pull request on screen: pending inline
 * comments, the comment being written, a summary, and the one request that
 * sends them all with a verdict. Nothing reaches GitHub until then, so a
 * draft lives only in this window's memory, per pull request (never saved),
 * and outlives a switch between the detail's tabs. Main is told which
 * workspace holds an unsent review, and a workspace switch closes it
 * (`connectPullRequestReview`).
 *
 * Pending comments are written against one head: when the diff on screen
 * moves to a new head their lines may no longer mean the same code, so they
 * are dropped and the reader is told how many. A review GitHub refuses for
 * the token turns the conversations read-only (`usePullRequestReviewThreads`),
 * the one read-only state the Code tab shows. After a review, sent or not
 * (part of it may have landed), the conversations and the detail are read
 * again.
 *
 * Ported from the upstream `pullRequestReviewStore`, with a range per comment
 * and the head the comments were written on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import {
  pullRequestSubmitReviewRefusal,
  type PullRequestReviewDraftComment,
  type PullRequestReviewEvent,
  type PullRequestSubmitReviewInput,
  type PullRequestSubmitReviewResponse
} from '@shared/contracts/pullRequestReview'
import type { PullRequestDiffSide } from '@shared/contracts/pullRequestReviewThreads'
import { ipcErrorMessage } from '@renderer/projectsStore'
import {
  isPullRequestReadKeyOf,
  pullRequestReadKey,
  pullRequestReadKeyProject,
  type PullRequestReadRef
} from './pullRequestReadStore'
import { usePullRequestDetailStore } from './usePullRequestDetail'
import {
  REVIEW_THREADS_READ_ONLY_MESSAGE,
  usePullRequestReviewThreadsStore,
  type PullRequestReviewThreadsView
} from './usePullRequestReviewThreads'

/** A line, or a range on one side, that a comment is written on. */
export interface ReviewCommentAnchor {
  readonly path: string
  readonly side: PullRequestDiffSide
  readonly line: number
  readonly startLine?: number
}

export type PendingReviewComment = PullRequestReviewDraftComment & { readonly id: string }

interface ReviewDraft {
  /** The head the pending comments were written against; null until a diff is shown. */
  readonly headSha: string | null
  readonly comments: ReadonlyArray<PendingReviewComment>
  readonly body: string
  /** Where the comment being written goes; null when none is open. */
  readonly composer: ReviewCommentAnchor | null
  /** Pending comments dropped because the head moved, until the reader dismisses the notice. */
  readonly discarded: number
}

const EMPTY_DRAFT: ReviewDraft = {
  headSha: null,
  comments: [],
  body: '',
  composer: null,
  discarded: 0
}

interface PullRequestReviewState {
  readonly drafts: Readonly<Record<string, ReviewDraft>>
  readonly update: (key: string, change: (draft: ReviewDraft) => ReviewDraft) => void
  /**
   * The text of the comment being written, and of pending comments being
   * edited, kept outside the state: a keystroke redraws nothing but its box.
   */
  readonly texts: Map<string, string>
}

export type PullRequestReviewStore = UseBoundStore<StoreApi<PullRequestReviewState>>

export function createPullRequestReviewStore(): PullRequestReviewStore {
  return create<PullRequestReviewState>()((set) => ({
    drafts: {},
    texts: new Map(),
    update: (key, change) =>
      set((state) => {
        const current = state.drafts[key] ?? EMPTY_DRAFT
        const next = change(current)
        return next === current ? state : { drafts: { ...state.drafts, [key]: next } }
      })
  }))
}

export const usePullRequestReviewStore = createPullRequestReviewStore()

type ReviewWorkspaceBridge = Pick<
  DesktopBridge,
  'reportWorkspaceReview' | 'onWorkspaceReviewClosed'
>

/** Whether a draft holds something not sent yet: pending comments, a summary or an open box. */
function isUnsent(draft: ReviewDraft): boolean {
  return draft.comments.length > 0 || draft.body.trim().length > 0 || draft.composer !== null
}

/** The workspace with an unsent draft; null for none. */
function unsentWorkspace(drafts: Readonly<Record<string, ReviewDraft>>): string | null {
  for (const [key, draft] of Object.entries(drafts)) {
    if (isUnsent(draft)) return pullRequestReadKeyProject(key)
  }
  return null
}

/**
 * Connects the review drafts to main, which owns the switch: every change of
 * the workspace with an unsent review is reported (so a switch lists the
 * review as closing), and a review main closes (its `prReview` teardown) has
 * every draft and half-written text of that workspace dropped. Returns the
 * disconnect.
 */
export function connectPullRequestReview(
  store: PullRequestReviewStore,
  bridge: ReviewWorkspaceBridge
): () => void {
  let reported = unsentWorkspace(store.getState().drafts)
  bridge.reportWorkspaceReview(reported)
  const unsubscribeStore = store.subscribe((state) => {
    const next = unsentWorkspace(state.drafts)
    if (next === reported) return
    reported = next
    bridge.reportWorkspaceReview(next)
  })
  const unsubscribeClosed = bridge.onWorkspaceReviewClosed((projectId) => {
    const { drafts, texts } = store.getState()
    for (const key of [...texts.keys()]) {
      if (isPullRequestReadKeyOf(key, projectId)) texts.delete(key)
    }
    const kept = Object.fromEntries(
      Object.entries(drafts).filter(([key]) => !isPullRequestReadKeyOf(key, projectId))
    )
    store.setState({ drafts: kept })
  })
  return () => {
    unsubscribeStore()
    unsubscribeClosed()
  }
}

/** Connects this window's review drafts to main while mounted (the app root). */
export function usePullRequestReviewConnection(): void {
  useEffect(() => {
    const bridge = readWindowBridge()
    if (!bridge?.reportWorkspaceReview || !bridge.onWorkspaceReviewClosed) return undefined
    return connectPullRequestReview(usePullRequestReviewStore, {
      reportWorkspaceReview: bridge.reportWorkspaceReview,
      onWorkspaceReviewClosed: bridge.onWorkspaceReviewClosed
    })
  }, [])
}

/** A counter, so two identical comments on one line keep apart. */
let pendingSequence = 0
function nextPendingId(): string {
  pendingSequence += 1
  return `pending-review-comment-${pendingSequence}`
}

type ReviewBridge = Pick<
  DesktopBridge,
  'submitPullRequestReview' | 'reportWorkspaceReview' | 'onWorkspaceReviewClosed'
>
export type ReviewSend = (
  input: PullRequestSubmitReviewInput
) => Promise<PullRequestSubmitReviewResponse>

const DESKTOP_ONLY = 'Pull requests are only available in the desktop app.'
const NO_HEAD_MESSAGE = 'The head commit of these changes is unknown. Refresh to review them.'

function readWindowBridge(): Partial<ReviewBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

const WINDOW_SEND: ReviewSend = (input) =>
  readWindowBridge()?.submitPullRequestReview?.(input) ??
  Promise.resolve({ ok: false, error: { kind: 'failed', message: DESKTOP_ONLY } })

/** A read store that can be read again after a write. */
interface Rereadable {
  readonly getState: () => { readonly reread: (ref: PullRequestReadRef) => Promise<void> }
}

export type ReviewActionResult =
  { readonly ok: true } | { readonly ok: false; readonly message: string }

export interface PullRequestReviewView {
  readonly comments: ReadonlyArray<PendingReviewComment>
  readonly body: string
  readonly composer: ReviewCommentAnchor | null
  /** How many pending comments were dropped when the head moved; 0 once dismissed. */
  readonly discarded: number
  readonly dismissDiscarded: () => void
  /** Why lines cannot be commented on right now; null when they can. */
  readonly commentDisabledReason: string | null
  /** The verdict being sent; null when none is. */
  readonly sending: PullRequestReviewEvent | null
  /** Why the last review was not sent; null otherwise. */
  readonly error: string | null
  readonly startComment: (anchor: ReviewCommentAnchor) => void
  readonly cancelComment: () => void
  /** Adds the open comment as pending with `body`; nothing for a blank one. */
  readonly addComment: (body: string) => void
  readonly updateComment: (id: string, body: string) => void
  readonly removeComment: (id: string) => void
  readonly setBody: (body: string) => void
  /** The text being written in a box (`composer`, or a pending comment's id). */
  readonly text: (box: string) => string
  readonly setText: (box: string, text: string) => void
  readonly submit: (event: PullRequestReviewEvent) => Promise<ReviewActionResult>
}

export const REVIEW_COMPOSER_BOX = 'composer'

export function usePullRequestReview(
  ref: PullRequestReadRef,
  options: {
    /** The head of the diff on screen; null before it is read. */
    readonly headSha: string | null
    readonly threads: Pick<PullRequestReviewThreadsView, 'readOnlyReason' | 'markReadOnly'>
    readonly store?: PullRequestReviewStore
    readonly send?: ReviewSend
    readonly threadsStore?: Rereadable
    readonly detailStore?: Rereadable
  }
): PullRequestReviewView {
  const store = options.store ?? usePullRequestReviewStore
  const send = options.send ?? WINDOW_SEND
  const threadsStore = options.threadsStore ?? usePullRequestReviewThreadsStore
  const detailStore = options.detailStore ?? usePullRequestDetailStore
  const { headSha } = options
  const { readOnlyReason, markReadOnly } = options.threads
  const { projectId, repository, number } = ref
  const key = pullRequestReadKey({ projectId, repository, number })
  const draft = store((state) => state.drafts[key]) ?? EMPTY_DRAFT
  const update = store((state) => state.update)
  const [sending, setSending] = useState<PullRequestReviewEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const scope = useRef(key)

  useEffect(() => {
    scope.current = key
    return () => {
      setSending(null)
      setError(null)
    }
  }, [key])

  // Comments written on an older head may sit on lines that now hold other code.
  useEffect(() => {
    if (headSha === null) return
    const current = store.getState().drafts[key] ?? EMPTY_DRAFT
    if (current.headSha !== null && current.headSha !== headSha) {
      store.getState().texts.delete(`${key}:${REVIEW_COMPOSER_BOX}`)
    }
    update(key, (current) => {
      if (current.headSha === headSha) return current
      if (current.headSha === null) return { ...current, headSha }
      return {
        ...current,
        headSha,
        comments: [],
        composer: null,
        discarded: current.discarded + current.comments.length
      }
    })
  }, [headSha, key, store, update])

  const texts = store.getState().texts
  const text = useCallback((box: string) => texts.get(`${key}:${box}`) ?? '', [key, texts])
  const setText = useCallback(
    (box: string, value: string) => {
      if (value.length === 0) texts.delete(`${key}:${box}`)
      else texts.set(`${key}:${box}`, value)
    },
    [key, texts]
  )

  const startComment = useCallback(
    (anchor: ReviewCommentAnchor) => {
      texts.delete(`${key}:${REVIEW_COMPOSER_BOX}`)
      update(key, (current) => ({ ...current, composer: anchor }))
    },
    [key, texts, update]
  )
  const cancelComment = useCallback(() => {
    texts.delete(`${key}:${REVIEW_COMPOSER_BOX}`)
    update(key, (current) => ({ ...current, composer: null }))
  }, [key, texts, update])
  const addComment = useCallback(
    (body: string) => {
      if (body.trim().length === 0) return
      texts.delete(`${key}:${REVIEW_COMPOSER_BOX}`)
      update(key, (current) => {
        if (current.composer === null) return current
        const { path, side, line, startLine } = current.composer
        const comment: PendingReviewComment = {
          id: nextPendingId(),
          path,
          side,
          line,
          ...(startLine === undefined ? {} : { startLine }),
          body
        }
        return { ...current, composer: null, comments: [...current.comments, comment] }
      })
    },
    [key, texts, update]
  )
  const updateComment = useCallback(
    (id: string, body: string) => {
      if (body.trim().length === 0) return
      texts.delete(`${key}:${id}`)
      update(key, (current) => ({
        ...current,
        comments: current.comments.map((comment) =>
          comment.id === id ? { ...comment, body } : comment
        )
      }))
    },
    [key, texts, update]
  )
  const removeComment = useCallback(
    (id: string) => {
      texts.delete(`${key}:${id}`)
      update(key, (current) => ({
        ...current,
        comments: current.comments.filter((comment) => comment.id !== id)
      }))
    },
    [key, texts, update]
  )
  const setBody = useCallback(
    (body: string) => update(key, (current) => ({ ...current, body })),
    [key, update]
  )
  const dismissDiscarded = useCallback(
    () => update(key, (current) => ({ ...current, discarded: 0 })),
    [key, update]
  )

  const submit = useCallback(
    async (event: PullRequestReviewEvent): Promise<ReviewActionResult> => {
      if (readOnlyReason !== null) return { ok: false, message: readOnlyReason }
      const current = store.getState().drafts[key] ?? EMPTY_DRAFT
      const refusal =
        current.headSha === null
          ? NO_HEAD_MESSAGE
          : pullRequestSubmitReviewRefusal({
              event,
              body: current.body,
              comments: current.comments
            })
      if (refusal !== null || current.headSha === null) {
        setError(refusal)
        return { ok: false, message: refusal ?? NO_HEAD_MESSAGE }
      }
      const sentFrom = key
      const sentIds = new Set(current.comments.map((comment) => comment.id))
      setSending(event)
      setError(null)
      let response: PullRequestSubmitReviewResponse
      try {
        response = await send({
          projectId,
          repository,
          number,
          headSha: current.headSha,
          event,
          body: current.body,
          comments: current.comments.map(({ path, line, side, startLine, body }) => ({
            path,
            line,
            side,
            ...(startLine === undefined ? {} : { startLine }),
            body
          }))
        })
      } catch (cause) {
        response = { ok: false, error: { kind: 'failed', message: ipcErrorMessage(cause) } }
      }
      // Part of a failed review may have landed: either way, show what GitHub holds now, from
      // reads of their own, since one already in flight may have started before the review.
      void threadsStore.getState().reread({ projectId, repository, number })
      void detailStore.getState().reread({ projectId, repository, number })
      const here = scope.current === sentFrom
      if (here) setSending(null)
      if (response.ok) {
        // Comments added while it was sending, or a summary changed meanwhile, are new work.
        update(sentFrom, (latest) => ({
          ...latest,
          comments: latest.comments.filter((comment) => !sentIds.has(comment.id)),
          body: latest.body === current.body ? '' : latest.body
        }))
        return { ok: true }
      }
      if (response.error.kind === 'forbidden') {
        if (here) markReadOnly()
        return { ok: false, message: REVIEW_THREADS_READ_ONLY_MESSAGE }
      }
      if (here) setError(response.error.message)
      return { ok: false, message: response.error.message }
    },
    [
      detailStore,
      key,
      markReadOnly,
      number,
      projectId,
      readOnlyReason,
      repository,
      send,
      store,
      threadsStore,
      update
    ]
  )

  const commentDisabledReason =
    readOnlyReason ?? (headSha === null || draft.headSha !== headSha ? NO_HEAD_MESSAGE : null)

  return useMemo(
    () => ({
      comments: draft.comments,
      body: draft.body,
      composer: draft.composer,
      discarded: draft.discarded,
      dismissDiscarded,
      commentDisabledReason,
      sending,
      error,
      startComment,
      cancelComment,
      addComment,
      updateComment,
      removeComment,
      setBody,
      text,
      setText,
      submit
    }),
    [
      addComment,
      cancelComment,
      commentDisabledReason,
      dismissDiscarded,
      draft.body,
      draft.comments,
      draft.composer,
      draft.discarded,
      error,
      removeComment,
      sending,
      setBody,
      setText,
      startComment,
      submit,
      text,
      updateComment
    ]
  )
}
