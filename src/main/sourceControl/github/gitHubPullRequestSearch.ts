// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One GitHub search for a whole workspace: the search query (state,
 * involvement, the reader's words, filter qualifiers and one `repo:` per
 * repository), the GraphQL document that runs it, and the decoding of its
 * rows. Pure functions; the client that sends it lives elsewhere.
 *
 * Ported from the upstream GitHub pull request API (`searchQuery`,
 * `filterQualifiers`, `searchPhrase`) and its JSON module (the search
 * document and row mapping), with Effect Schema decoding rewritten as plain
 * guards. Line counts ride in the search here (upstream reads them in a
 * second request to shave latency); the viewer's login rides along too.
 */
import {
  resolvePullRequestAuthorFilter,
  type PullRequestActor,
  type PullRequestChecksState,
  type PullRequestInvolvement,
  type PullRequestLabel,
  type PullRequestListFilters,
  type PullRequestListState,
  type PullRequestMergeability,
  type PullRequestReviewDecision,
  type PullRequestState
} from '@shared/contracts/pullRequest'

/** GitHub's ceiling on a `search` page: `first: 101` is an error, `first: 100` is not. */
export const PULL_REQUEST_SEARCH_MAX_ROWS = 100
/** Repositories per search, so a large workspace is a few requests rather than one per repo. */
export const REPOSITORY_SEARCH_CHUNK = 100

/** What a repository selector may hold before it goes into a search as itself. */
const SEARCH_REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/

/** The reader's words as one quoted phrase, so they cannot add a qualifier of their own. */
export function searchPhrase(query: string): string {
  return `"${query.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/** GitHub's own spelling of a review state, which is not the contract's. */
const REVIEW_QUALIFIERS = {
  approved: 'approved',
  'changes-requested': 'changes_requested',
  'review-required': 'required',
  none: 'none'
} as const

/**
 * A typed value, quoted; the one character that could end the quoted value
 * early is dropped rather than escaped (no label or login holds one).
 */
function qualifierValue(value: string): string {
  return `"${value.replaceAll('"', '').trim()}"`
}

export function filterQualifiers(
  filters: PullRequestListFilters | undefined,
  viewer: string
): ReadonlyArray<string> {
  if (filters === undefined) return []
  return [
    // One qualifier per group, its names joined by commas — GitHub's own OR.
    ...(filters.labels ?? []).flatMap((group) =>
      group.length === 0 ? [] : [`label:${group.map(qualifierValue).join(',')}`]
    ),
    ...(filters.excludedLabels ?? []).map((label) => `-label:${qualifierValue(label)}`),
    ...(filters.author === undefined
      ? []
      : [`author:${qualifierValue(resolvePullRequestAuthorFilter(filters.author, viewer))}`]),
    ...(filters.draft === undefined ? [] : [`draft:${filters.draft === 'only'}`]),
    ...(filters.review === undefined ? [] : [`review:${REVIEW_QUALIFIERS[filters.review]}`]),
    ...(filters.checks === undefined
      ? []
      : [`status:${filters.checks === 'passing' ? 'success' : 'failure'}`])
  ]
}

/**
 * A listing as one GitHub search across one repository or several. Closed is
 * `is:closed is:unmerged`, since GitHub's closed includes merged.
 *
 * Null where a repository is not `owner/name`: a name holding a space could
 * otherwise end the `repo:` qualifier and start one of its own.
 */
export function buildPullRequestSearchQuery(input: {
  readonly repositories: ReadonlyArray<string>
  readonly state: PullRequestListState
  readonly involvement: PullRequestInvolvement
  readonly viewer: string
  readonly query?: string | undefined
  readonly filters?: PullRequestListFilters | undefined
}): string | null {
  if (input.repositories.length === 0) return null
  const repositories = input.repositories.map((repository) => repository.trim())
  if (!repositories.every((repository) => SEARCH_REPOSITORY.test(repository))) return null
  const query = input.query?.trim() ?? ''
  return [
    'is:pr',
    // "all" is every state, which `is:pr` already is.
    ...(input.state === 'open' ? ['is:open'] : []),
    ...(input.state === 'closed' ? ['is:closed', 'is:unmerged'] : []),
    ...(input.state === 'merged' ? ['is:merged'] : []),
    ...(input.involvement === 'authored' ? [`author:${input.viewer}`] : []),
    ...(input.involvement === 'reviewing' ? [`review-requested:${input.viewer}`] : []),
    ...(query.length === 0 ? [] : [searchPhrase(query)]),
    ...filterQualifiers(input.filters, input.viewer),
    'sort:updated-desc',
    ...repositories.map((repository) => `repo:${repository}`)
  ].join(' ')
}

export function chunkRepositories<T>(
  repositories: ReadonlyArray<T>,
  size = REPOSITORY_SEARCH_CHUNK
): T[][] {
  const chunks: T[][] = []
  for (let start = 0; start < repositories.length; start += size) {
    chunks.push(repositories.slice(start, start + size))
  }
  return chunks
}

function pageRows(rows: number): number {
  return Math.min(Math.max(Math.trunc(rows), 1), PULL_REQUEST_SEARCH_MAX_ROWS)
}

/** The signed-in account, which `author:me` and the Authored group resolve against. */
export const VIEWER_GRAPHQL_QUERY = 'query { viewer { login } }'

/**
 * Every repository of the workspace in one read. The row count is written
 * into the document (it is this module's own clamped number, never a
 * reader's); inner connections are bounds rather than pages.
 */
