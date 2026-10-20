/**
 * The pull request list request and answer that cross IPC. The main process
 * resolves the workspace's GitHub repositories, reads them with one search
 * per hundred repositories, and answers with rows or a typed error the page
 * can act on (connect GitHub, wait for the rate limit, check the network).
 */
import {
  PULL_REQUEST_QUALIFIER_MAX_LENGTH,
  PULL_REQUEST_QUALIFIER_MAX_VALUES,
  PULL_REQUEST_QUERY_MAX_LENGTH,
  type PullRequestInvolvement,
  type PullRequestListEntry,
  type PullRequestListFilters,
  type PullRequestListState
} from './pullRequest'

export interface PullRequestListInput {
  readonly state: PullRequestListState
  readonly involvement?: PullRequestInvolvement
  readonly filters?: PullRequestListFilters
  /** Only this project's repository. */
  readonly projectId?: string
  /** Free text the host itself matches (titles, bodies, comments). */
  readonly query?: string
  /**
   * A read nobody asked for right now (window focus, the interval): it may be
   * answered from the cache, and is refused while the quota is below its
   * reserve or a rate-limit pause is running.
   */
  readonly background?: boolean
}

/** A project whose repository could not be read this time round. */
export interface PullRequestListProjectError {
  readonly projectId: string
  readonly projectTitle: string
  readonly message: string
}

export interface PullRequestListResult {
  readonly entries: ReadonlyArray<PullRequestListEntry>
  /** The signed-in login per host, for `author:me` and the Authored group. */
  readonly viewers: Readonly<Record<string, string>>
  readonly errors: ReadonlyArray<PullRequestListProjectError>
  /** The host has more rows than one page holds. */
  readonly truncated: boolean
  /** Workspace projects in scope. */
  readonly projectCount: number
  /** Distinct GitHub repositories those projects' remotes name. */
  readonly repositoryCount: number
  /** ISO time the host answered (a cached answer keeps its time). */
  readonly fetchedAt: string
}

export type PullRequestListErrorKind =
  'auth_required' | 'auth_invalid' | 'rate_limited' | 'network' | 'failed'

export interface PullRequestListError {
  readonly kind: PullRequestListErrorKind
  readonly message: string
  /** ISO time a rate limit resets, when the host said. */
  readonly retryAt?: string
}

export type PullRequestListResponse =
  | { readonly ok: true; readonly result: PullRequestListResult }
  | { readonly ok: false; readonly error: PullRequestListError }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function boundedString(value: unknown, max: number, field: string): string {
  if (typeof value !== 'string' || value.length > max) {
    throw new TypeError(`Invalid pull request ${field}`)
  }
  return value
}

function boundedNames(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > PULL_REQUEST_QUALIFIER_MAX_VALUES) {
    throw new TypeError(`Invalid pull request ${field}`)
  }
  return value.map((name) => boundedString(name, PULL_REQUEST_QUALIFIER_MAX_LENGTH, field))
}

function decodeFilters(value: unknown): PullRequestListFilters {
  if (!isRecord(value)) throw new TypeError('Invalid pull request filters')
  const { draft, review, checks, labels, excludedLabels, author } = value
  if (draft !== undefined && draft !== 'only' && draft !== 'hide') {
    throw new TypeError('Invalid pull request draft filter')
  }
  if (
    review !== undefined &&
    review !== 'approved' &&
    review !== 'changes-requested' &&
    review !== 'review-required' &&
    review !== 'none'
  ) {
    throw new TypeError('Invalid pull request review filter')
  }
  if (checks !== undefined && checks !== 'passing' && checks !== 'failing') {
    throw new TypeError('Invalid pull request checks filter')
  }
  let labelGroups: string[][] | undefined
  if (labels !== undefined) {
    if (!Array.isArray(labels) || labels.length > PULL_REQUEST_QUALIFIER_MAX_VALUES) {
      throw new TypeError('Invalid pull request labels')
    }
    labelGroups = labels.map((group) => boundedNames(group, 'labels'))
  }
  return {
    ...(draft === undefined ? {} : { draft }),
    ...(review === undefined ? {} : { review }),
    ...(checks === undefined ? {} : { checks }),
    ...(labelGroups === undefined ? {} : { labels: labelGroups }),
    ...(excludedLabels === undefined
      ? {}
      : { excludedLabels: boundedNames(excludedLabels, 'excluded labels') }),
    ...(author === undefined
      ? {}
      : { author: boundedString(author, PULL_REQUEST_QUALIFIER_MAX_LENGTH, 'author') })
  }
}

/**
 * The list input as the renderer sent it, checked field by field: anything
 * outside the contract (an unknown state, an unbounded label list) is
 * refused rather than written into a host search.
 */
export function decodePullRequestListInput(value: unknown): PullRequestListInput {
  if (!isRecord(value)) throw new TypeError('Invalid pull request list input')
  const { state, involvement, filters, projectId, query, background } = value
  if (state !== 'all' && state !== 'open' && state !== 'closed' && state !== 'merged') {
    throw new TypeError('Invalid pull request state')
  }
  if (
    involvement !== undefined &&
    involvement !== 'all' &&
    involvement !== 'reviewing' &&
    involvement !== 'authored'
  ) {
    throw new TypeError('Invalid pull request involvement')
  }
  if (background !== undefined && typeof background !== 'boolean') {
    throw new TypeError('Invalid pull request list input')
  }
  return {
    state,
    ...(involvement === undefined ? {} : { involvement }),
    ...(filters === undefined ? {} : { filters: decodeFilters(filters) }),
    ...(projectId === undefined ? {} : { projectId: boundedString(projectId, 200, 'project') }),
    ...(query === undefined
      ? {}
      : { query: boundedString(query, PULL_REQUEST_QUERY_MAX_LENGTH, 'query') }),
    ...(background === undefined ? {} : { background })
  }
}
