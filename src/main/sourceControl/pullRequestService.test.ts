import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import type { PullRequestListInput } from '@shared/contracts/pullRequestList'
import type { GitHubCredential } from './github/gitHubCredentials'
import { createGitHubViewerCache } from './github/gitHubAuth'
import { GitHubApiError, type GitHubGraphQlClient } from './github/gitHubGraphQlClient'
import { parseGitHubRemoteUrl, type GitHubRemote } from './github/gitHubRemote'
import { createPullRequestService } from './pullRequestService'

const NOW = Date.parse('2026-10-14T12:00:00Z')
const CREDENTIAL: GitHubCredential = { token: 'ghp_secret', source: 'env', fingerprint: 'f1' }

function project(id: string, title = id): Project {
  return {
    id,
    title,
    workspaceRoot: `/repo/${id}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    lastOpenedAt: '2026-10-01T00:00:00.000Z'
  }
}

function remote(url: string): GitHubRemote {
  const locator = parseGitHubRemoteUrl(url)
  if (!locator) throw new Error(`not a GitHub remote: ${url}`)
  return { ...locator, remoteName: 'origin' }
}

function node(
  repository: string,
  number: number,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    number,
    title: `PR ${number}`,
    url: `https://github.com/${repository}/pull/${number}`,
    author: { login: 'octocat', avatarUrl: null, name: null },
    headRefName: `feat/${number}`,
    baseRefName: 'main',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    latestReviews: { nodes: [] },
    additions: 1,
    deletions: 1,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: `2026-10-0${Math.min(number, 9)}T00:00:00Z`,
    mergedAt: null,
    repository: { nameWithOwner: repository },
    reviewRequests: { nodes: [] },
    labels: { nodes: [] },
    commits: { nodes: [] },
    ...overrides
  }
}

function searchAnswer(nodes: unknown[], hasNextPage = false, viewer = 'bilal'): unknown {
  return { data: { viewer: { login: viewer }, search: { pageInfo: { hasNextPage }, nodes } } }
}

interface Setup {
  projects?: Project[]
  remotes?: Record<string, string | null>
  credential?: GitHubCredential | null
  answer?: (query: string, variables: Record<string, unknown>) => Promise<unknown>
  now?: () => number
}

function setup(options: Setup = {}): {
  service: ReturnType<typeof createPullRequestService>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  resolver: { resolve: ReturnType<typeof vi.fn> }
  query: ReturnType<typeof vi.fn<GitHubGraphQlClient['query']>>
  searches: () => string[]
} {
  const projects = options.projects ?? [project('web'), project('api')]
  const remotes = options.remotes ?? {
    '/repo/web': 'git@github.com:acme/web.git',
    '/repo/api': 'https://github.com/acme/api.git'
  }
  const credentials = {
    get: vi.fn(async () => (options.credential === undefined ? CREDENTIAL : options.credential)),
    invalidate: vi.fn()
  }
  const resolver = {
    resolve: vi.fn(async (root: string) => {
      const url = remotes[root]
      return url ? remote(url) : null
    })
  }
  const query = vi.fn<GitHubGraphQlClient['query']>(async (_credential, document, variables) =>
    options.answer
      ? options.answer(document, variables ?? {})
      : document.includes('search(')
        ? searchAnswer([node('acme/web', 1), node('acme/api', 2)])
        : { data: { viewer: { login: 'bilal' } } }
  )
  const client: GitHubGraphQlClient = { query }
  const service = createPullRequestService({
    listProjects: async () => projects,
    credentials,
    resolver,
    client,
    // The list and the detail read GraphQL only.
    rest: {
      get: async () => {
        throw new Error('unexpected REST read')
      },
      post: async () => {
        throw new Error('unexpected REST write')
      }
    },
    viewer: createGitHubViewerCache({ client, now: options.now ?? (() => NOW) }),
    now: options.now ?? (() => NOW)
  })
  const searches = (): string[] =>
    query.mock.calls
      .filter(([, document]) => document.includes('search('))
      .map(([, , variables]) => String(variables?.q))
  return { service, credentials, resolver, query, searches }
}

const OPEN: PullRequestListInput = { state: 'open' }