export function pullRequestSearchGraphQlQuery(rows: number): string {
  return `query($q: String!) {
  viewer { login }
  search(query: $q, type: ISSUE, first: ${pageRows(rows)}) {
    pageInfo { hasNextPage }
    nodes {
      ... on PullRequest {
        number
        title
        url
        author { __typename login avatarUrl ... on User { name } }
        headRefName
        baseRefName
        state
        isDraft
        mergeable
        reviewDecision
        latestReviews(first: 20) { nodes { state } }
        additions
        deletions
        createdAt
        updatedAt
        mergedAt
        repository { nameWithOwner }
        reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } ... on Team { slug } } } }
        labels(first: 20) { nodes { name color } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`
}

/** One decoded search row, before it is tied to a workspace project. */
export interface GitHubPullRequestSearchItem {
  /** `owner/name` as GitHub spells it. */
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
  /** Null where GitHub has no verdict to summarise. */
  readonly reviewDecision: PullRequestReviewDecision | null
  readonly additions: number
  readonly deletions: number
  readonly createdAt: string
  readonly updatedAt: string
  /** People (not teams) asked for a review. */
  readonly reviewRequestLogins: ReadonlyArray<string>
  readonly labels: ReadonlyArray<PullRequestLabel>
  /** Null where the head commit reported no checks. */
  readonly checksState: PullRequestChecksState | null
}

export interface GitHubPullRequestSearchPage {
  readonly viewer: string | null
  readonly items: ReadonlyArray<GitHubPullRequestSearchItem>
  /** Rows the search returned, counted before decoding, so a skipped row cannot hide a page. */
  readonly rawCount: number
  readonly hasNextPage: boolean
}

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function trimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 ? text : null
}

function nodesOf(value: unknown): unknown[] {
  return isRecord(value) && Array.isArray(value.nodes) ? value.nodes : []
}

function toActor(raw: unknown): PullRequestActor | null {
  if (!isRecord(raw)) return null
  const login = trimmed(raw.login)
  return login === null
    ? null
    : { login, name: trimmed(raw.name), avatarUrl: trimmed(raw.avatarUrl) }
}

function toState(raw: Raw): PullRequestState {
  if (trimmed(raw.mergedAt) !== null) return 'merged'
  const state = typeof raw.state === 'string' ? raw.state.trim().toUpperCase() : ''
  if (state === 'MERGED') return 'merged'
  if (state === 'CLOSED') return 'closed'
  return 'open'
}

function toMergeability(value: unknown): PullRequestMergeability {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'MERGEABLE':
      return 'mergeable'
    case 'CONFLICTING':
      return 'conflicting'
    default:
      return 'unknown'
  }
}

function toReviewDecision(value: unknown): PullRequestReviewDecision | null {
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
function toReviewDecisionWithReviews(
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
function toChecksState(commits: unknown): PullRequestChecksState | null {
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

function toLabels(raw: unknown): ReadonlyArray<PullRequestLabel> {
  return nodesOf(raw).flatMap((label) => {
    if (!isRecord(label)) return []
    const name = trimmed(label.name)
    return name === null ? [] : [{ name, color: trimmed(label.color) }]
  })
}

/** User review requests only; a team slug cannot be compared with the viewer's login. */
function toReviewRequestLogins(raw: unknown): ReadonlyArray<string> {
  return nodesOf(raw).flatMap((request) => {
    const reviewer = isRecord(request) ? request.requestedReviewer : null
    const login = isRecord(reviewer) ? trimmed(reviewer.login) : null
    return login === null ? [] : [login]
  })
}

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
}

/** Null for a node that is not a pull request, or one whose fields do not decode. */
function toItem(node: unknown): GitHubPullRequestSearchItem | null {
  if (!isRecord(node)) return null
  const repository = isRecord(node.repository) ? trimmed(node.repository.nameWithOwner) : null
  const number = node.number
  const title = trimmed(node.title)
  const url = trimmed(node.url)
  const createdAt = trimmed(node.createdAt)
  const updatedAt = trimmed(node.updatedAt)
  if (
    repository === null ||
    typeof number !== 'number' ||
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    title === null ||
    url === null ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null
  }
  return {
    repository,
    number,
    title,
    url,
    author: toActor(node.author),
    headBranch: trimmed(node.headRefName) ?? '',
    baseBranch: trimmed(node.baseRefName) ?? '',
    state: toState(node),
    isDraft: node.isDraft === true,
    mergeability: toMergeability(node.mergeable),
    reviewDecision: toReviewDecisionWithReviews(node.reviewDecision, node.latestReviews),
    additions: nonNegative(node.additions),
    deletions: nonNegative(node.deletions),
    createdAt,
    updatedAt,
    reviewRequestLogins: toReviewRequestLogins(node.reviewRequests),
    labels: toLabels(node.labels),
    checksState: toChecksState(node.commits)
  }
}

/**
 * A search answer's rows. Rows that are not pull requests are skipped (`is:pr`
 * already excludes them, and one surprise must not blank a whole host); null
 * when the body is not a search answer at all.
 */
export function decodePullRequestSearch(body: unknown): GitHubPullRequestSearchPage | null {
  const data = isRecord(body) ? body.data : null
  const search = isRecord(data) ? data.search : null
  if (!isRecord(search)) return null
  const nodes = Array.isArray(search.nodes) ? search.nodes : []
  const viewer = isRecord(data) && isRecord(data.viewer) ? trimmed(data.viewer.login) : null
  return {
    viewer,
    items: nodes.flatMap((node) => {
      const item = toItem(node)
      return item === null ? [] : [item]
    }),
    rawCount: nodes.length,
    hasNextPage: isRecord(search.pageInfo) && search.pageInfo.hasNextPage === true
  }
}

/** The login a `{ viewer { login } }` answer names, or null. */
export function decodeViewerLogin(body: unknown): string | null {
  const data = isRecord(body) ? body.data : null
  return isRecord(data) && isRecord(data.viewer) ? trimmed(data.viewer.login) : null
}
