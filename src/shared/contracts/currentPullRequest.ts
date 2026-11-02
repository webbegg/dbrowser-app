/**
 * The pull request of a project's current branch, for the right panel's
 * header. The renderer names a project only; main reads the checked-out
 * branch with git, resolves the project's GitHub repository, and finds the
 * pull request whose head is that branch (see `PullRequestService`'s
 * `pullRequestForBranch`), read in full like the detail view reads it.
 *
 * Answers follow the `{ ok: true, … } | { ok: false, error }` convention.
 * Both sides carry the branch (null when HEAD is detached or unknown), so the
 * header can name it whatever else failed. Every failure the header explains
 * (not a repository, no GitHub remote, not signed in) is a typed error.
 */
import type { PullRequestDetail } from './pullRequestDetail'
import type { PullRequestListErrorKind } from './pullRequestList'

export const MAX_CURRENT_PULL_REQUEST_PROJECT_ID_LENGTH = 256

export interface CurrentPullRequestInput {
  readonly projectId: string
  /** Skip the short caches (branch remote and GitHub answers) and ask again. */
  readonly refresh?: boolean
}

export type CurrentPullRequestErrorKind =
  | 'project_not_found'
  | 'not_a_repository'
  | 'no_github_remote'
  | 'git_unavailable'
  | 'timeout'
  | PullRequestListErrorKind

export interface CurrentPullRequestError {
  readonly kind: CurrentPullRequestErrorKind
  readonly message: string
  /** ISO time a rate limit resets, when GitHub said. */
  readonly retryAt?: string
}

/** The pull request a branch has on GitHub, as `PullRequestService.pullRequestForBranch` answers. */
export type PullRequestForBranchResponse =
  | {
      readonly ok: true
      /** `owner/name` the project's remote names. */
      readonly repository: string
      /** Null when the branch has no pull request. */
      readonly pullRequest: PullRequestDetail | null
      readonly fetchedAt: string
    }
  | { readonly ok: false; readonly error: CurrentPullRequestError }

export type CurrentPullRequestResponse =
  | {
      readonly ok: true
      /** The checked-out branch; null when HEAD is detached (nothing is looked up then). */
      readonly branch: string | null
      /** `owner/name`; null when nothing was looked up. */
      readonly repository: string | null
      readonly pullRequest: PullRequestDetail | null
      readonly fetchedAt: string
    }
  | {
      readonly ok: false
      /** The checked-out branch when it was read before the failure. */
      readonly branch: string | null
      readonly error: CurrentPullRequestError
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The renderer's input, reduced to the project id and the refresh flag; anything else is dropped. */
export function decodeCurrentPullRequestInput(value: unknown): CurrentPullRequestInput | null {
  if (!isRecord(value)) return null
  const { projectId, refresh } = value
  if (
    typeof projectId !== 'string' ||
    projectId.length === 0 ||
    projectId.length > MAX_CURRENT_PULL_REQUEST_PROJECT_ID_LENGTH
  ) {
    return null
  }
  if (refresh !== undefined && typeof refresh !== 'boolean') return null
  return { projectId, ...(refresh === true ? { refresh } : {}) }
}
