// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * A review sent whole with one `POST /repos/{owner}/{repo}/pulls/{number}/reviews`:
 * the verdict, the summary and every inline comment together, so nothing is
 * visible to anyone else until it is sent. The comments are pinned to the
 * head the reader saw (`commit_id`), each on its line and side, a range from
 * `start_line` on the same side. Ported from the upstream
 * `buildReviewSubmission`, which carries one line per comment and no commit.
 */
import type {
  PullRequestReviewState,
  PullRequestSubmitReviewInput
} from '@shared/contracts/pullRequestReview'

type GitHubSide = 'LEFT' | 'RIGHT'

export interface GitHubReviewComment {
  readonly path: string
  readonly start_line?: number
  readonly start_side?: GitHubSide
  readonly line: number
  readonly side: GitHubSide
  readonly body: string
}

/** The request body GitHub's REST API takes for a review. */
export interface GitHubReviewRequest {
  readonly commit_id: string
  readonly event: PullRequestSubmitReviewInput['event']
  readonly body: string
  readonly comments: ReadonlyArray<GitHubReviewComment>
}

const STATES: ReadonlySet<string> = new Set([
  'COMMENTED',
  'APPROVED',
  'CHANGES_REQUESTED',
  'PENDING',
  'DISMISSED'
])

/** The reviews of one pull request, relative to the API root; owner and name come from the remote. */
export function pullRequestReviewsPath(
  repository: { readonly owner: string; readonly name: string },
  number: number
): string {
  return `repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/pulls/${number}/reviews`
}

export function buildPullRequestReviewRequest(
  input: Pick<PullRequestSubmitReviewInput, 'headSha' | 'event' | 'body' | 'comments'>
): GitHubReviewRequest {
  return {
    commit_id: input.headSha,
    event: input.event,
    body: input.body,
    comments: input.comments.map((comment) => {
      const side: GitHubSide = comment.side === 'left' ? 'LEFT' : 'RIGHT'
      // GitHub takes a range only when it spans more than one line.
      const range =
        comment.startLine !== undefined && comment.startLine < comment.line
          ? { start_line: comment.startLine, start_side: side }
          : {}
      return { path: comment.path, ...range, line: comment.line, side, body: comment.body }
    })
  }
}

/** The review GitHub answered with: its state, or null for a state it did not name; null when not a review. */
export function decodePullRequestReviewAnswer(
  body: string
): { readonly state: PullRequestReviewState | null } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const { id, state } = parsed as Record<string, unknown>
  if (typeof id !== 'number') return null
  return {
    state: typeof state === 'string' && STATES.has(state) ? (state as PullRequestReviewState) : null
  }
}
