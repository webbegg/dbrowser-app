// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One review of a pull request sent whole: a verdict, an optional summary and
 * the inline comments written beside the diff, in one request, so nothing is
 * visible on GitHub until it is sent. The comments are pinned to the head the
 * reader saw. Main sends it with the reader's token; the renderer only ever
 * sends this shape, decoded here first.
 *
 * Upstream's draft carries one line per comment; this one also carries a
 * range (`startLine` to `line`, on one side), which GitHub takes.
 */
import { decodePullRequestDetailInput, type PullRequestDetailInput } from './pullRequestDetail'
import type { PullRequestDiffSide, PullRequestReviewThreadError } from './pullRequestReviewThreads'

/** GitHub's verdicts, spelled as its REST API takes them. */
export type PullRequestReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'

/** One inline comment of a review, on a line (or a range of lines) of one side of the diff. */
export interface PullRequestReviewDraftComment {
  readonly path: string
  /** The line on `side`: the old file's number on `left`, the new file's on `right`. */
  readonly line: number
  readonly side: PullRequestDiffSide
  /** The first line of a range on the same side; at most `line`. Absent for one line. */
  readonly startLine?: number
  /** Markdown; not blank. */
  readonly body: string
}

export interface PullRequestSubmitReviewInput {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  /** The head commit of the diff on screen; the comments are placed on it. */
  readonly headSha: string
  readonly event: PullRequestReviewEvent
  /** The summary in Markdown; may be empty for an approval or a review with comments. */
  readonly body: string
  readonly comments: ReadonlyArray<PullRequestReviewDraftComment>
}

export type PullRequestSubmitReviewError =
  | PullRequestReviewThreadError
  | {
      /** The pull request moved since the diff on screen was read, so the lines may not match. */
      readonly kind: 'stale'
      readonly message: string
    }
  | {
      /** GitHub refused the review for a reason of its own (a pending review already open, …), named in `message`. */
      readonly kind: 'refused'
      readonly message: string
    }

/** Where the review stands on GitHub once sent. */
export type PullRequestReviewState =
  'COMMENTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'PENDING' | 'DISMISSED'

export type PullRequestSubmitReviewResponse =
  | { readonly ok: true; readonly state: PullRequestReviewState | null }
  | { readonly ok: false; readonly error: PullRequestSubmitReviewError }

/** GitHub's own ceiling on a comment or review body. */
export const PULL_REQUEST_REVIEW_BODY_MAX_LENGTH = 65_536
/** More comments than anyone writes in one sitting; a bound on what one request carries. */
export const PULL_REQUEST_REVIEW_MAX_COMMENTS = 100

const EMPTY_REVIEW_MESSAGE = 'Write a summary or at least one comment to send this review.'
const EVENTS: ReadonlySet<string> = new Set(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'])
const PATH_MAX_LENGTH = 4096
const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isLine(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isBody(value: unknown): value is string {
  return typeof value === 'string' && value.length <= PULL_REQUEST_REVIEW_BODY_MAX_LENGTH
}

function decodeComment(value: unknown): PullRequestReviewDraftComment {
  if (!isRecord(value)) throw new TypeError('Invalid review comment')
  const { path, line, side, startLine, body } = value
  // Not trimmed: a leading or trailing space is a legal part of a file's name.
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    path.length > PATH_MAX_LENGTH ||
    path.includes('\u0000')
  ) {
    throw new TypeError('Invalid review comment path')
  }
  if (!isLine(line)) throw new TypeError('Invalid review comment line')
  if (side !== 'left' && side !== 'right') throw new TypeError('Invalid review comment side')
  if (startLine !== undefined && (!isLine(startLine) || startLine > line)) {
    throw new TypeError('Invalid review comment range')
  }
  if (!isBody(body) || body.trim().length === 0) throw new TypeError('Invalid review comment')
  return { path, line, side, ...(startLine === undefined ? {} : { startLine }), body }
}

/**
 * Why GitHub would refuse the review as it stands: a comment or a change
 * request needs a summary or a comment; an approval may be empty. Null when
 * there is nothing to say.
 */
export function pullRequestSubmitReviewRefusal(
  input: Pick<PullRequestSubmitReviewInput, 'event' | 'body' | 'comments'>
): string | null {
  if (input.event === 'APPROVE') return null
  return input.body.trim().length === 0 && input.comments.length === 0 ? EMPTY_REVIEW_MESSAGE : null
}

/** A review as the renderer sent it, checked field by field; anything else is dropped. */
export function decodePullRequestSubmitReviewInput(value: unknown): PullRequestSubmitReviewInput {
  if (!isRecord(value)) throw new TypeError('Invalid review input')
  const target: Pick<PullRequestDetailInput, 'projectId' | 'repository' | 'number'> =
    decodePullRequestDetailInput({
      projectId: value.projectId,
      repository: value.repository,
      number: value.number
    })
  const { headSha, event, body, comments } = value
  if (typeof headSha !== 'string' || !COMMIT_SHA.test(headSha)) {
    throw new TypeError('Invalid pull request head')
  }
  if (typeof event !== 'string' || !EVENTS.has(event)) throw new TypeError('Invalid review event')
  if (!isBody(body)) throw new TypeError('Invalid review body')
  if (!Array.isArray(comments) || comments.length > PULL_REQUEST_REVIEW_MAX_COMMENTS) {
    throw new TypeError('Invalid review comments')
  }
  const review: PullRequestSubmitReviewInput = {
    projectId: target.projectId,
    repository: target.repository,
    number: target.number,
    headSha,
    event: event as PullRequestReviewEvent,
    body,
    comments: comments.map(decodeComment)
  }
  if (pullRequestSubmitReviewRefusal(review) !== null) throw new TypeError('Empty review')
  return review
}
