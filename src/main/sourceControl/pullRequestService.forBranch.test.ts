import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import type { GitHubCredential } from './github/gitHubCredentials'
import { createGitHubViewerCache } from './github/gitHubAuth'
import { GitHubApiError, type GitHubGraphQlClient } from './github/gitHubGraphQlClient'
import { parseGitHubRemoteUrl, type GitHubRemote } from './github/gitHubRemote'
import { createPullRequestService } from './pullRequestService'

const NOW = Date.parse('2026-11-02T12:00:00Z')
const CREDENTIAL: GitHubCredential = { token: 'ghp_secret', source: 'env', fingerprint: 'f1' }
const LOCAL_HEAD = 'c'.repeat(40)
const INPUT = { projectId: 'web', branch: 'feat/header' }

const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}

function remote(url: string): GitHubRemote {
  const locator = parseGitHubRemoteUrl(url)
  if (!locator) throw new Error(`not a GitHub remote: ${url}`)
  return { ...locator, remoteName: 'origin' }
}

/** One search row whose head is `feat/header` in acme/web unless overridden. */
function row(number: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    title: `PR ${number}`,
    url: `https://github.com/acme/web/pull/${number}`,
    author: { login: 'octocat' },
    headRefName: 'feat/header',
    headRefOid: 'a'.repeat(40),
    headRepository: { nameWithOwner: 'acme/web' },
    baseRefName: 'main',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    latestReviews: { nodes: [] },
    additions: 1,
    deletions: 1,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T00:00:00Z',
    mergedAt: null,
    repository: { nameWithOwner: 'acme/web' },
    reviewRequests: { nodes: [] },
    labels: { nodes: [] },
    commits: { nodes: [] },
    ...overrides
  }
}

function searchAnswer(rows: unknown[]): unknown {
  return {
    data: { viewer: { login: 'bilal' }, search: { pageInfo: { hasNextPage: false }, nodes: rows } }
  }
}

