/**
 * What the right panel's header shows for a project's current branch: the
 * branch's pull request and its merge status, the branch name alone when it
 * has no pull request, or a plain notice when it cannot have one (not a git
 * repository, no GitHub remote, signed out of GitHub).
 *
 * `pullRequestMergeStatus` is the one derivation from a pull request's
 * detail to its merge status; the Merge button (ticket 06) and the Checks
 * tab reuse it instead of reading GitHub's fields again.
 */
import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import { GIT_READ_ERROR_TITLES } from './gitReadErrors.logic'

/** How often the header reads the branch again while the window is showing. */
export const PULL_REQUEST_HEADER_REFRESH_INTERVAL_MS = 10_000

/**
 * Where a pull request stands on its way to merge. `checking` is GitHub
 * still computing mergeability (a fresh push: it answers UNKNOWN, and `null`
 * over REST, until it has tried the merge), which is none of the others yet.
 * It is kept beyond the spec's eight states because without it that window
 * would read "Ready to merge", tinted green, before GitHub knows whether the
 * branch conflicts.
 */
export type PullRequestMergeStatus =
  | 'ready'
  | 'checks_running'
  | 'checks_failing'
  | 'conflicts'
  | 'blocked'
  | 'draft'
  | 'merged'
  | 'closed'
  | 'checking'

export const PULL_REQUEST_MERGE_STATUS_LABEL: Readonly<Record<PullRequestMergeStatus, string>> = {
  ready: 'Ready to merge',
  checks_running: 'Checks running',
  checks_failing: 'Checks failing',
  conflicts: 'Merge conflicts',
  blocked: 'Blocked',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
  checking: 'Checking mergeability'
}

/**
 * The merge status, most decisive first: a finished pull request, a draft,
 * conflicts, failing then running checks, branch protection, then ready.
 * A failing check counts even while others still run, since it already
 * decides the outcome.
 */
export function pullRequestMergeStatus(
  detail: Pick<
    PullRequestDetail,
    'state' | 'isDraft' | 'mergeability' | 'mergeStateStatus' | 'checks'
  >
): PullRequestMergeStatus {
  if (detail.state === 'merged') return 'merged'
  if (detail.state === 'closed') return 'closed'
  if (detail.isDraft || detail.mergeStateStatus === 'draft') return 'draft'
  if (detail.mergeability === 'conflicting' || detail.mergeStateStatus === 'dirty') {
    return 'conflicts'
  }
  const buckets = detail.checks.items.map((item) => item.bucket)
  if (detail.checks.state === 'failing' || buckets.includes('failing')) return 'checks_failing'
  if (detail.checks.state === 'pending' || buckets.includes('pending')) return 'checks_running'
  if (detail.mergeStateStatus === 'blocked' || detail.mergeStateStatus === 'behind') {
    return 'blocked'
  }
  if (detail.mergeStateStatus === 'unknown' && detail.mergeability !== 'mergeable') {
    return 'checking'
  }
  return 'ready'
}

/** Why the header shows a notice instead of a pull request. */
export type PullRequestHeaderNoticeReason =
  'not_a_repository' | 'no_github_remote' | 'signed_out' | 'error'

export type PullRequestHeaderView =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'pull_request'
      readonly branch: string | null
      readonly pullRequest: PullRequestDetail
      readonly status: PullRequestMergeStatus
    }
  /** `branch` is null on a detached HEAD. */
  | { readonly kind: 'no_pull_request'; readonly branch: string | null }
  | {
      readonly kind: 'notice'
      readonly reason: PullRequestHeaderNoticeReason
      readonly title: string
      readonly branch: string | null
    }

const NOTICE_TITLE: Readonly<Record<Exclude<PullRequestHeaderNoticeReason, 'error'>, string>> = {
  not_a_repository: GIT_READ_ERROR_TITLES.not_a_repository,
  no_github_remote: 'No GitHub remote',
  signed_out: 'Sign in to GitHub to see pull requests'
}

function noticeReason(
  kind: Extract<CurrentPullRequestResponse, { ok: false }>['error']['kind']
): PullRequestHeaderNoticeReason {
  switch (kind) {
    case 'not_a_repository':
    case 'no_github_remote':
      return kind
    case 'auth_required':
    case 'auth_invalid':
      return 'signed_out'
    default:
      return 'error'
  }
}

/** The header for a project's last answer (`currentPullRequestStore`). */
export function pullRequestHeaderView(entry: {
  readonly response: CurrentPullRequestResponse | null
  readonly loadError: string | null
}): PullRequestHeaderView {
  const { response, loadError } = entry
  if (response === null) {
    return loadError === null
      ? { kind: 'loading' }
      : { kind: 'notice', reason: 'error', title: loadError, branch: null }
  }
  if (!response.ok) {
    const reason = noticeReason(response.error.kind)
    return {
      kind: 'notice',
      reason,
      title: reason === 'error' ? response.error.message : NOTICE_TITLE[reason],
      branch: response.branch
    }
  }
  if (response.pullRequest === null) return { kind: 'no_pull_request', branch: response.branch }
  return {
    kind: 'pull_request',
    branch: response.branch,
    pullRequest: response.pullRequest,
    status: pullRequestMergeStatus(response.pullRequest)
  }
}
