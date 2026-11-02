/**
 * The pull request list for the active workspace, in the main process so the
 * token never reaches the renderer. Following the upstream pull request
 * service:
 *
 * 1. the active workspace's GitHub repository is resolved from
 *    `git remote -v` (none without an active workspace, whatever the
 *    renderer asks); without one the list is unavailable, before any token
 *    is read;
 * 2. the repository is read with one GitHub search;
 * 3. a search GitHub could not run reports the workspace in `errors[]` rather
 *    than failing the page, while a refused token, a rate limit or a network
 *    failure answers the whole request with that error;
 * 4. answers are cached for 30 s per question; `refresh` asks again.
 *
 * `detail` reads one pull request in full, for the detail view, only from the
 * repository the project's remote names, with the same cache and errors.
 * `diff` reads its changes the same way: the unified diff up to a size cap,
 * or GitHub's paged file list when the diff is too large to serve, all within
 * one four-minute budget. `viewedFiles` and `setFilesViewed` read and write
 * the reader's viewed marks, a write only at the head the reader saw.
 * `reviewThreads` reads the review conversations, and `replyToReviewThread`
 * and `setReviewThreadResolved` write to one, only to a thread of that pull
 * request and only what GitHub says the reader may do. `submitReview` sends
 * one review whole (verdict, summary and inline comments) with one REST
 * request, only at the head the reader saw. Every write for a pull request
 * goes after the writes sent before it for the same pull request.
 *
 * `merge` squash-merges a pull request at the head the reader saw, with one
 * REST request, and names GitHub's reason when it refuses.
 *
 * `pullRequestForBranch` finds the pull request whose head is a branch of the
 * project (the right panel's header: its current branch) with one search, and
 * reads it in full like `detail`.
 *
 * Background reads (window focus, the interval) may use the cache and do not
 * spend the quota's reserve; everything else is a read the reader asked for.
 */
import type { PullRequestForBranchResponse } from '@shared/contracts/currentPullRequest'
import type { Project } from '@shared/contracts/project'
import type {
  PullRequestDetailInput,
  PullRequestDetailResponse
} from '@shared/contracts/pullRequestDetail'
import type {
  PullRequestDiffFile,
  PullRequestDiffInput,
  PullRequestDiffResponse
} from '@shared/contracts/pullRequestDiff'
import type { PullRequestListEntry } from '@shared/contracts/pullRequest'
import type {
  PullRequestMergeInput,
  PullRequestMergeResponse
} from '@shared/contracts/pullRequestMerge'
import {
  pullRequestSubmitReviewRefusal,
  type PullRequestSubmitReviewInput,
  type PullRequestSubmitReviewResponse
} from '@shared/contracts/pullRequestReview'
import {
  PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH,
  type PullRequestReplyToReviewThreadInput,
  type PullRequestReviewThread,
  type PullRequestReviewThreadsInput,
  type PullRequestReviewThreadsResponse,
  type PullRequestReviewThreadWriteResponse,
  type PullRequestSetReviewThreadResolvedInput
} from '@shared/contracts/pullRequestReviewThreads'
import {
  PULL_REQUEST_VIEWED_MAX_PATHS,
  type PullRequestFileViewed,
  type PullRequestSetFilesViewedInput,
  type PullRequestSetFilesViewedResponse,
  type PullRequestViewedFilesInput,
  type PullRequestViewedFilesResponse
} from '@shared/contracts/pullRequestViewed'
import type {
  PullRequestListError,
  PullRequestListInput,
  PullRequestListProjectError,
  PullRequestListResponse,
  PullRequestListResult
} from '@shared/contracts/pullRequestList'
import type { GitHubViewerCache } from './github/gitHubAuth'
import type { GitHubCredential, GitHubCredentials } from './github/gitHubCredentials'
import { GitHubApiError, type GitHubGraphQlClient } from './github/gitHubGraphQlClient'
import {
  GitHubAbortedError,
  GitHubBodyTimeoutError,
  type GitHubBodyTimeout
} from './github/gitHubHttp'
import {
  decodePullRequestDetail,
  pullRequestDetailGraphQlQuery
} from './github/gitHubPullRequestDetail'
import {
  PULL_REQUEST_SEARCH_MAX_ROWS,
  buildPullRequestSearchQuery,
  decodePullRequestSearch,
  pullRequestSearchGraphQlQuery,
  type GitHubPullRequestSearchItem
} from './github/gitHubPullRequestSearch'
import {
  decodePullRequestFilesPage,
  decodePullRequestRefs,
  parseUnifiedDiff
} from './github/gitHubPullRequestDiff'
import {
  buildPullRequestReviewRequest,
  decodePullRequestReviewAnswer,
  pullRequestReviewsPath
} from './github/gitHubPullRequestReview'
import {
  buildReplyToReviewThreadMutation,
  buildSetReviewThreadResolvedMutation,
  decodePullRequestReviewThreadsPage,
  pullRequestReviewThreadsGraphQlQuery
} from './github/gitHubPullRequestReviewThreads'
import {
  buildSetFilesViewedMutation,
  decodePullRequestFilesViewedPage,
  pullRequestFilesViewedGraphQlQuery
} from './github/gitHubPullRequestViewed'
import type { GitHubRemote } from './github/gitHubRemote'
import type { GitHubRepositoryResolver } from './github/gitHubRepositoryResolver'
import type { GitHubRestClient } from './github/gitHubRestClient'

const CACHE_TTL_MS = 30_000
const GITHUB_HOST = 'github.com'
const JSON_ACCEPT = 'application/vnd.github+json'
const DIFF_ACCEPT = 'application/vnd.github.diff'
/** The pull request's own JSON, read for its commits and file count. */
const REFS_MAX_BYTES = 2 * 1024 * 1024
/** The whole unified diff; past it the file list answers instead. */
const DIFF_MAX_BYTES = 20 * 1024 * 1024
const FILES_PAGE_SIZE = 100
/** GitHub lists 3000 files at most, a hundred a page. */
const FILES_MAX_PAGES = 30
const FILES_PAGE_MAX_BYTES = 8 * 1024 * 1024
/** The UTF-8 bytes the pages read may hold; a page that would pass it is left out and reported missing. */
const FILES_MAX_BYTES = 32 * 1024 * 1024
/**
 * Large bodies (the diff, the file list's pages) may take long on a slow link:
 * the 30 s timeout covers their headers, then they may pause 30 s at most and
 * take three minutes in all.
 */
const LARGE_BODY_TIMEOUT: GitHubBodyTimeout = { idleMs: 30_000, totalMs: 180_000 }
/**
 * One diff read in all: the pull request's JSON, the diff and every page of
 * the file list. Past it the read stops with `DIFF_DEADLINE_MESSAGE` rather
 * than running on for each page's own limits.
 */