describe('createPullRequestService', () => {
  it('answers an empty workspace without asking for a credential', async () => {
    const { service, credentials } = setup({ projects: [] })
    const response = await service.list(OPEN)
    expect(response).toMatchObject({ ok: true, result: { entries: [], projectCount: 0 } })
    expect(credentials.get).not.toHaveBeenCalled()
  })

  it('asks the reader to connect GitHub when there is no credential', async () => {
    const { service, query } = setup({ credential: null })
    const response = await service.list(OPEN)
    expect(response).toMatchObject({ ok: false, error: { kind: 'auth_required' } })
    expect(query).not.toHaveBeenCalled()
  })

  it('reads every repository in one search and maps rows onto their projects', async () => {
    const { service, searches } = setup()
    const response = await service.list(OPEN)
    expect(searches()).toEqual(['is:pr is:open sort:updated-desc repo:acme/web repo:acme/api'])
    if (!response.ok) throw new Error('expected rows')
    expect(response.result).toMatchObject({
      viewers: { 'github.com': 'bilal' },
      truncated: false,
      projectCount: 2,
      repositoryCount: 2,
      fetchedAt: new Date(NOW).toISOString(),
      errors: []
    })
    expect(
      response.result.entries.map((entry) => [entry.number, entry.projectId, entry.repository])
    ).toEqual([
      [2, 'api', 'acme/api'],
      [1, 'web', 'acme/web']
    ])
    expect(response.result.entries[0]).toMatchObject({
      provider: 'github',
      host: 'github.com',
      projectTitle: 'api',
      viewerReviewRequested: false
    })
  })

  it('lists a repository cloned twice once, under the first project', async () => {
    const { service, searches } = setup({
      projects: [project('one'), project('two'), project('notes')],
      remotes: {
        '/repo/one': 'git@github.com:acme/web.git',
        '/repo/two': 'https://github.com/ACME/WEB',
        '/repo/notes': null
      },
      answer: async (document) =>
        document.includes('search(') ? searchAnswer([node('acme/web', 1)]) : {}
    })
    const response = await service.list(OPEN)
    expect(searches()).toEqual(['is:pr is:open sort:updated-desc repo:acme/web'])
    expect(response).toMatchObject({
      ok: true,
      result: { projectCount: 3, repositoryCount: 1, entries: [{ projectId: 'one' }] }
    })
  })

  it('answers no GitHub repository without a search', async () => {
    const { service, query } = setup({ remotes: {} })
    expect(await service.list(OPEN)).toMatchObject({
      ok: true,
      result: { entries: [], projectCount: 2, repositoryCount: 0 }
    })
    expect(query).not.toHaveBeenCalled()
  })

  it('narrows to one project', async () => {
    const { service, searches } = setup()
    await service.list({ state: 'open', projectId: 'api' })
    expect(searches()).toEqual(['is:pr is:open sort:updated-desc repo:acme/api'])
  })

  it('batches a hundred repositories per search and says when the host has more', async () => {
    const projects = Array.from({ length: 150 }, (_, index) => project(`p${index}`))
    const remotes = Object.fromEntries(
      projects.map((entry, index) => [entry.workspaceRoot, `git@github.com:acme/r${index}.git`])
    )
    const { service, searches } = setup({
      projects,
      remotes,
      answer: async (document, variables) =>
        document.includes('search(')
          ? searchAnswer([], String(variables.q).includes('repo:acme/r0 '))
          : {}
    })
    const response = await service.list(OPEN)
    expect(searches().map((search) => search.match(/repo:/g)?.length)).toEqual([100, 50])
    expect(response).toMatchObject({ ok: true, result: { truncated: true, repositoryCount: 150 } })
  })

  it('asks who the reader is before a search that names them', async () => {
    const { service, searches, query } = setup()
    await service.list({ state: 'open', involvement: 'authored', filters: { author: 'me' } })
    expect(query.mock.calls[0]?.[1]).toBe('query { viewer { login } }')
    expect(searches()).toEqual([
      'is:pr is:open author:bilal author:"bilal" sort:updated-desc repo:acme/web repo:acme/api'
    ])
  })

  it('flags rows that ask the reader (not a team) for a review', async () => {
    const { service } = setup({
      answer: async (document) =>
        document.includes('search(')
          ? searchAnswer([
              node('acme/web', 1, {
                reviewRequests: { nodes: [{ requestedReviewer: { login: 'Bilal' } }] }
              }),
              node('acme/web', 2, {
                author: { login: 'bilal' },
                reviewRequests: { nodes: [{ requestedReviewer: { login: 'bilal' } }] }
              }),
              node('acme/web', 3, {
                reviewRequests: { nodes: [{ requestedReviewer: { slug: 'core' } }] }
              })
            ])
          : {}
    })
    const response = await service.list(OPEN)
    if (!response.ok) throw new Error('expected rows')
    expect(
      response.result.entries.map((entry) => [entry.number, entry.viewerReviewRequested])
    ).toEqual([
      [3, false],
      [2, false],
      [1, true]
    ])
  })

  it('serves the same question from a 30 second cache, and refresh asks again', async () => {
    let now = NOW
    const { service, searches } = setup({ now: () => now })
    await service.list(OPEN)
    now = NOW + 29_000
    await service.list({ ...OPEN, background: true })
    expect(searches()).toHaveLength(1)
    await service.list({ state: 'closed' })
    expect(searches()).toHaveLength(2)
    await service.list(OPEN, { refresh: true })
    expect(searches()).toHaveLength(3)
    now = NOW + 60_000
    await service.list(OPEN)
    expect(searches()).toHaveLength(4)
  })

  it('reads in the background without spending the reserve, and in the foreground with it', async () => {
    const { service, query } = setup()
    await service.list({ ...OPEN, background: true })
    await service.list({ state: 'merged' })
    const options = query.mock.calls
      .filter(([, document]) => document.includes('search('))
      .map(([, , , callOptions]) => callOptions?.interactive)
    expect(options).toEqual([false, true])
  })

  it('maps a refused token, a rate limit and an unreachable host to their kinds', async () => {
    const refused = setup({
      answer: async () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token.')
      }
    })
    expect(await refused.service.list(OPEN)).toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(refused.credentials.invalidate).toHaveBeenCalled()

    const limited = setup({
      answer: async () => {
        throw new GitHubApiError('rate_limited', 'Rate limited.', NOW + 60_000)
      }
    })
    expect(await limited.service.list(OPEN)).toEqual({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: expect.stringContaining('rate limit'),
        retryAt: new Date(NOW + 60_000).toISOString()
      }
    })

    const offline = setup({
      answer: async () => {
        throw new GitHubApiError('network', 'Could not reach GitHub.')
      }
    })
    expect(await offline.service.list(OPEN)).toMatchObject({
      ok: false,
      error: { kind: 'network' }
    })
    // A failure is never cached: the next read asks again.
    await offline.service.list(OPEN)
    expect(offline.query).toHaveBeenCalledTimes(2)
  })

  it('reports the projects of a search GitHub could not run, and keeps the others', async () => {
    const projects = Array.from({ length: 101 }, (_, index) => project(`p${index}`))
    const remotes = Object.fromEntries(
      projects.map((entry, index) => [entry.workspaceRoot, `git@github.com:acme/r${index}.git`])
    )
    const { service } = setup({
      projects,
      remotes,
      answer: async (document, variables) => {
        if (!document.includes('search(')) return {}
        if (String(variables.q).includes('repo:acme/r100')) {
          throw new GitHubApiError('failed', 'Something went wrong')
        }
        return searchAnswer([node('acme/r0', 1)])
      }
    })
    const response = await service.list(OPEN)
    if (!response.ok) throw new Error('expected rows')
    expect(response.result.entries.map((entry) => entry.number)).toEqual([1])
    expect(response.result.errors).toEqual([
      { projectId: 'p100', projectTitle: 'p100', message: 'Something went wrong' }
    ])
  })
})

