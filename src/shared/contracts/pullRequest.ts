// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Pull request list contract shared by the main process and the renderer.
 *
 * Ported from the upstream pull request contract (list entry, list input,
 * filters) as plain TypeScript types instead of Effect Schemas. Only GitHub
 * is read for now, so `provider` is the single literal `"github"`; the field
 * stays so later hosts slot in without reshaping a row.
 */

export type PullRequestInvolvement = 'all' | 'reviewing' | 'authored'

export type PullRequestState = 'open' | 'closed' | 'merged'

/**
 * What a listing asks for: the three states a pull request can be in plus the
 * option to span them.
 */
export type PullRequestListState = 'all' | 'open' | 'closed' | 'merged'

/** Where a review stands overall, as GitHub summarises it. */
export type PullRequestReviewDecision = 'approved' | 'changes-requested' | 'review-required'

/** The one-glyph summary of a pull request's checks, as its list row wears it. */
export type PullRequestChecksState = 'passing' | 'failing' | 'pending'

export type PullRequestMergeability = 'mergeable' | 'conflicting' | 'unknown'

/**
 * GitHub's merge state status, lowercased: whether the pull request can merge
 * now, given its checks, reviews, branch protection and conflicts. `unknown`
 * while GitHub is still computing it (or it did not say).
 */
export type PullRequestMergeStateStatus =
  'clean' | 'unstable' | 'has_hooks' | 'blocked' | 'behind' | 'dirty' | 'draft' | 'unknown'

export type PullRequestProviderKind = 'github'

/** One qualifier's value is at most this long, since it is written into a host search. */
export const PULL_REQUEST_QUALIFIER_MAX_LENGTH = 200
/** A qualifier carries at most this many values, and a filter at most this many groups. */
export const PULL_REQUEST_QUALIFIER_MAX_VALUES = 10
/** The free text sent to the host is bounded the same way. */
export const PULL_REQUEST_QUERY_MAX_LENGTH = 200

/**
 * Narrowings beyond state and involvement, each absent by default — an absent
 * field filters nothing.
 */
export interface PullRequestListFilters {
  readonly draft?: 'only' | 'hide'
  readonly review?: 'approved' | 'changes-requested' | 'review-required' | 'none'
  readonly checks?: 'passing' | 'failing'
  /**
   * Labels as GitHub's own search reads them: each group is one `label:`
   * qualifier, a row must satisfy every group, and a group holding several
   * names is satisfied by any one of them.
   */
  readonly labels?: ReadonlyArray<ReadonlyArray<string>>
  readonly excludedLabels?: ReadonlyArray<string>
  /** One login, as `author:` names it (`me` / `@me` is the signed-in account). */
  readonly author?: string
}

export interface PullRequestActor {
  readonly login: string
  readonly name: string | null
  /** Null where the host does not report one, which is what the initials fall back to. */
  readonly avatarUrl: string | null
}

export interface PullRequestLabel {
  readonly name: string
  readonly color: string | null
}

export interface PullRequestListEntry {
  readonly provider: PullRequestProviderKind
  /** The host below which `repository` is addressed (`github.com`). */
  readonly host: string
  /** The first workspace project whose remote names this repository. */
  readonly projectId: string
  readonly projectTitle: string
  /** `owner/name`, as the host spells it. */
  readonly repository: string
  readonly number: number
  readonly title: string
  readonly url: string
  readonly author: PullRequestActor | null
  readonly headBranch: string
  readonly baseBranch: string
  readonly state: PullRequestState
  readonly isDraft: boolean
  readonly mergeability: PullRequestMergeability
  /** Zero where the host did not count them; the row then draws no stat. */
  readonly additions: number
  readonly deletions: number
  readonly createdAt: string
  readonly updatedAt: string
  /** Someone asked the signed-in account (not a team) for a review. */
  readonly viewerReviewRequested: boolean
  readonly labels: ReadonlyArray<PullRequestLabel>
  /** Absent where the host does not summarise its reviews. */
  readonly reviewDecision?: PullRequestReviewDecision
  /** Absent where the host reports no check rollup, or the pull request has no checks. */
  readonly checksState?: PullRequestChecksState
}

/**
 * `author:me` names whoever is signed in to the host being read, GitHub's
 * `@me` spelled either way. Null viewer where the host has not said who the
 * reader is; the filter then stands as typed.
 */
export function resolvePullRequestAuthorFilter(
  author: string,
  viewer: string | null | undefined
): string {
  const trimmed = author.trim()
  if (!/^@?me$/i.test(trimmed)) return trimmed
  return viewer === null || viewer === undefined || viewer.trim().length === 0 ? trimmed : viewer
}