const DIFF_READ_BUDGET_MS = 240_000
/** GitHub lists 3000 files at most; the marks come a hundred a page. */
const VIEWED_MAX_PAGES = 30
/** Aliased fields per viewed mutation; a larger request is sent as several documents. */
const VIEWED_WRITE_BATCH = 50
/** Fifty threads a page: ten pages read 500 conversations, past which the list says it is cut. */
const REVIEW_THREADS_MAX_PAGES = 10
/** GitHub's answer to a review: the review itself, with its comments' URLs. */
const REVIEW_ANSWER_MAX_BYTES = 1024 * 1024
/** GitHub's answer to a merge: the commit it made and a line of text. */
const MERGE_ANSWER_MAX_BYTES = 64 * 1024
/** Diffs are large, so only the latest few are kept, and only while their patches fit the budget. */
const DIFF_CACHE_ENTRIES = 4
/** Characters of patches and paths held across cached diffs; an answer larger than this is not kept. */
const DIFF_CACHE_MAX_BYTES = 48 * 1024 * 1024
/** Pull requests one branch's search reads: the newest few, past which an old one is not worth showing. */
const BRANCH_SEARCH_ROWS = 20

/** Which branch's pull request to find, in the project's GitHub repository. */
export interface PullRequestForBranchInput {
  readonly projectId: string
  /** The branch's short name, for example `feat/header`. */
  readonly branch: string
  /**
   * The branch's commit locally. A merged or closed pull request is only the
   * branch's when its head is this commit (branch names get reused).
   */
  readonly headSha?: string | null
  /** Skip the short caches and ask GitHub again. */
  readonly refresh?: boolean
}

export interface PullRequestService {
  list(
    input: PullRequestListInput,
    options?: { readonly refresh?: boolean }
  ): Promise<PullRequestListResponse>
  /** One pull request in full; `refresh` skips the cache. */
  detail(input: PullRequestDetailInput): Promise<PullRequestDetailResponse>
  /** One pull request's changes, file by file; `refresh` skips the cache. */
  diff(input: PullRequestDiffInput): Promise<PullRequestDiffResponse>
  /** Which files the reader marked viewed; `refresh` skips the cache. */
  viewedFiles(input: PullRequestViewedFilesInput): Promise<PullRequestViewedFilesResponse>
  /**
   * Marks or unmarks files as viewed, only at the head the reader saw and only
   * for files of the pull request. Batched as aliased mutations.
   */
  setFilesViewed(input: PullRequestSetFilesViewedInput): Promise<PullRequestSetFilesViewedResponse>
  /** The review conversations and their first comments; `refresh` skips the cache. */
  reviewThreads(input: PullRequestReviewThreadsInput): Promise<PullRequestReviewThreadsResponse>
  /** Replies to one conversation of the pull request. */
  replyToReviewThread(
    input: PullRequestReplyToReviewThreadInput
  ): Promise<PullRequestReviewThreadWriteResponse>
  /** Resolves one conversation of the pull request, or opens it again. */
  setReviewThreadResolved(
    input: PullRequestSetReviewThreadResolvedInput
  ): Promise<PullRequestReviewThreadWriteResponse>
  /**
   * Sends one review whole: the verdict, the summary and every inline comment,
   * placed on the head the reader saw. A pull request that moved since answers
   * `stale`; a token that may not write answers `forbidden`.
   */
  submitReview(input: PullRequestSubmitReviewInput): Promise<PullRequestSubmitReviewResponse>
  /**
   * Squash-merges the pull request, only while its head is the one the reader
   * saw. A refusal (branch protection, conflicts, a head that moved) answers
   * `refused` with GitHub's reason; a token that may not write answers `forbidden`.
   */
  merge(input: PullRequestMergeInput): Promise<PullRequestMergeResponse>
  /**
   * The pull request whose head is `branch` in the project's own repository
   * (not a fork's branch of the same name), read in full: the most recently
   * updated open one, else a merged or closed one whose head is the local
   * commit, else none. Answers `no_github_remote` before reading a token.
   */
  pullRequestForBranch(input: PullRequestForBranchInput): Promise<PullRequestForBranchResponse>
}

/** The active workspace's project and the GitHub repository its remote names. */
interface WorkspaceRepository {
  readonly repository: string
  readonly project: Project
}

const AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to list pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const DETAIL_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to open pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const DIFF_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to read pull request changes: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const VIEWED_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to mark files as viewed: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const VIEWED_STALE_MESSAGE =
  'This pull request changed since its changes were loaded. Refresh to see the new changes.'
const VIEWED_UNKNOWN_PATH_MESSAGE = 'Some of these files are not part of this pull request.'
const VIEWED_BATCH_MESSAGE = `Mark between 1 and ${PULL_REQUEST_VIEWED_MAX_PATHS} files at a time.`
const THREADS_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to read review conversations: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const THREAD_WRITE_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to answer review conversations: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const THREAD_UNKNOWN_MESSAGE = 'This conversation is not part of this pull request.'
const THREAD_GONE_MESSAGE =
  'GitHub could not find this conversation. Refresh to see the current ones.'
const REVIEW_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to review pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const REVIEW_STALE_MESSAGE =
  'This pull request changed since its changes were loaded. Copy any comments you want to keep, then refresh to review the new changes.'
/** A 422 about where a comment goes (its line, path, range or commit), which a fresh diff may fix. */
const REVIEW_PLACEMENT_REFUSAL =
  /\b(?:line|start_line|start_side|position|commit_id)\b|could not be resolved|part of the (?:pull request|diff)|same hunk|diff hunk|no commit found/iu
const REVIEW_UNPLACED_MESSAGE =
  'GitHub could not place this review on the lines shown. The pull request may have changed: refresh it and try again.'
const REPLY_BODY_MESSAGE = `Write a reply of up to ${PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH.toLocaleString('en-US')} characters.`
const MERGE_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to merge pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const NOT_IN_PROJECT_MESSAGE = 'This pull request does not belong to the project.'
const BRANCH_AUTH_REQUIRED_MESSAGE =
  "Connect GitHub to see this branch's pull request: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`."
const NO_GITHUB_REMOTE_MESSAGE = 'This project has no GitHub remote.'
const PROJECT_GONE_MESSAGE = 'The project no longer exists.'
const TOO_LARGE_MESSAGE = "This pull request's changes are too large to show here."
const LIST_RATE_LIMITED_MESSAGE = 'GitHub rate limit reached. The list reads again once it resets.'
const READ_RATE_LIMITED_MESSAGE = 'GitHub rate limit reached. Try again once it resets.'
const DIFF_DEADLINE_MESSAGE =
  'GitHub took too long to send the changes. Try again, or read them on GitHub.'

/** Even a page of the file list went past its cap. */
class DiffTooLargeError extends Error {}

/**
 * Successful answers kept for `ttlMs`: the newest `maxEntries`, and only while
 * their summed `weigh` fits `maxWeight` (the oldest go first; an answer
 * heavier than the whole budget is not kept). One read in flight per key
 * that later callers join. A refresh starts its own read; an older read
 * finishing after it neither replaces the refresh as the read in flight nor
 * overwrites the answer the refresh stored.
 */
