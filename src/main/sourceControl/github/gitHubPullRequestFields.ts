// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Plain guards that turn GitHub's GraphQL pull request fields into the
 * contract's values, shared by the list search and the detail read. Ported
 * from the upstream JSON module's row mapping, with Effect Schema decoding
 * rewritten as guards: a field that does not decode falls back to a neutral
 * value instead of failing the whole answer.
 */
import type {
  PullRequestActor,
  PullRequestChecksState,
  PullRequestLabel,
  PullRequestMergeability,
  PullRequestMergeStateStatus,
  PullRequestReviewDecision,
  PullRequestState
} from '@shared/contracts/pullRequest'

export type Raw = Record<string, unknown>

export function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function trimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 ? text : null
}

export function nodesOf(value: unknown): unknown[] {
  return isRecord(value) && Array.isArray(value.nodes) ? value.nodes : []
}

export function toActor(raw: unknown): PullRequestActor | null {
  if (!isRecord(raw)) return null
  const login = trimmed(raw.login)
  return login === null
    ? null
    : { login, name: trimmed(raw.name), avatarUrl: trimmed(raw.avatarUrl) }
}

export function toState(raw: Raw): PullRequestState {
  if (trimmed(raw.mergedAt) !== null) return 'merged'
  const state = typeof raw.state === 'string' ? raw.state.trim().toUpperCase() : ''
  if (state === 'MERGED') return 'merged'
  if (state === 'CLOSED') return 'closed'
  return 'open'
}

export function toMergeability(value: unknown): PullRequestMergeability {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'MERGEABLE':
      return 'mergeable'
    case 'CONFLICTING':
      return 'conflicting'
    default:
      return 'unknown'
  }
}

const MERGE_STATE_STATUSES: ReadonlyArray<PullRequestMergeStateStatus> = [
  'clean',
  'unstable',
  'has_hooks',
  'blocked',
  'behind',
  'dirty',
  'draft',
  'unknown'
]

/** GitHub's `mergeStateStatus`, lowercased; anything it adds later reads as `unknown`. */
export function toMergeStateStatus(value: unknown): PullRequestMergeStateStatus {
  const status = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return MERGE_STATE_STATUSES.find((known) => known === status) ?? 'unknown'
}

export function toReviewDecision(value: unknown): PullRequestReviewDecision | null {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes-requested'
    case 'REVIEW_REQUIRED':
      return 'review-required'
    default:
      return null
  }
}

/**
 * GitHub's own `reviewDecision` counts only reviews that satisfy the branch
 * rules, so an approval from a bot or from anyone without the required
 * permission leaves it empty. When GitHub reports no verdict, the latest
 * review per reviewer decides, changes requested outranking approval.
 */
export function toReviewDecisionWithReviews(
  value: unknown,
  latestReviews: unknown
): PullRequestReviewDecision | null {
  const summarized = toReviewDecision(value)
  if (summarized === 'approved' || summarized === 'changes-requested') return summarized
  const states = new Set(
    nodesOf(latestReviews).map((review) =>
      isRecord(review) && typeof review.state === 'string' ? review.state.trim().toUpperCase() : ''
    )
  )
  if (states.has('CHANGES_REQUESTED')) return 'changes-requested'
  if (states.has('APPROVED')) return 'approved'
  return summarized
}

/** GitHub's one-word rollup (`SUCCESS`, `FAILURE`, `PENDING`, …) as a row's checks glyph. */
export function toChecksState(commits: unknown): PullRequestChecksState | null {
  const [last] = nodesOf(commits).slice(-1)
  const commit = isRecord(last) ? last.commit : null
  const rollup = isRecord(commit) ? commit.statusCheckRollup : null
  const state = isRecord(rollup) ? trimmed(rollup.state)?.toUpperCase() : undefined
  switch (state) {
    case 'SUCCESS':
      return 'passing'
    case 'FAILURE':
    case 'ERROR':
      return 'failing'
    case 'PENDING':
    case 'EXPECTED':
      return 'pending'
    default:
      return null
  }
}

export function toLabels(raw: unknown): ReadonlyArray<PullRequestLabel> {
  return nodesOf(raw).flatMap((label) => {
    if (!isRecord(label)) return []
    const name = trimmed(label.name)
    return name === null ? [] : [{ name, color: trimmed(label.color) }]
  })
}

/** User review requests only; a team slug cannot be compared with the viewer's login. */
export function toReviewRequestLogins(raw: unknown): ReadonlyArray<string> {
  return nodesOf(raw).flatMap((request) => {
    const reviewer = isRecord(request) ? request.requestedReviewer : null
    const login = isRecord(reviewer) ? trimmed(reviewer.login) : null
    return login === null ? [] : [login]
  })
}

export function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
}
