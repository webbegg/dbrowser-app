/**
 * The pull request list for the whole workspace, in the main process so the
 * token never reaches the renderer. Following the upstream pull request
 * service:
 *
 * 1. every project's GitHub repository is resolved from `git remote -v`
 *    (twelve at a time) and deduplicated by `owner/repo`, so a repository
 *    cloned twice is listed once, under the first project;
 * 2. the repositories are read with one GitHub search per hundred;
 * 3. a search GitHub could not run reports its projects in `errors[]` rather
 *    than failing the page, while a refused token, a rate limit or a network
 *    failure answers the whole request with that error;
 * 4. answers are cached for 30 s per question; `refresh` asks again.
 *
 * `detail` reads one pull request in full, for the detail view, only from the
 * repository the project's remote names, with the same cache and errors.
 * `diff` reads its changes the same way: the unified diff up to a size cap,
 * or GitHub's paged file list when the diff is too large to serve, all within
 * one four-minute budget.
 *
 * Background reads (window focus, the interval) may use the cache and do not
 * spend the quota's reserve; everything else is a read the reader asked for.
 */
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
  chunkRepositories,
  decodePullRequestSearch,
  pullRequestSearchGraphQlQuery,
  type GitHubPullRequestSearchItem
} from './github/gitHubPullRequestSearch'
import {
  decodePullRequestFilesPage,
  decodePullRequestRefs,
  parseUnifiedDiff
} from './github/gitHubPullRequestDiff'
import type { GitHubRemote } from './github/gitHubRemote'
import type { GitHubRepositoryResolver } from './github/gitHubRepositoryResolver'
import type { GitHubRestClient } from './github/gitHubRestClient'

const CACHE_TTL_MS = 30_000
const RESOLVE_CONCURRENCY = 12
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
/** Diffs are large, so only the latest few are kept, and only while their patches fit the budget. */
const DIFF_CACHE_ENTRIES = 4
/** Characters of patches and paths held across cached diffs; an answer larger than this is not kept. */
const DIFF_CACHE_MAX_BYTES = 48 * 1024 * 1024

export interface PullRequestService {
  list(
    input: PullRequestListInput,
    options?: { readonly refresh?: boolean }
  ): Promise<PullRequestListResponse>
  /** One pull request in full; `refresh` skips the cache. */
  detail(input: PullRequestDetailInput): Promise<PullRequestDetailResponse>
  /** One pull request's changes, file by file; `refresh` skips the cache. */
  diff(input: PullRequestDiffInput): Promise<PullRequestDiffResponse>
}

interface WorkspaceRepository {
  readonly repository: string
  readonly projects: ReadonlyArray<Project>
}

const AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to list pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const DETAIL_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to open pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const DIFF_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to read pull request changes: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const NOT_IN_PROJECT_MESSAGE = 'This pull request does not belong to the project.'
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
function createReadCache<R extends { readonly ok: boolean }>(options: {
  readonly now: () => number
  readonly ttlMs: number
  readonly maxEntries?: number
  readonly maxWeight?: number
  readonly weigh?: (response: R) => number
}): (key: string, refresh: boolean, read: () => Promise<R>) => Promise<R> {
  const held = new Map<string, { response: R; at: number; sequence: number; weight: number }>()
  const inFlight = new Map<string, Promise<R>>()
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
  return (key, refresh, read) => {
    const entry = held.get(key)
    if (!refresh && entry !== undefined && options.now() - entry.at < options.ttlMs) {
      return Promise.resolve(entry.response)
    }
    const pending = inFlight.get(key)
    if (pending !== undefined && !refresh) return pending
    const sequence = ++started
    const run = read().then((response) => {
      // An answer stored by a read that started later is newer than this one.
      if (response.ok && sequence >= (held.get(key)?.sequence ?? 0)) {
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

async function mapWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await run(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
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

  const resolveRepositories = async (
    projects: ReadonlyArray<Project>,
    refresh: boolean
  ): Promise<WorkspaceRepository[]> => {
    const remotes = await mapWithConcurrency(projects, RESOLVE_CONCURRENCY, (project) =>
      options.resolver.resolve(project.workspaceRoot, { refresh })
    )
    const byRepository = new Map<string, { repository: string; projects: Project[] }>()
    projects.forEach((project, index) => {
      const remote = remotes[index]
      if (!remote) return
      const key = remote.repository.toLowerCase()
      const held = byRepository.get(key)
      if (held) held.projects.push(project)
      else byRepository.set(key, { repository: remote.repository, projects: [project] })
    })
    return [...byRepository.values()]
  }

  const read = async (
    input: PullRequestListInput,
    credential: GitHubCredential,
    repositories: ReadonlyArray<WorkspaceRepository>,
    projectCount: number,
    interactive: boolean
  ): Promise<PullRequestListResult> => {
    // A search that names the reader needs their login first; otherwise the
    // search answer carries it.
    let viewer: string | null = isAboutViewer(input)
      ? await options.viewer.login(credential, { interactive })
      : null
    const byRepository = new Map(
      repositories.map((entry) => [entry.repository.toLowerCase(), entry.projects[0]!])
    )
    const entries: PullRequestListEntry[] = []
    const errors: PullRequestListProjectError[] = []
    let truncated = false
    for (const chunk of chunkRepositories(repositories)) {
      const query = buildPullRequestSearchQuery({
        repositories: chunk.map((entry) => entry.repository),
        state: input.state,
        involvement: input.involvement ?? 'all',
        viewer: viewer ?? '@me',
        query: input.query,
        filters: input.filters
      })
      if (query === null) continue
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
        truncated ||= page.hasNextPage
        for (const item of page.items) {
          const project = byRepository.get(item.repository.toLowerCase())
          if (project) entries.push(toEntry(item, project, viewer))
        }
      } catch (cause) {
        if (
          cause instanceof GitHubApiError &&
          (cause.kind === 'failed' || cause.kind === 'not_found')
        ) {
          for (const entry of chunk) {
            for (const project of entry.projects) {
              errors.push({
                projectId: project.id,
                projectTitle: project.title,
                message: cause.message
              })
            }
          }
          continue
        }
        throw cause
      }
    }
    return {
      entries: entries.toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
      viewers: viewer === null ? {} : { [GITHUB_HOST]: viewer },
      errors,
      truncated,
      projectCount,
      repositoryCount: repositories.length,
      fetchedAt: new Date(now()).toISOString()
    }
  }

  const list = async (
    input: PullRequestListInput,
    listOptions?: { readonly refresh?: boolean }
  ): Promise<PullRequestListResponse> => {
    const refresh = listOptions?.refresh === true
    const interactive = input.background !== true
    const allProjects = await options.listProjects()
    const projects =
      input.projectId === undefined
        ? allProjects
        : allProjects.filter((project) => project.id === input.projectId)
    const empty = (repositoryCount: number): PullRequestListResponse => ({
      ok: true,
      result: {
        entries: [],
        viewers: {},
        errors: [],
        truncated: false,
        projectCount: projects.length,
        repositoryCount,
        fetchedAt: new Date(now()).toISOString()
      }
    })
    if (projects.length === 0) return empty(0)

    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: AUTH_REQUIRED_MESSAGE } }
    }
    const repositories = await resolveRepositories(projects, refresh)
    if (repositories.length === 0) return empty(0)

    const key = JSON.stringify({
      credential: credential.fingerprint,
      state: input.state,
      involvement: input.involvement ?? 'all',
      filters: input.filters ?? {},
      query: input.query?.trim() ?? '',
      projects: projects.map((project) => project.id),
      repositories: repositories.map((entry) => entry.repository.toLowerCase())
    })
    const held = cache.get(key)
    if (!refresh && held !== undefined && now() - held.at < ttlMs) {
      return { ok: true, result: held.result }
    }
    const pending = inFlight.get(key)
    if (pending !== undefined && !refresh) return pending

    const run = (async (): Promise<PullRequestListResponse> => {
      try {
        const result = await read(input, credential, repositories, projects.length, interactive)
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

  return { list, detail, diff }
}