interface ReadCache<R> {
  (key: string, refresh: boolean, read: () => Promise<R>): Promise<R>
  /** Drops the answer for `key`; a read already running for it no longer stores its answer. */
  forget(key: string): void
}

function createReadCache<R extends { readonly ok: boolean }>(options: {
  readonly now: () => number
  readonly ttlMs: number
  readonly maxEntries?: number
  readonly maxWeight?: number
  readonly weigh?: (response: R) => number
}): ReadCache<R> {
  const held = new Map<string, { response: R; at: number; sequence: number; weight: number }>()
  const inFlight = new Map<string, Promise<R>>()
  /** Reads started at or before a `forget` answer from before it, so they are not stored. */
  const forgotten = new Map<string, number>()
  const maxEntries = options.maxEntries ?? Number.POSITIVE_INFINITY
  const maxWeight = options.maxWeight ?? Number.POSITIVE_INFINITY
  let started = 0
  let total = 0
  const drop = (key: string): void => {
    const entry = held.get(key)
    if (entry === undefined) return
    total -= entry.weight
    held.delete(key)
  }
  const cached = (key: string, refresh: boolean, read: () => Promise<R>): Promise<R> => {
    const entry = held.get(key)
    if (!refresh && entry !== undefined && options.now() - entry.at < options.ttlMs) {
      return Promise.resolve(entry.response)
    }
    const pending = inFlight.get(key)
    if (pending !== undefined && !refresh) return pending
    const sequence = ++started
    const run = read().then((response) => {
      // An answer stored by a read that started later is newer than this one.
      if (
        response.ok &&
        sequence >= (held.get(key)?.sequence ?? 0) &&
        sequence > (forgotten.get(key) ?? 0)
      ) {
        for (const [cachedKey, cached] of held) {
          if (options.now() - cached.at >= options.ttlMs) drop(cachedKey)
        }
        drop(key)
        const weight = options.weigh?.(response) ?? 0
        if (weight <= maxWeight) {
          held.set(key, { response, at: options.now(), sequence, weight })
          total += weight
          for (const oldest of held.keys()) {
            if (held.size <= maxEntries && total <= maxWeight) break
            drop(oldest)
          }
        }
      }
      return response
    })
    inFlight.set(key, run)
    // A refresh started meanwhile owns the in-flight slot by then; only this run's own slot goes.
    const settle = (): void => {
      if (inFlight.get(key) === run) inFlight.delete(key)
    }
    void run.then(settle, settle)
    return run
  }
  return Object.assign(cached, {
    forget: (key: string): void => {
      drop(key)
      inFlight.delete(key)
      forgotten.set(key, started)
    }
  })
}

/** The characters a diff answer holds in its patches and paths, close to its bytes in memory for ASCII. */
function diffWeight(response: PullRequestDiffResponse): number {
  if (!response.ok) return 0
  let weight = 0
  for (const file of response.diff.files) {
    weight += (file.patch?.length ?? 0) + file.path.length + (file.previousPath?.length ?? 0)
  }
  return weight
}

function isAboutViewer(input: PullRequestListInput): boolean {
  const author = input.filters?.author?.trim()
  return (
    input.involvement === 'authored' ||
    input.involvement === 'reviewing' ||
    (author !== undefined && /^@?me$/iu.test(author))
  )
}

function errorResponse(
  cause: unknown,
  fallback = 'Could not load pull requests.',
  logLabel = 'Pull request list failed.',
  rateLimitedMessage = LIST_RATE_LIMITED_MESSAGE
): { readonly ok: false; readonly error: PullRequestListError } {
  if (cause instanceof GitHubApiError) {
    switch (cause.kind) {
      case 'auth_invalid':
        return {
          ok: false,
          error: {
            kind: 'auth_invalid',
            message:
              'GitHub refused the token. It may have expired or been revoked; replace it in Settings → Source control.'
          }
        }
      case 'rate_limited':
        return {
          ok: false,
          error: {
            kind: 'rate_limited',
            message: rateLimitedMessage,
            ...(cause.retryAt === undefined
              ? {}
              : { retryAt: new Date(cause.retryAt).toISOString() })
          }
        }
      case 'network':
        return { ok: false, error: { kind: 'network', message: cause.message } }
      default:
        return { ok: false, error: { kind: 'failed', message: cause.message } }
    }
  }
  console.error(logLabel, cause)
  return { ok: false, error: { kind: 'failed', message: fallback } }
}

/** GitHub refused a write the token may not make: FORBIDDEN, a plain 403, or its wording for both. */
function isForbidden(cause: unknown): boolean {
  return (
    cause instanceof GitHubApiError &&
    cause.kind === 'failed' &&
    (cause.status === 403 ||
      cause.types.includes('FORBIDDEN') ||
      /resource not accessible/iu.test(cause.message))
  )
}

/** GitHub's answer to a merge; a body it did not send as JSON reads as merged with no commit named. */
function decodeMergeAnswer(body: string): {
  readonly merged: boolean | null
  readonly sha: string | null
  readonly message: string | null
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return { merged: null, sha: null, message: null }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { merged: null, sha: null, message: null }
  }
  const { merged, sha, message } = parsed as Record<string, unknown>
  return {
    merged: typeof merged === 'boolean' ? merged : null,
    sha: typeof sha === 'string' && /^[0-9a-f]{40,64}$/u.test(sha) ? sha : null,
    // One line of GitHub's words, short enough for the header's error.
    message:
      typeof message === 'string'
        ? message
            // eslint-disable-next-line no-control-regex
            .replace(/[\u0000-\u001f\u007f-\u009f\s]+/gu, ' ')
            .trim()
            .slice(0, 300)
        : null
  }
}

/**
 * The search row that is `branch`'s pull request in `repository`: rows are
 * newest updated first, the head must be the branch exactly and live in the
 * repository itself; an open one wins, else a merged or closed one at
 * `headSha`.
 */
function branchPullRequest(
  items: ReadonlyArray<GitHubPullRequestSearchItem>,
  repository: string,
  branch: string,
  headSha: string | null
): GitHubPullRequestSearchItem | null {
  const own = items.filter(
    (item) =>
      item.headBranch === branch &&
      item.repository.toLowerCase() === repository.toLowerCase() &&
      item.headRepository?.toLowerCase() === repository.toLowerCase()
  )
  return (
    own.find((item) => item.state === 'open') ??
    (headSha === null ? undefined : own.find((item) => item.headSha === headSha)) ??
    null
  )
}