function detailAnswer(number: number, overrides: Record<string, unknown> = {}): unknown {
  return {
    data: {
      repository: {
        viewerPermission: 'WRITE',
        pullRequest: {
          id: `PR_${number}`,
          number,
          title: `PR ${number}`,
          url: `https://github.com/acme/web/pull/${number}`,
          body: '',
          state: 'OPEN',
          isDraft: false,
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
          reviewDecision: null,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-02T00:00:00Z',
          mergedAt: null,
          closedAt: null,
          headRefName: 'feat/header',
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

function setup(
  options: {
    rows?: unknown[]
    detail?: (number: number) => unknown
    remoteUrl?: string | null
    credential?: GitHubCredential | null
    search?: () => Promise<unknown>
  } = {}
): {
  service: ReturnType<typeof createPullRequestService>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  query: ReturnType<typeof vi.fn<GitHubGraphQlClient['query']>>
  searches: () => string[]
} {
  const credentials = {
    get: vi.fn(async () => (options.credential === undefined ? CREDENTIAL : options.credential)),
    invalidate: vi.fn()
  }
  const remoteUrl =
    options.remoteUrl === undefined ? 'git@github.com:acme/web.git' : options.remoteUrl
  const resolver = {
    resolve: vi.fn(async () => (remoteUrl === null ? null : remote(remoteUrl)))
  }
  const query = vi.fn<GitHubGraphQlClient['query']>(async (_credential, document, variables) => {
    if (document.includes('search(')) {
      return options.search ? options.search() : searchAnswer(options.rows ?? [row(7)])
    }
    const number = Number(variables?.number)
    return options.detail ? options.detail(number) : detailAnswer(number)
  })
  const client: GitHubGraphQlClient = { query }
  const service = createPullRequestService({
    listProjects: async () => [PROJECT],
    activeProjectId: async () => 'web',
    credentials,
    resolver,
    client,
    rest: {
      get: async () => {
        throw new Error('unexpected REST read')
      },
      post: async () => {
        throw new Error('unexpected REST write')
      },
      put: async () => {
        throw new Error('unexpected REST write')
      }
    },
    viewer: createGitHubViewerCache({ client, now: () => NOW }),
    now: () => NOW
  })
  const searches = (): string[] =>
    query.mock.calls
      .filter(([, document]) => document.includes('search('))
      .map(([, , variables]) => String(variables?.q))
  return { service, credentials, query, searches }
}

describe('createPullRequestService pullRequestForBranch', () => {
  it('finds the open pull request whose head is the branch and reads it in full', async () => {
    const { service, searches } = setup()
    const response = await service.pullRequestForBranch(INPUT)
    expect(searches()).toEqual(['is:pr head:feat/header sort:updated-desc repo:acme/web'])
    expect(response).toMatchObject({
      ok: true,
      repository: 'acme/web',
      fetchedAt: new Date(NOW).toISOString(),
      pullRequest: {
        number: 7,
        url: 'https://github.com/acme/web/pull/7',
        headBranch: 'feat/header',
        mergeStateStatus: 'clean'
      }
    })
  })

  it('answers no pull request when the branch has none', async () => {
    const { service, query } = setup({ rows: [] })
    await expect(service.pullRequestForBranch(INPUT)).resolves.toMatchObject({
      ok: true,
      repository: 'acme/web',
      pullRequest: null
    })
    expect(query).toHaveBeenCalledTimes(1)
  })

  it("ignores a fork's pull request from a branch of the same name, and a prefix match", async () => {
    const { service } = setup({
      rows: [
        row(3, { headRepository: { nameWithOwner: 'someone/web' } }),
        row(4, { headRefName: 'feat/header-2' })
      ]
    })
    await expect(service.pullRequestForBranch(INPUT)).resolves.toMatchObject({
      ok: true,
      pullRequest: null
    })
  })

  it('picks the most recently updated open one when several match', async () => {
    const { service } = setup({
      rows: [
        row(9, {
          state: 'MERGED',
          mergedAt: '2026-10-09T00:00:00Z',
          updatedAt: '2026-10-09T00:00:00Z'
        }),
        row(8, { updatedAt: '2026-10-08T00:00:00Z' }),
        row(5, { updatedAt: '2026-10-05T00:00:00Z' })
      ]
    })
    await expect(service.pullRequestForBranch(INPUT)).resolves.toMatchObject({
      ok: true,
      pullRequest: { number: 8 }
    })
  })

  it("shows a merged or closed one only when its head is the branch's own commit", async () => {
    const rows = [
      row(6, { state: 'MERGED', mergedAt: '2026-10-06T00:00:00Z', headRefOid: 'd'.repeat(40) }),
      row(5, { state: 'CLOSED', headRefOid: LOCAL_HEAD })
    ]
    const closed = setup({ rows, detail: (number) => detailAnswer(number, { state: 'CLOSED' }) })
    await expect(
      closed.service.pullRequestForBranch({ ...INPUT, headSha: LOCAL_HEAD })
    ).resolves.toMatchObject({ ok: true, pullRequest: { number: 5, state: 'closed' } })

    const reused = setup({ rows })
    await expect(
      reused.service.pullRequestForBranch({ ...INPUT, headSha: 'e'.repeat(40) })
    ).resolves.toMatchObject({ ok: true, pullRequest: null })
  })

  it('answers no_github_remote before reading a credential', async () => {
    const { service, credentials } = setup({ remoteUrl: null })
    await expect(service.pullRequestForBranch(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'no_github_remote' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
  })

  it('answers auth_required without a credential, and project_not_found for an unknown project', async () => {
    const signedOut = setup({ credential: null })
    await expect(signedOut.service.pullRequestForBranch(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_required' }
    })
    await expect(
      setup().service.pullRequestForBranch({ ...INPUT, projectId: 'gone' })
    ).resolves.toMatchObject({ ok: false, error: { kind: 'project_not_found' } })
  })

  it('forgets a refused token and answers its error', async () => {
    const { service, credentials } = setup({
      search: async () => {
        throw new GitHubApiError('auth_invalid', 'Bad credentials')
      }
    })
    await expect(service.pullRequestForBranch(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(credentials.invalidate).toHaveBeenCalled()
  })

  it('keeps the answer for a moment, and asks again on refresh or for another branch', async () => {
    const { service, searches } = setup()
    await service.pullRequestForBranch(INPUT)
    await service.pullRequestForBranch(INPUT)
    expect(searches()).toHaveLength(1)
    await service.pullRequestForBranch({ ...INPUT, refresh: true })
    expect(searches()).toHaveLength(2)
    await service.pullRequestForBranch({ ...INPUT, branch: 'main' })
    expect(searches()).toHaveLength(3)
    expect(searches()[2]).toContain('head:main ')
  })
})

describe('createPullRequestService merge state', () => {
  it.each([
    ['CLEAN', 'clean'],
    ['UNSTABLE', 'unstable'],
    ['HAS_HOOKS', 'has_hooks'],
    ['BLOCKED', 'blocked'],
    ['BEHIND', 'behind'],
    ['DIRTY', 'dirty'],
    ['DRAFT', 'draft'],
    ['UNKNOWN', 'unknown'],
    [null, 'unknown'],
    ['SOMETHING_NEW', 'unknown']
  ])("maps GitHub's merge state status %s to %s", async (raw, mapped) => {
    const { service, query } = setup({
      detail: (number) => detailAnswer(number, { mergeStateStatus: raw })
    })
    const response = await service.pullRequestForBranch(INPUT)
    expect(response.ok && response.pullRequest?.mergeStateStatus).toBe(mapped)
    const detailDocument = query.mock.calls.find(([, document]) => !document.includes('search('))
    expect(detailDocument?.[1]).toContain('mergeStateStatus')
  })
})