function detailAnswer(overrides: Record<string, unknown> = {}): unknown {
  return {
    data: {
      repository: {
        viewerPermission: 'READ',
        pullRequest: {
          id: 'PR_1',
          number: 7,
          title: 'PR 7',
          url: 'https://github.com/acme/web/pull/7',
          body: '',
          state: 'OPEN',
          isDraft: false,
          mergeable: 'MERGEABLE',
          reviewDecision: null,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-02T00:00:00Z',
          mergedAt: null,
          closedAt: null,
          headRefName: 'feat/7',
          baseRefName: 'main',
          headRefOid: 'a'.repeat(40),
          baseRefOid: 'b'.repeat(40),
          viewerDidAuthor: true,
          author: { login: 'octocat' },
          latestReviews: { nodes: [] },
          reviewRequests: { nodes: [] },
          labels: { nodes: [] },
          commits: { nodes: [] },
          ...overrides
        }
      }
    }
  }
}

describe('createPullRequestService detail', () => {
  const INPUT = { projectId: 'web', repository: 'acme/web', number: 7 }

  it('reads one pull request of the project repository with its variables', async () => {
    const { service, query } = setup({ answer: async () => detailAnswer() })
    const response = await service.detail(INPUT)
    expect(response).toMatchObject({
      ok: true,
      fetchedAt: new Date(NOW).toISOString(),
      detail: {
        projectId: 'web',
        repository: 'acme/web',
        number: 7,
        nodeId: 'PR_1',
        viewerPermission: 'read'
      }
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0]?.[2]).toEqual({ owner: 'acme', name: 'web', number: 7 })
    expect(query.mock.calls[0]?.[3]).toEqual({ interactive: true })
  })

  it('matches the repository without regard to case', async () => {
    const { service } = setup({ answer: async () => detailAnswer() })
    const response = await service.detail({ ...INPUT, repository: 'ACME/Web' })
    expect(response).toMatchObject({ ok: true, detail: { repository: 'acme/web' } })
  })

  it('refuses a repository that is not the project remote, without asking GitHub', async () => {
    const { service, query, credentials } = setup()
    const response = await service.detail({ ...INPUT, repository: 'other/repo' })
    expect(response).toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'This pull request does not belong to the project.' }
    })
    expect(query).not.toHaveBeenCalled()
    expect(credentials.get).not.toHaveBeenCalled()
  })

  it('refuses an unknown project and a project without a GitHub remote', async () => {
    const { service, query } = setup({ remotes: { '/repo/web': null } })
    for (const input of [{ ...INPUT, projectId: 'missing' }, INPUT]) {
      const response = await service.detail(input)
      expect(response).toMatchObject({ ok: false, error: { kind: 'not_found' } })
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('asks the reader to connect GitHub when there is no credential', async () => {
    const { service, query } = setup({ credential: null })
    const response = await service.detail(INPUT)
    expect(response).toEqual({
      ok: false,
      error: {
        kind: 'auth_required',
        message:
          'Connect GitHub to open pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
      }
    })
    expect(query).not.toHaveBeenCalled()
  })

  it('answers not_found when GitHub has no such pull request', async () => {
    const { service } = setup({
      answer: async () => ({ data: { repository: { pullRequest: null } } })
    })
    const response = await service.detail(INPUT)
    expect(response).toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'GitHub has no pull request #7 in acme/web.' }
    })
  })

  it('caches a detail for 30 s, and refresh asks again', async () => {
    let now = NOW
    const { service, query } = setup({ answer: async () => detailAnswer(), now: () => now })
    await service.detail(INPUT)
    await service.detail(INPUT)
    expect(query).toHaveBeenCalledTimes(1)
    await service.detail({ ...INPUT, refresh: true })
    expect(query).toHaveBeenCalledTimes(2)
    now += 30_000
    await service.detail(INPUT)
    expect(query).toHaveBeenCalledTimes(3)
  })

  it('shares one read between concurrent askers', async () => {
    const { service, query } = setup({ answer: async () => detailAnswer() })
    const [first, second] = await Promise.all([service.detail(INPUT), service.detail(INPUT)])
    expect(first).toEqual(second)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('drops the credential when GitHub refuses the token', async () => {
    const { service, credentials } = setup({
      answer: async () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
      }
    })
    const response = await service.detail(INPUT)
    expect(response).toMatchObject({ ok: false, error: { kind: 'auth_invalid' } })
    expect(credentials.invalidate).toHaveBeenCalledTimes(1)
  })

  it('maps rate limits and network failures like the list', async () => {
    const retryAt = NOW + 60_000
    const limited = setup({
      answer: async () => {
        throw new GitHubApiError('rate_limited', 'limited', retryAt)
      }
    })
    expect(await limited.service.detail(INPUT)).toMatchObject({
      ok: false,
      error: { kind: 'rate_limited', retryAt: new Date(retryAt).toISOString() }
    })
    const offline = setup({
      answer: async () => {
        throw new GitHubApiError('network', 'Could not reach GitHub. Check your connection.')
      }
    })
    expect(await offline.service.detail(INPUT)).toEqual({
      ok: false,
      error: { kind: 'network', message: 'Could not reach GitHub. Check your connection.' }
    })
  })
})

