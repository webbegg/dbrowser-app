/**
 * One pull request read in full for the detail view: the fields the list row
 * lacks (body, commit SHAs, node id, requested reviewers, every check) plus
 * what the viewer may do with it. Main reads it with the reader's token; the
 * renderer only ever sees this shape.
 */
import type {
  PullRequestActor,
  PullRequestChecksState,
  PullRequestLabel,
  PullRequestMergeability,
  PullRequestMergeStateStatus,
  PullRequestReviewDecision,
  PullRequestState
} from './pullRequest'
import type { PullRequestListError } from './pullRequestList'

/** Which pull request to read: the project names the repository main resolves for it. */
export interface PullRequestDetailInput {
  readonly projectId: string
  /** `owner/name`; must match the project's GitHub remote. */
  readonly repository: string
  readonly number: number
  /** Skip the short cache and ask GitHub again. */
  readonly refresh?: boolean
}

/** Where one check stands, folded from GitHub's run status, conclusion and status state. */
export type PullRequestCheckBucket = 'passing' | 'failing' | 'pending' | 'skipped' | 'neutral'

export interface PullRequestCheck {
  /** A check run (GitHub Actions, apps) or a commit status (older integrations). */
  readonly kind: 'check-run' | 'status'
  readonly name: string
  /** The workflow a run belongs to, so two same-named jobs stay apart. */
  readonly workflow: string | null
  readonly bucket: PullRequestCheckBucket
  readonly description: string | null
  readonly url: string | null
  /** Branch protection requires it. */
  readonly required: boolean
}

export interface PullRequestChecks {
  /** The head commit's rollup; null when it reported no checks. */
  readonly state: PullRequestChecksState | null
  readonly items: ReadonlyArray<PullRequestCheck>
  /** More than the first hundred contexts exist; only those are listed. */
  readonly truncated: boolean
}

export type PullRequestRequestedReviewer =
  | (PullRequestActor & { readonly kind: 'user' })
  | {
      readonly kind: 'team'
      /** `org/team`. */
      readonly slug: string
      readonly name: string | null
    }

/** The viewer's role on the repository, lowercased; null when the host did not say. */
export type PullRequestViewerPermission =
  'admin' | 'maintain' | 'write' | 'triage' | 'read' | 'none'

export interface PullRequestDetail {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  /** GraphQL node id, which review mutations address. */
  readonly nodeId: string
  readonly title: string
  readonly url: string
  /** Markdown as written; empty when the author left none. */
  readonly body: string
  readonly state: PullRequestState
  readonly isDraft: boolean
  readonly mergeability: PullRequestMergeability
  /** GitHub's merge state status, which tells the header's merge states apart. */
  readonly mergeStateStatus: PullRequestMergeStateStatus
  readonly reviewDecision: PullRequestReviewDecision | null
  readonly author: PullRequestActor | null
  readonly headBranch: string
  readonly baseBranch: string
  readonly headSha: string
  readonly baseSha: string
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly mergedAt: string | null
  readonly closedAt: string | null
  readonly labels: ReadonlyArray<PullRequestLabel>
  readonly requestedReviewers: ReadonlyArray<PullRequestRequestedReviewer>
  readonly checks: PullRequestChecks
  readonly viewerPermission: PullRequestViewerPermission | null
  readonly viewerDidAuthor: boolean
}

export type PullRequestDetailError =
  | PullRequestListError
  | {
      readonly kind: 'not_found'
      readonly message: string
    }

export type PullRequestDetailResponse =
  | { readonly ok: true; readonly detail: PullRequestDetail; readonly fetchedAt: string }
  | { readonly ok: false; readonly error: PullRequestDetailError }

/** GitHub's `owner/name` spelling; anything else is refused before it reaches a query. */
const REPOSITORY = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The detail input as the renderer sent it, checked field by field. */
export function decodePullRequestDetailInput(value: unknown): PullRequestDetailInput {
  if (!isRecord(value)) throw new TypeError('Invalid pull request detail input')
  const { projectId, repository, number, refresh } = value
  if (typeof projectId !== 'string' || projectId.length === 0 || projectId.length > 200) {
    throw new TypeError('Invalid pull request project')
  }
  if (typeof repository !== 'string' || !REPOSITORY.test(repository)) {
    throw new TypeError('Invalid pull request repository')
  }
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) {
    throw new TypeError('Invalid pull request number')
  }
  if (refresh !== undefined && typeof refresh !== 'boolean') {
    throw new TypeError('Invalid pull request detail input')
  }
  return { projectId, repository, number, ...(refresh === undefined ? {} : { refresh }) }
}
