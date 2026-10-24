// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The review threads of a pull request: conversations pinned to a line of its
 * diff, and the requests that reply to one, resolve it or open it again. Main
 * reads and writes them with the reader's token; the renderer only ever sees
 * these shapes, and every request it sends is decoded here first.
 *
 * The thread and comment shapes follow the upstream contract, without
 * reactions, edits or comment paging, which this app does not offer.
 */
import type { PullRequestActor } from './pullRequest'
import {
  decodePullRequestDetailInput,
  type PullRequestDetailError,
  type PullRequestDetailInput
} from './pullRequestDetail'

/** Which side of the diff a thread is on: `left` the old lines, `right` the new ones. */
export type PullRequestDiffSide = 'left' | 'right'

export interface PullRequestReviewThreadComment {
  readonly id: string
  /** Null for a deleted account. */
  readonly author: PullRequestActor | null
  /** Markdown, as written. */
  readonly body: string
  readonly createdAt: string
  /** The comment on GitHub. */
  readonly url: string | null
}

export interface PullRequestReviewThread {
  /** GraphQL node id, which replies and resolving address. */
  readonly id: string
  readonly path: string
  /**
   * The line in the current diff; null once the line has left it, which
   * GitHub reports as outdated. Such a thread is listed rather than pinned.
   */
  readonly line: number | null
  /** The first line of a thread on a range of lines; null for one line. */
  readonly startLine: number | null
  /** The line the thread was written against, which stays when it is outdated. */
  readonly originalLine: number | null
  readonly side: PullRequestDiffSide
  readonly isResolved: boolean
  readonly isOutdated: boolean
  readonly viewerCanReply: boolean
  readonly viewerCanResolve: boolean
  readonly viewerCanUnresolve: boolean
  /** The first comments, oldest first. */
  readonly comments: ReadonlyArray<PullRequestReviewThreadComment>
  /** How many comments GitHub says the thread holds, read or not. */
  readonly commentCount: number
}

/** The same question as the detail: a project, the repository its remote names, a number. */
export type PullRequestReviewThreadsInput = PullRequestDetailInput

export interface PullRequestReviewThreads {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  readonly threads: ReadonlyArray<PullRequestReviewThread>
  /** GitHub had more threads than were read, so some are missing. */
  readonly truncated: boolean
}

export type PullRequestReviewThreadError =
  | PullRequestDetailError
  | {
      /** The token may read the pull request but not write to it. */
      readonly kind: 'forbidden'
      readonly message: string
    }

export type PullRequestReviewThreadsResponse =
  | { readonly ok: true; readonly threads: PullRequestReviewThreads; readonly fetchedAt: string }
  | { readonly ok: false; readonly error: PullRequestReviewThreadError }

/** A reply to one thread of a pull request. */
export interface PullRequestReplyToReviewThreadInput {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  readonly threadId: string
  /** Markdown; not blank. */
  readonly body: string
}

/** Resolves a thread, or opens it again. */
export interface PullRequestSetReviewThreadResolvedInput {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  readonly threadId: string
  readonly resolved: boolean
}

export type PullRequestReviewThreadWriteResponse =
  { readonly ok: true } | { readonly ok: false; readonly error: PullRequestReviewThreadError }

/** GitHub's own ceiling on a comment body. */
export const PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH = 65_536

/** GitHub node ids are short base64url-like words (`PRRT_kwDO…`). */
const NODE_ID = /^[A-Za-z0-9_=-]{1,200}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The project, repository and number of a write, checked like a read's. */
function decodeTarget(value: Record<string, unknown>): Pick<
  PullRequestDetailInput,
  'projectId' | 'repository' | 'number'
> & {
  readonly threadId: string
} {
  const { projectId, repository, number } = decodePullRequestDetailInput({
    projectId: value.projectId,
    repository: value.repository,
    number: value.number
  })
  const { threadId } = value
  if (typeof threadId !== 'string' || !NODE_ID.test(threadId)) {
    throw new TypeError('Invalid review thread')
  }
  return { projectId, repository, number, threadId }
}

/** A reply as the renderer sent it, checked field by field; anything else is dropped. */
export function decodePullRequestReplyToReviewThreadInput(
  value: unknown
): PullRequestReplyToReviewThreadInput {
  if (!isRecord(value)) throw new TypeError('Invalid review thread reply input')
  const target = decodeTarget(value)
  const { body } = value
  if (
    typeof body !== 'string' ||
    body.trim().length === 0 ||
    body.length > PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH
  ) {
    throw new TypeError('Invalid review thread reply')
  }
  return { ...target, body }
}

/** A resolve or unresolve as the renderer sent it, checked field by field. */
export function decodePullRequestSetReviewThreadResolvedInput(
  value: unknown
): PullRequestSetReviewThreadResolvedInput {
  if (!isRecord(value)) throw new TypeError('Invalid review thread input')
  const target = decodeTarget(value)
  if (typeof value.resolved !== 'boolean') throw new TypeError('Invalid review thread state')
  return { ...target, resolved: value.resolved }
}