describe('createPullRequestService detail edge cases', () => {
  const INPUT = { projectId: 'web', repository: 'acme/web', number: 7 }

  it('answers not_found when GitHub reports the number as NOT_FOUND', async () => {
    // GitHub answers HTTP 200 with a NOT_FOUND error, which the client throws as not_found.
    const { service } = setup({
      answer: async () => {
        throw new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
      }
    })
    expect(await service.detail({ ...INPUT, number: 99999 })).toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'GitHub has no pull request #99999 in acme/web.' }
    })
  })

  it('answers not_found when GitHub returns a different pull request number', async () => {
    const { service } = setup({ answer: async () => detailAnswer({ number: 8 }) })
    expect(await service.detail(INPUT)).toMatchObject({ ok: false, error: { kind: 'not_found' } })
  })

  it('resolves the remote again on refresh, like the list', async () => {
    const { service, resolver } = setup({ answer: async () => detailAnswer() })
    await service.detail(INPUT)
    expect(resolver.resolve).toHaveBeenLastCalledWith('/repo/web', { refresh: false })
    await service.detail({ ...INPUT, refresh: true })
    expect(resolver.resolve).toHaveBeenLastCalledWith('/repo/web', { refresh: true })
  })

  it('keeps a refresh shared while an older read finishes', async () => {
    const releases: Array<() => void> = []
    const { service, query } = setup({
      answer: () =>
        new Promise((resolve) => {
          // The older read finds nothing (not cached); the refresh finds the pull request.
          const found = releases.length > 0
          releases.push(() =>
            resolve(found ? detailAnswer() : { data: { repository: { pullRequest: null } } })
          )
        })
    })
    const older = service.detail(INPUT)
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(1))
    const refresh = service.detail({ ...INPUT, refresh: true })
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    releases[0]!()
    await older
    // The refresh is still running: a plain read joins it instead of asking again.
    const joined = service.detail({ ...INPUT, refresh: false })
    // Let the plain read get past its own awaits to the in-flight check while the refresh runs.
    await new Promise((resolve) => setTimeout(resolve, 0))
    releases[1]!()
    await Promise.all([refresh, joined])
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('keeps the refresh answer when an older read finishes after it', async () => {
    const releases: Array<() => void> = []
    const { service, query } = setup({
      answer: () =>
        new Promise((resolve) => {
          const title = releases.length === 0 ? 'Old' : 'New'
          releases.push(() => resolve(detailAnswer({ title })))
        })
    })
    const older = service.detail(INPUT)
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(1))
    const refresh = service.detail({ ...INPUT, refresh: true })
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    releases[1]!()
    expect(await refresh).toMatchObject({ ok: true, detail: { title: 'New' } })
    releases[0]!()
    expect(await older).toMatchObject({ ok: true, detail: { title: 'Old' } })
    expect(await service.detail(INPUT)).toMatchObject({ ok: true, detail: { title: 'New' } })
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('gives the detail its own rate limit copy and keeps the list wording', async () => {
    const { service } = setup({
      answer: async () => {
        throw new GitHubApiError('rate_limited', 'limited')
      }
    })
    expect(await service.detail(INPUT)).toEqual({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'GitHub rate limit reached. Try again once it resets.'
      }
    })
    expect(await service.list(OPEN)).toEqual({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'GitHub rate limit reached. The list reads again once it resets.'
      }
    })
  })

  it('still logs an unexpected list failure as a list failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { service } = setup({
      answer: async () => {
        throw new Error('boom')
      }
    })
    await service.list(OPEN)
    expect(log).toHaveBeenCalledWith('Pull request list failed.', expect.any(Error))
    log.mockRestore()
  })
})
