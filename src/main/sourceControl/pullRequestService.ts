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
 *
 * Background reads (window focus, the interval) may use the cache and do not
 * spend the quota's reserve; everything else is a read the reader asked for.
 */
import type { Project } from '@shared/contracts/project'
import type {
  PullRequestDetailInput,
  PullRequestDetailResponse
} from '@shared/contracts/pullRequestDetail'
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
import type { GitHubRepositoryResolver } from './github/gitHubRepositoryResolver'

const CACHE_TTL_MS = 30_000
const RESOLVE_CONCURRENCY = 12
const GITHUB_HOST = 'github.com'

export interface PullRequestService {
  list(
    input: PullRequestListInput,
    options?: { readonly refresh?: boolean }
  ): Promise<PullRequestListResponse>
  /** One pull request in full; `refresh` skips the cache. */
  detail(input: PullRequestDetailInput): Promise<PullRequestDetailResponse>
}

interface WorkspaceRepository {
  readonly repository: string
  readonly projects: ReadonlyArray<Project>
}

const AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to list pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const DETAIL_AUTH_REQUIRED_MESSAGE =
  'Connect GitHub to open pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
const NOT_IN_PROJECT_MESSAGE = 'This pull request does not belong to the project.'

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
  logLabel = 'Pull request list failed.'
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
            message: 'GitHub rate limit reached. The list reads again once it resets.',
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
  readonly viewer: GitHubViewerCache
  readonly now?: () => number
  readonly cacheTtlMs?: number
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

  const details = new Map<
    string,
    { response: PullRequestDetailResponse & { ok: true }; at: number }
  >()
  const detailsInFlight = new Map<string, Promise<PullRequestDetailResponse>>()

  const detail = async (input: PullRequestDetailInput): Promise<PullRequestDetailResponse> => {
    const project = (await options.listProjects()).find((entry) => entry.id === input.projectId)
    const remote =
      project === undefined
        ? null
        : await options.resolver.resolve(project.workspaceRoot, { refresh: input.refresh === true })
    if (remote === null || remote.repository.toLowerCase() !== input.repository.toLowerCase()) {
      return { ok: false, error: { kind: 'not_found', message: NOT_IN_PROJECT_MESSAGE } }
    }
    const credential = await options.credentials.get()
    if (credential === null) {
      return { ok: false, error: { kind: 'auth_required', message: DETAIL_AUTH_REQUIRED_MESSAGE } }
    }
    const key = JSON.stringify([
      credential.fingerprint,
      input.projectId,
      remote.repository,
      input.number
    ])
    const held = details.get(key)
    if (input.refresh !== true && held !== undefined && now() - held.at < ttlMs) {
      return held.response
    }
    const pending = detailsInFlight.get(key)
    if (pending !== undefined && input.refresh !== true) return pending

    const notFound = (): PullRequestDetailResponse => ({
      ok: false,
      error: {
        kind: 'not_found',
        message: `GitHub has no pull request #${input.number} in ${remote.repository}.`
      }
    })
    const run = (async (): Promise<PullRequestDetailResponse> => {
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
        if (decoded === null) return notFound()
        const response = {
          ok: true as const,
          detail: decoded,
          fetchedAt: new Date(now()).toISOString()
        }
        for (const [cachedKey, cached] of details) {
          if (now() - cached.at >= ttlMs) details.delete(cachedKey)
        }
        details.set(key, { response, at: now() })
        return response
      } catch (cause) {
        if (cause instanceof GitHubApiError && cause.kind === 'auth_invalid') {
          options.credentials.invalidate()
        }
        // A missing number answers HTTP 200 with a NOT_FOUND error, which the client throws.
        if (cause instanceof GitHubApiError && cause.kind === 'not_found') return notFound()
        return errorResponse(
          cause,
          'Could not load the pull request.',
          'Pull request detail failed.'
        )
      }
    })()
    detailsInFlight.set(key, run)
    // A refresh started meanwhile owns the entry by then; only this run's own entry goes.
    void run.finally(() => {
      if (detailsInFlight.get(key) === run) detailsInFlight.delete(key)
    })
    return run
  }

  return { list, detail }
}
