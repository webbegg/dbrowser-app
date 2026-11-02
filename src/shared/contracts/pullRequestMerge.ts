/**
 * Merging a pull request from the right panel's header. Squash only: the
 * renderer names the pull request and the head it showed, and main merges
 * exactly that head with the reader's token (GitHub refuses a head that
 * moved since). Answers follow the `{ ok: true, … } | { ok: false, error }`
 * convention; GitHub's own reason for a refusal (branch protection, a
 * conflict, a head that moved) is kept in `message`.
 */
import { decodePullRequestDetailInput, type PullRequestDetailInput } from './pullRequestDetail'
import type { PullRequestReviewThreadError } from './pullRequestReviewThreads'

export interface PullRequestMergeInput {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  /** The head commit the reader saw; GitHub merges only while the head is still this one. */
  readonly headSha: string
}

export type PullRequestMergeError =
  | PullRequestReviewThreadError
  | {
      /** GitHub refused the merge for a reason of its own (branch protection, conflicts, a moved head), named in `message`. */
      readonly kind: 'refused'
      readonly message: string
    }

export type PullRequestMergeResponse =
  | {
      readonly ok: true
      /** The squash commit on the base branch, when GitHub named it. */
      readonly sha: string | null
    }
  | { readonly ok: false; readonly error: PullRequestMergeError }

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A merge as the renderer sent it, checked field by field; anything else is dropped. */
export function decodePullRequestMergeInput(value: unknown): PullRequestMergeInput {
  if (!isRecord(value)) throw new TypeError('Invalid merge input')
  const target: Pick<PullRequestDetailInput, 'projectId' | 'repository' | 'number'> =
    decodePullRequestDetailInput({
      projectId: value.projectId,
      repository: value.repository,
      number: value.number
    })
  const { headSha } = value
  if (typeof headSha !== 'string' || !COMMIT_SHA.test(headSha)) {
    throw new TypeError('Invalid pull request head')
  }
  return {
    projectId: target.projectId,
    repository: target.repository,
    number: target.number,
    headSha
  }
}