function toEntry(
  item: GitHubPullRequestSearchItem,
  project: Project,
  viewer: string | null
): PullRequestListEntry {
  const login = viewer?.toLowerCase()
  return {
    provider: 'github',
    host: GITHUB_HOST,
    projectId: project.id,
    projectTitle: project.title,
    repository: item.repository,
    number: item.number,
    title: item.title,
    url: item.url,
    author: item.author,
    headBranch: item.headBranch,
    baseBranch: item.baseBranch,
    state: item.state,
    isDraft: item.isDraft,
    mergeability: item.mergeability,
    additions: item.additions,
    deletions: item.deletions,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    viewerReviewRequested:
      login !== undefined &&
      item.author?.login.toLowerCase() !== login &&
      item.reviewRequestLogins.some((requested) => requested.toLowerCase() === login),
    labels: item.labels,
    ...(item.reviewDecision === null ? {} : { reviewDecision: item.reviewDecision }),
    ...(item.checksState === null ? {} : { checksState: item.checksState })
  }
}

export function createPullRequestService(options: {
  readonly listProjects: () => Promise<Project[]>
  /** The active workspace (`null` for none): the only project the list reads. */
  readonly activeProjectId: () => Promise<string | null>
  readonly credentials: GitHubCredentials
  readonly resolver: GitHubRepositoryResolver
  readonly client: GitHubGraphQlClient
  readonly rest: GitHubRestClient
  readonly viewer: GitHubViewerCache
  readonly now?: () => number
  readonly cacheTtlMs?: number
  /** The diff cache's budget in characters of patches and paths. */
  readonly diffCacheMaxBytes?: number
  /** How long one diff read may take across all its requests. */
  readonly diffReadBudgetMs?: number
}): PullRequestService {
  const now = options.now ?? Date.now
  const ttlMs = options.cacheTtlMs ?? CACHE_TTL_MS
  const cache = new Map<string, { result: PullRequestListResult; at: number }>()
  const inFlight = new Map<string, Promise<PullRequestListResponse>>()

  const resolveRepository = async (
    project: Project,
    refresh: boolean
  ): Promise<WorkspaceRepository | null> => {
    const remote = await options.resolver.resolve(project.workspaceRoot, { refresh })
    return remote === null ? null : { repository: remote.repository, project }
  }

  const read = async (
    input: PullRequestListInput,
    credential: GitHubCredential,
    workspace: WorkspaceRepository,
    interactive: boolean
  ): Promise<PullRequestListResult> => {
    // A search that names the reader needs their login first; otherwise the
    // search answer carries it.
    let viewer: string | null = isAboutViewer(input)
      ? await options.viewer.login(credential, { interactive })
      : null
    const { project, repository } = workspace
    const entries: PullRequestListEntry[] = []
    const errors: PullRequestListProjectError[] = []
    let truncated = false
    const query = buildPullRequestSearchQuery({
      repositories: [repository],
      state: input.state,
      involvement: input.involvement ?? 'all',
      viewer: viewer ?? '@me',
      query: input.query,
      filters: input.filters
    })
    if (query !== null) {
      try {
        const body = await options.client.query(
          credential,
          pullRequestSearchGraphQlQuery(PULL_REQUEST_SEARCH_MAX_ROWS),
          { q: query },
          { interactive }
        )
        const page = decodePullRequestSearch(body)
        if (page === null) throw new GitHubApiError('failed', 'GitHub answered with no search.')
        if (page.viewer !== null) {
          viewer ??= page.viewer
          options.viewer.remember(credential, page.viewer)
        }
        truncated = page.hasNextPage
        for (const item of page.items) {
          if (item.repository.toLowerCase() === repository.toLowerCase()) {
            entries.push(toEntry(item, project, viewer))
          }
        }
      } catch (cause) {
        if (
          !(cause instanceof GitHubApiError) ||
          (cause.kind !== 'failed' && cause.kind !== 'not_found')
        ) {
          throw cause
        }
        errors.push({ projectId: project.id, projectTitle: project.title, message: cause.message })
      }
    }
    return {
      entries: entries.toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
      viewers: viewer === null ? {} : { [GITHUB_HOST]: viewer },
      errors,
      truncated,
      projectCount: 1,
      repositoryCount: 1,
      fetchedAt: new Date(now()).toISOString()
    }
  }

  const list = async (
    input: PullRequestListInput,
    listOptions?: { readonly refresh?: boolean }
  ): Promise<PullRequestListResponse> => {
    const refresh = listOptions?.refresh === true
    const interactive = input.background !== true
    // Read per call: a switch between two reads moves the list with it.
    const activeId = await options.activeProjectId()
    const project =
      activeId === null
        ? undefined
        : (await options.listProjects()).find((entry) => entry.id === activeId)
    const empty = (projectCount: number): PullRequestListResponse => ({
      ok: true,
      result: {
        entries: [],
        viewers: {},
        errors: [],
        truncated: false,
        projectCount,
        repositoryCount: 0,
        fetchedAt: new Date(now()).toISOString()
      }
    })
    if (project === undefined) return empty(0)

    // A workspace without a GitHub repository is unavailable, token or not.
    const workspace = await resolveRepository(project, refresh)
    if (workspace === null) return empty(1)
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: AUTH_REQUIRED_MESSAGE } }
    }

    const key = JSON.stringify({
      credential: credential.fingerprint,
      state: input.state,
      involvement: input.involvement ?? 'all',
      filters: input.filters ?? {},
      query: input.query?.trim() ?? '',
      project: project.id,
      repository: workspace.repository.toLowerCase()
    })
    const held = cache.get(key)
    if (!refresh && held !== undefined && now() - held.at < ttlMs) {
      return { ok: true, result: held.result }
    }
    const pending = inFlight.get(key)
    if (pending !== undefined && !refresh) return pending

    const run = (async (): Promise<PullRequestListResponse> => {
      try {
        const result = await read(input, credential, workspace, interactive)
        for (const [cachedKey, cached] of cache) {
          if (now() - cached.at >= ttlMs) cache.delete(cachedKey)
        }
        cache.set(key, { result, at: now() })
        return { ok: true, result }
      } catch (cause) {
        if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
          options.credentials.invalidate()
        }
        return errorResponse(cause)
      } finally {
        inFlight.delete(key)
      }
    })()
    inFlight.set(key, run)
    return run
  }

  /** The project's GitHub remote, only when it names the repository asked for. */
  const projectRemote = async (input: PullRequestDetailInput): Promise<GitHubRemote | null> => {
    const project = (await options.listProjects()).find((entry) => entry.id === input.projectId)
    const remote =
      project === undefined
        ? null
        : await options.resolver.resolve(project.workspaceRoot, { refresh: input.refresh === true })
    return remote !== null && remote.repository.toLowerCase() === input.repository.toLowerCase()
      ? remote
      : null
  }

  const readKey = (
    credential: GitHubCredential,
    input: PullRequestDetailInput,
    remote: GitHubRemote
  ): string =>
    JSON.stringify([credential.fingerprint, input.projectId, remote.repository, input.number])

  const notFoundIn = (
    remote: GitHubRemote,
    number: number
  ): { readonly ok: false; readonly error: { kind: 'not_found'; message: string } } => ({
    ok: false,
    error: {
      kind: 'not_found',
      message: `GitHub has no pull request #${number} in ${remote.repository}.`
    }
  })

  const cachedDetail = createReadCache<PullRequestDetailResponse>({ now, ttlMs })

  const detail = async (input: PullRequestDetailInput): Promise<PullRequestDetailResponse> => {
    const remote = await projectRemote(input)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: DETAIL_AUTH_REQUIRED_MESSAGE } }
    }
    return cachedDetail(readKey(credential, input, remote), input.refresh === true, async () => {
      try {
        const body = await options.client.query(
          credential,
          pullRequestDetailGraphQlQuery(),
          { owner: remote.owner, name: remote.name, number: input.number },
          { interactive: true }
        )
        const decoded = decodePullRequestDetail(body, {
          projectId: input.projectId,
          repository: remote.repository,
          number: input.number
        })
        if (decoded === null) return notFoundIn(remote, input.number)
        return { ok: true, detail: decoded, fetchedAt: new Date(now()).toISOString() }
      } catch (cause) {
        if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
          options.credentials.invalidate()
        }
        // A missing number answers HTTP 200 with a NOT_FOUND error, which the client throws.
        if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
          return notFoundIn(remote, input.number)
        }
        return errorResponse(
          cause,
          'Could not load the pull request.',
          'Pull request detail failed.',
          READ_RATE_LIMITED_MESSAGE
        )
      }
    })
  }

  /** GitHub's paged file list, a hundred files a page, up to its 3000-file limit or the byte budget. */
  const readFiles = async (
    credential: GitHubCredential,
    path: string,
    signal: AbortSignal
  ): Promise<{ files: PullRequestDiffFile[]; complete: boolean }> => {
    const files: PullRequestDiffFile[] = []
    let bytes = 0
    for (let page = 1; page <= FILES_MAX_PAGES; page += 1) {
      const answer = await options.rest.get(
        credential,
        `${path}/files?per_page=${FILES_PAGE_SIZE}&page=${page}`,
        {
          accept: JSON_ACCEPT,
          maxBytes: FILES_PAGE_MAX_BYTES,
          bodyTimeout: LARGE_BODY_TIMEOUT,
          signal
        }
      )
      // A page cut at the cap is a JSON prefix: nothing of it can be read.
      if (answer.truncated) throw new DiffTooLargeError()
      const decoded = decodePullRequestFilesPage(answer.body)
      if (decoded === null) {
        throw new GitHubApiError(
          'failed',
          'GitHub answered with a file list that could not be read.'
        )
      }
      // A page that would take the list past its budget is left out, and the rest reported missing.
      const pageBytes = Buffer.byteLength(answer.body, 'utf8')
      if (bytes + pageBytes > FILES_MAX_BYTES) break
      bytes += pageBytes
      files.push(...decoded.files)
      if (decoded.rawCount < FILES_PAGE_SIZE) return { files, complete: true }
    }
    return { files, complete: false }
  }

  const cachedDiff = createReadCache<PullRequestDiffResponse>({
    now,
    ttlMs,
    maxEntries: DIFF_CACHE_ENTRIES,
    maxWeight: options.diffCacheMaxBytes ?? DIFF_CACHE_MAX_BYTES,
    weigh: diffWeight
  })

  const diff = async (input: PullRequestDiffInput): Promise<PullRequestDiffResponse> => {
    const remote = await projectRemote(input)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: DIFF_AUTH_REQUIRED_MESSAGE } }
    }
    const path = `repos/${encodeURIComponent(remote.owner)}/${encodeURIComponent(remote.name)}/pulls/${input.number}`
    return cachedDiff(readKey(credential, input, remote), input.refresh === true, async () => {
      // One stop for every request of this read; the transport ends whichever is running.
      const deadline = new AbortController()
      const timer = setTimeout(
        () => deadline.abort(),
        options.diffReadBudgetMs ?? DIFF_READ_BUDGET_MS
      )
      const signal = deadline.signal
      try {
        const refs = decodePullRequestRefs(
          (
            await options.rest.get(credential, path, {
              accept: JSON_ACCEPT,
              maxBytes: REFS_MAX_BYTES,
              signal
            })
          ).body
        )
        let source: 'diff' | 'files' = 'diff'
        let files: PullRequestDiffFile[] | null = null
        let complete = true
        let refusal: GitHubApiError | null = null
        try {
          const answer = await options.rest.get(credential, path, {
            accept: DIFF_ACCEPT,
            maxBytes: DIFF_MAX_BYTES,
            bodyTimeout: LARGE_BODY_TIMEOUT,
            signal
          })
          // A diff cut at the cap ends mid-file; the file list serves whole files instead.
          if (!answer.truncated) files = parseUnifiedDiff(answer.body)
        } catch (cause) {
          // GitHub refuses a diff it considers too large (406, 422); any answered refusal
          // tries the file list, and so does a diff body too slow to arrive, since the
          // list comes in smaller pages. A missing token, a rate limit or an
          // unreachable host do not.
          if (cause instanceof GitHubBodyTimeoutError) {
            // The file list answers instead.
          } else if (cause instanceof GitHubApiError && cause.kind === 'failed') {
            refusal = cause
          } else {
            throw cause
          }
        }
        if (files === null) {
          source = 'files'
          try {
            ;({ files, complete } = await readFiles(credential, path, signal))
          } catch (cause) {
            // A file list failing too reports the diff's refusal, the one that explains the page.
            if (refusal !== null && cause instanceof GitHubApiError && cause.kind === 'failed') {
              throw refusal
            }
            throw cause
          }
        }
        const changedFiles = refs.changedFiles ?? files.length
        return {
          ok: true,
          diff: {
            projectId: input.projectId,
            repository: remote.repository,
            number: input.number,
            headSha: refs.headSha,
            baseSha: refs.baseSha,
            source,
            files,
            additions: files.reduce((sum, file) => sum + file.additions, 0),
            deletions: files.reduce((sum, file) => sum + file.deletions, 0),
            changedFiles,
            truncated:
              source === 'files' &&
              (refs.changedFiles === null ? !complete : refs.changedFiles > files.length)
          },
          fetchedAt: new Date(now()).toISOString()
        }
      } catch (cause) {
        if (cause instanceof GitHubAbortedError && signal.aborted) {
          return { ok: false, error: { kind: 'network', message: DIFF_DEADLINE_MESSAGE } }
        }
        if (cause instanceof DiffTooLargeError) {
          return { ok: false, error: { kind: 'too_large', message: TOO_LARGE_MESSAGE } }
        }
        if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
          options.credentials.invalidate()
        }
        if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
          return notFoundIn(remote, input.number)
        }
        return errorResponse(
          cause,
          'Could not load the pull request changes.',
          'Pull request diff failed.',
          READ_RATE_LIMITED_MESSAGE
        )
      } finally {
        clearTimeout(timer)
      }
    })
  }

  const cachedViewed = createReadCache<PullRequestViewedFilesResponse>({ now, ttlMs })

  /** Every page of the reader's marks, up to GitHub's 3000 files. */
  const readViewed = async (
    credential: GitHubCredential,
    input: PullRequestViewedFilesInput,
    remote: GitHubRemote
  ): Promise<PullRequestViewedFilesResponse> => {
    try {
      const files: PullRequestFileViewed[] = []
      const seen = new Set<string>()
      let first: { nodeId: string; headSha: string } | null = null
      let after: string | null = null
      let truncated = false
      for (let page = 1; ; page += 1) {
        const body = await options.client.query(
          credential,
          pullRequestFilesViewedGraphQlQuery(),
          { owner: remote.owner, name: remote.name, number: input.number, after },
          { interactive: true }
        )
        const decoded = decodePullRequestFilesViewedPage(body)
        if (decoded === null) return notFoundIn(remote, input.number)
        first ??= { nodeId: decoded.nodeId, headSha: decoded.headSha }
        files.push(...decoded.files)
        const next = decoded.nextCursor
        if (next === null) break
        // A cursor handed back twice would page forever.
        if (seen.has(next) || page >= VIEWED_MAX_PAGES) {
          truncated = true
          break
        }
        seen.add(next)
        after = next
      }
      return {
        ok: true,
        viewed: {
          projectId: input.projectId,
          repository: remote.repository,
          number: input.number,
          nodeId: first.nodeId,
          headSha: first.headSha,
          files,
          truncated
        },
        fetchedAt: new Date(now()).toISOString()
      }
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
        options.credentials.invalidate()
      }
      if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
        return notFoundIn(remote, input.number)
      }
      return errorResponse(
        cause,
        'Could not read which files are viewed.',
        'Pull request viewed files failed.',
        READ_RATE_LIMITED_MESSAGE
      )
    }
  }

  const viewedFiles = async (
    input: PullRequestViewedFilesInput
  ): Promise<PullRequestViewedFilesResponse> => {
    const remote = await projectRemote(input)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: VIEWED_AUTH_REQUIRED_MESSAGE } }
    }
    return cachedViewed(readKey(credential, input, remote), input.refresh === true, () =>
      readViewed(credential, input, remote)
    )
  }

  const writeFilesViewed = async (
    input: PullRequestSetFilesViewedInput
  ): Promise<PullRequestSetFilesViewedResponse> => {
    const target: PullRequestViewedFilesInput = {
      projectId: input.projectId,
      repository: input.repository,
      number: input.number
    }
    const remote = await projectRemote(target)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    if (input.paths.length === 0 || input.paths.length > PULL_REQUEST_VIEWED_MAX_PATHS) {
      return { ok: false, error: { kind: 'failed', message: VIEWED_BATCH_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: VIEWED_AUTH_REQUIRED_MESSAGE } }
    }
    const key = readKey(credential, target, remote)
    const read = (): Promise<PullRequestViewedFilesResponse> =>
      readViewed(credential, target, remote)
    // The cached head may be older than the one on screen, so a mismatch is checked past the cache.
    let current = await cachedViewed(key, false, read)
    if (current.ok && current.viewed.headSha !== input.headSha) {
      current = await cachedViewed(key, true, read)
    }
    if (!current.ok) return current
    // A mark is about the code the reader saw; GitHub would put it on whatever the head is now.
    if (current.viewed.headSha !== input.headSha) {
      return { ok: false, error: { kind: 'stale', message: VIEWED_STALE_MESSAGE } }
    }
    if (!current.viewed.truncated) {
      const known = new Set(current.viewed.files.map((file) => file.path))
      if (input.paths.some((path) => !known.has(path))) {
        return { ok: false, error: { kind: 'failed', message: VIEWED_UNKNOWN_PATH_MESSAGE } }
      }
    }
    try {
      for (let start = 0; start < input.paths.length; start += VIEWED_WRITE_BATCH) {
        const mutation = buildSetFilesViewedMutation(
          current.viewed.nodeId,
          input.paths.slice(start, start + VIEWED_WRITE_BATCH),
          input.viewed
        )
        await options.client.query(credential, mutation.query, mutation.variables, {
          interactive: true
        })
      }
      return { ok: true }
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
        options.credentials.invalidate()
      }
      if (isForbidden(cause)) {
        return {
          ok: false,
          error: {
            kind: 'forbidden',
            message: `GitHub did not let this token mark files as viewed in ${remote.repository}. Marking files needs a token that can write to pull requests.`
          }
        }
      }
      if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
        return notFoundIn(remote, input.number)
      }
      return errorResponse(
        cause,
        'Could not update which files are viewed.',
        'Pull request viewed files update failed.',
        READ_RATE_LIMITED_MESSAGE
      )
    } finally {
      // Even a batch that failed part way may have marked some files.
      cachedViewed.forget(key)
    }
  }

  // The last write queued per pull request, viewed marks and conversations alike. A mark and an
  // unmark of one file sent together, or a resolve and an unresolve, would otherwise reach GitHub
  // in no particular order; each waits for the one sent before it.
  const pullRequestWrites = new Map<string, Promise<unknown>>()
  const queueWrite = <R>(
    target: { readonly projectId: string; readonly repository: string; readonly number: number },
    write: () => Promise<R>
  ): Promise<R> => {
    const key = JSON.stringify([target.projectId, target.repository.toLowerCase(), target.number])
    const previous = pullRequestWrites.get(key) ?? Promise.resolve()
    const written = previous.then(write)
    const settled = written.catch(() => undefined)
    pullRequestWrites.set(key, settled)
    void settled.then(() => {
      if (pullRequestWrites.get(key) === settled) pullRequestWrites.delete(key)
    })
    return written
  }

  const setFilesViewed = (
    input: PullRequestSetFilesViewedInput
  ): Promise<PullRequestSetFilesViewedResponse> => queueWrite(input, () => writeFilesViewed(input))

  const cachedThreads = createReadCache<PullRequestReviewThreadsResponse>({ now, ttlMs })

  /** Every page of conversations, up to ten pages of fifty. */
  const readThreads = async (
    credential: GitHubCredential,
    input: PullRequestReviewThreadsInput,
    remote: GitHubRemote
  ): Promise<PullRequestReviewThreadsResponse> => {
    try {
      const threads: PullRequestReviewThread[] = []
      const seen = new Set<string>()
      let after: string | null = null
      let truncated = false
      for (let page = 1; ; page += 1) {
        const body = await options.client.query(
          credential,
          pullRequestReviewThreadsGraphQlQuery(),
          { owner: remote.owner, name: remote.name, number: input.number, after },
          { interactive: true }
        )
        const decoded = decodePullRequestReviewThreadsPage(body)
        if (decoded === null) return notFoundIn(remote, input.number)
        threads.push(...decoded.threads)
        const next = decoded.nextCursor
        if (next === null) break
        // A cursor handed back twice would page forever.
        if (seen.has(next) || page >= REVIEW_THREADS_MAX_PAGES) {
          truncated = true
          break
        }
        seen.add(next)
        after = next
      }
      return {
        ok: true,
        threads: {
          projectId: input.projectId,
          repository: remote.repository,
          number: input.number,
          threads,
          truncated
        },
        fetchedAt: new Date(now()).toISOString()
      }
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
        options.credentials.invalidate()
      }
      if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
        return notFoundIn(remote, input.number)
      }
      return errorResponse(
        cause,
        'Could not read the review conversations.',
        'Pull request review threads failed.',
        READ_RATE_LIMITED_MESSAGE
      )
    }
  }

  const reviewThreads = async (
    input: PullRequestReviewThreadsInput
  ): Promise<PullRequestReviewThreadsResponse> => {
    const remote = await projectRemote(input)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: THREADS_AUTH_REQUIRED_MESSAGE } }
    }
    return cachedThreads(readKey(credential, input, remote), input.refresh === true, () =>
      readThreads(credential, input, remote)
    )
  }

  /**
   * One write to one conversation: only to a thread GitHub lists for this pull
   * request, only when GitHub says the reader may (`allowed` names why not),
   * and the conversations are read afresh afterwards.
   */
  const writeThread = async (
    input: {
      readonly projectId: string
      readonly repository: string
      readonly number: number
      readonly threadId: string
    },
    write: {
      readonly allowed: (thread: PullRequestReviewThread) => string | null
      readonly document: { readonly query: string; readonly variables: Record<string, unknown> }
      readonly forbidden: (repository: string) => string
      readonly failed: string
      readonly logLabel: string
    }
  ): Promise<PullRequestReviewThreadWriteResponse> => {
    const target: PullRequestReviewThreadsInput = {
      projectId: input.projectId,
      repository: input.repository,
      number: input.number
    }
    const remote = await projectRemote(target)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return {
        ok: false,
        error: { kind: 'auth_required', message: THREAD_WRITE_AUTH_REQUIRED_MESSAGE }
      }
    }
    const key = readKey(credential, target, remote)
    const read = (): Promise<PullRequestReviewThreadsResponse> =>
      readThreads(credential, target, remote)
    const find = (response: PullRequestReviewThreadsResponse): PullRequestReviewThread | null =>
      response.ok
        ? (response.threads.threads.find((thread) => thread.id === input.threadId) ?? null)
        : null
    // A conversation started since the cached read is only in a fresh one.
    let current = await cachedThreads(key, false, read)
    if (current.ok && find(current) === null) current = await cachedThreads(key, true, read)
    if (!current.ok) return current
    const thread = find(current)
    if (thread === null) {
      return { ok: false, error: { kind: 'failed', message: THREAD_UNKNOWN_MESSAGE } }
    }
    const refusal = write.allowed(thread)
    if (refusal !== null) return { ok: false, error: { kind: 'failed', message: refusal } }
    try {
      await options.client.query(credential, write.document.query, write.document.variables, {
        interactive: true
      })
      return { ok: true }
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
        options.credentials.invalidate()
      }
      if (isForbidden(cause)) {
        return {
          ok: false,
          error: { kind: 'forbidden', message: write.forbidden(remote.repository) }
        }
      }
      if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
        return { ok: false, error: { kind: 'not_found', message: THREAD_GONE_MESSAGE } }
      }
      return errorResponse(cause, write.failed, write.logLabel, READ_RATE_LIMITED_MESSAGE)
    } finally {
      // A write that failed may still have landed.
      cachedThreads.forget(key)
    }
  }

  const replyToReviewThread = (
    input: PullRequestReplyToReviewThreadInput
  ): Promise<PullRequestReviewThreadWriteResponse> => {
    if (
      input.body.trim().length === 0 ||
      input.body.length > PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH
    ) {
      return Promise.resolve({ ok: false, error: { kind: 'failed', message: REPLY_BODY_MESSAGE } })
    }
    return queueWrite(input, () =>
      writeThread(input, {
        allowed: (thread) =>
          thread.viewerCanReply ? null : 'GitHub does not let you reply to this conversation.',
        document: buildReplyToReviewThreadMutation(input.threadId, input.body),
        forbidden: (repository) =>
          `GitHub did not let this token reply in ${repository}. Replying needs a token that can write to pull requests.`,
        failed: 'Could not send the reply.',
        logLabel: 'Pull request review thread reply failed.'
      })
    )
  }

  const setReviewThreadResolved = (
    input: PullRequestSetReviewThreadResolvedInput
  ): Promise<PullRequestReviewThreadWriteResponse> =>
    queueWrite(input, () =>
      writeThread(input, {
        allowed: (thread) => {
          if (input.resolved) {
            return thread.viewerCanResolve
              ? null
              : 'GitHub does not let you resolve this conversation.'
          }
          return thread.viewerCanUnresolve
            ? null
            : 'GitHub does not let you reopen this conversation.'
        },
        document: buildSetReviewThreadResolvedMutation(input.threadId, input.resolved),
        forbidden: (repository) =>
          `GitHub did not let this token resolve conversations in ${repository}. Resolving needs a token that can write to pull requests.`,
        failed: input.resolved
          ? 'Could not resolve the conversation.'
          : 'Could not reopen the conversation.',
        logLabel: 'Pull request review thread resolve failed.'
      })
    )

  const writeReview = async (
    input: PullRequestSubmitReviewInput
  ): Promise<PullRequestSubmitReviewResponse> => {
    const target: PullRequestDetailInput = {
      projectId: input.projectId,
      repository: input.repository,
      number: input.number
    }
    const remote = await projectRemote(target)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: REVIEW_AUTH_REQUIRED_MESSAGE } }
    }
    const key = readKey(credential, target, remote)
    let sent = false
    try {
      // GitHub takes any commit of the pull request and would place the comments on it as
      // outdated, so a head that moved since the diff on screen is refused here.
      const pullRequestPath = `repos/${encodeURIComponent(remote.owner)}/${encodeURIComponent(remote.name)}/pulls/${input.number}`
      const refs = decodePullRequestRefs(
        (
          await options.rest.get(credential, pullRequestPath, {
            accept: JSON_ACCEPT,
            maxBytes: REFS_MAX_BYTES
          })
        ).body
      )
      if (refs.headSha !== input.headSha) {
        return { ok: false, error: { kind: 'stale', message: REVIEW_STALE_MESSAGE } }
      }
      sent = true
      const answer = await options.rest.post(
        credential,
        pullRequestReviewsPath(remote, input.number),
        {
          body: buildPullRequestReviewRequest(input),
          maxBytes: REVIEW_ANSWER_MAX_BYTES
        }
      )
      return { ok: true, state: decodePullRequestReviewAnswer(answer.body)?.state ?? null }
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
        options.credentials.invalidate()
      }
      if (isForbidden(cause)) {
        return {
          ok: false,
          error: {
            kind: 'forbidden',
            message: `GitHub did not let this token review pull requests in ${remote.repository}. Reviewing needs a token that can write to pull requests.`
          }
        }
      }
      if (cause instanceof GitHubApiError && cause.kind === 'failed' && cause.status === 422) {
        // A comment on a line the head GitHub holds has no place for; a fresh diff may fix it.
        if (cause.detail !== undefined && REVIEW_PLACEMENT_REFUSAL.test(cause.detail)) {
          return { ok: false, error: { kind: 'stale', message: REVIEW_UNPLACED_MESSAGE } }
        }
        // Anything else (a pending review already open on GitHub, …) a refresh would not fix.
        const reason = cause.detail?.replace(/[.\s]+$/u, '')
        return {
          ok: false,
          error: {
            kind: 'refused',
            message:
              reason === undefined || reason.length === 0
                ? 'GitHub refused this review.'
                : `GitHub refused this review: ${reason}.`
          }
        }
      }
      if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
        return notFoundIn(remote, input.number)
      }
      return errorResponse(
        cause,
        'Could not send the review.',
        'Pull request review failed.',
        READ_RATE_LIMITED_MESSAGE
      )
    } finally {
      // A review that failed may still have landed; either way its comments and verdict show.
      if (sent) {
        cachedThreads.forget(key)
        cachedDetail.forget(key)
      }
    }
  }

  const submitReview = (
    input: PullRequestSubmitReviewInput
  ): Promise<PullRequestSubmitReviewResponse> => {
    const refusal = pullRequestSubmitReviewRefusal(input)
    if (refusal !== null) {
      return Promise.resolve({ ok: false, error: { kind: 'failed', message: refusal } })
    }
    return queueWrite(input, () => writeReview(input))
  }

  const writeMerge = async (input: PullRequestMergeInput): Promise<PullRequestMergeResponse> => {
    const target: PullRequestDetailInput = {
      projectId: input.projectId,
      repository: input.repository,
      number: input.number
    }
    const remote = await projectRemote(target)
    if (remote === null) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: MERGE_AUTH_REQUIRED_MESSAGE } }
    }
    const refusedFor = (reason: string | undefined): PullRequestMergeResponse => {
      const trimmed = reason?.replace(/[.\s]+$/u, '')
      return {
        ok: false,
        error: {
          kind: 'refused',
          message:
            trimmed === undefined || trimmed.length === 0
              ? 'GitHub refused the merge.'
              : `GitHub refused the merge: ${trimmed}.`
        }
      }
    }
    try {
      const answer = await options.rest.put(
        credential,
        `repos/${encodeURIComponent(remote.owner)}/${encodeURIComponent(remote.name)}/pulls/${input.number}/merge`,
        {
          // `sha` makes GitHub refuse (409) a head that moved since the reader saw it.
          body: { merge_method: 'squash', sha: input.headSha },
          maxBytes: MERGE_ANSWER_MAX_BYTES
        }
      )
      const merged = decodeMergeAnswer(answer.body)
      if (merged.merged === false) return refusedFor(merged.message ?? undefined)
      return { ok: true, sha: merged.sha }
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
        options.credentials.invalidate()
      }
      if (isForbidden(cause)) {
        return {
          ok: false,
          error: {
            kind: 'forbidden',
            message: `GitHub did not let this token merge pull requests in ${remote.repository}. Merging needs a token that can write to the repository.`
          }
        }
      }
      if (cause instanceof GitHubApiError && cause.kind === 'not_found') {
        return notFoundIn(remote, input.number)
      }
      // 405 (not mergeable, branch protection), 409 (the head moved), 422 and the like.
      if (cause instanceof GitHubApiError && cause.kind === 'failed') {
        return refusedFor(cause.detail)
      }
      return errorResponse(
        cause,
        'Could not merge the pull request.',
        'Pull request merge failed.',
        READ_RATE_LIMITED_MESSAGE
      )
    } finally {
      // A merge that failed may still have landed; either way the next read asks GitHub.
      cachedDetail.forget(readKey(credential, target, remote))
    }
  }

  const merge = (input: PullRequestMergeInput): Promise<PullRequestMergeResponse> =>
    queueWrite(input, () => writeMerge(input))

  const cachedForBranch = createReadCache<PullRequestForBranchResponse>({ now, ttlMs })

  const pullRequestForBranch = async (
    input: PullRequestForBranchInput
  ): Promise<PullRequestForBranchResponse> => {
    const refresh = input.refresh === true
    const project = (await options.listProjects()).find((entry) => entry.id === input.projectId)
    if (project === undefined) {
      return { ok: false, error: { kind: 'project_not_found', message: PROJECT_GONE_MESSAGE } }
    }
    const remote = await options.resolver.resolve(project.workspaceRoot, { refresh })
    if (remote === null) {
      return { ok: false, error: { kind: 'no_github_remote', message: NO_GITHUB_REMOTE_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: BRANCH_AUTH_REQUIRED_MESSAGE } }
    }
    const headSha = input.headSha?.toLowerCase() ?? null
    const key = JSON.stringify([
      credential.fingerprint,
      project.id,
      remote.repository.toLowerCase(),
      input.branch,
      headSha
    ])
    return cachedForBranch(key, refresh, async () => {
      const none: PullRequestForBranchResponse = {
        ok: true,
        repository: remote.repository,
        pullRequest: null,
        fetchedAt: new Date(now()).toISOString()
      }
      const query = buildPullRequestSearchQuery({
        repositories: [remote.repository],
        state: 'all',
        involvement: 'all',
        viewer: '@me',
        head: input.branch
      })
      if (query === null) return none
      try {
        const body = await options.client.query(
          credential,
          pullRequestSearchGraphQlQuery(BRANCH_SEARCH_ROWS),
          { q: query },
          { interactive: true }
        )
        const page = decodePullRequestSearch(body)
        if (page === null) throw new GitHubApiError('failed', 'GitHub answered with no search.')
        const match = branchPullRequest(page.items, remote.repository, input.branch, headSha)
        if (match === null) return none
        const read = await detail({
          projectId: project.id,
          repository: remote.repository,
          number: match.number,
          refresh
        })
        if (!read.ok) {
          // Gone between the search and the read: as good as none.
          return read.error.kind === 'not_found' ? none : { ok: false, error: read.error }
        }
        return { ...none, pullRequest: read.detail, fetchedAt: read.fetchedAt }
      } catch (cause) {
        if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
          options.credentials.invalidate()
        }
        return errorResponse(
          cause,
          "Could not find this branch's pull request.",
          'Pull request for branch failed.',
          READ_RATE_LIMITED_MESSAGE
        )
      }
    })
  }

  return {
    pullRequestForBranch,
    list,
    detail,
    diff,
    viewedFiles,
    setFilesViewed,
    reviewThreads,
    replyToReviewThread,
    setReviewThreadResolved,
    submitReview,
    merge
  }
}
