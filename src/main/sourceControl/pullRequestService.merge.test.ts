import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import type { PullRequestMergeInput } from '@shared/contracts/pullRequestMerge'
import type { GitHubCredential } from './github/gitHubCredentials'
import { createGitHubViewerCache } from './github/gitHubAuth'
import { GitHubApiError, type GitHubGraphQlClient } from './github/gitHubGraphQlClient'
import type { GitHubRestClient } from './github/gitHubRestClient'
import { parseGitHubRemoteUrl } from './github/gitHubRemote'
import { createPullRequestService } from './pullRequestService'

const NOW = Date.parse('2026-11-02T12:00:00Z')
const CREDENTIAL: GitHubCredential = { token: 'ghp_secret', source: 'env', fingerprint: 'f1' }
const HEAD = 'a'.repeat(40)
const SQUASH = 'd'.repeat(40)
const MERGE: PullRequestMergeInput = {
  projectId: 'web',
  repository: 'acme/web',
  number: 7,
  headSha: HEAD
}

const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}

function detailPage(state: 'OPEN' | 'MERGED'): unknown {
  return {
    data: {
      repository: {
        viewerPermission: 'WRITE',
        pullRequest: {
          id: 'PR_kw7',
          number: 7,
          title: 'Add merge',
          url: 'https://github.com/acme/web/pull/7',
          body: '',
          state,
          isDraft: false,
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
          reviewDecision: null,
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          createdAt: '2026-11-01T09:00:00Z',
          updatedAt: '2026-11-01T09:00:00Z',
          mergedAt: state === 'MERGED' ? '2026-11-02T12:00:00Z' : null,
          closedAt: null,
          headRefName: 'feat/merge',
          baseRefName: 'main',
          headRefOid: HEAD,
          baseRefOid: 'b'.repeat(40),
          viewerDidAuthor: true,
          author: { login: 'octo', name: null, avatarUrl: null },
          latestReviews: { nodes: [] },
          reviewRequests: { nodes: [] },
          labels: { nodes: [] },
          commits: { nodes: [] }
        }
      }
    }
  }
}

type Call = { readonly path: string; readonly body?: unknown }

function setup(
  options: {
    remote?: string
    credential?: GitHubCredential | null
    /** Answers the merge; throws to refuse it. */
    put?: (call: Call) => Promise<{ body: string; truncated: boolean }>
  } = {}
): {
  service: ReturnType<typeof createPullRequestService>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  puts: Call[]
  detailReads: () => number
} {
  const credentials = {
    get: vi.fn(async () => (options.credential === undefined ? CREDENTIAL : options.credential)),
    invalidate: vi.fn()
  }
  const url = options.remote ?? 'git@github.com:acme/web.git'
  const resolver = {
    resolve: vi.fn(async () => {
      const locator = parseGitHubRemoteUrl(url)
      return locator ? { ...locator, remoteName: 'origin' } : null
    })
  }
  const puts: Call[] = []
  let merged = false
  const rest: GitHubRestClient = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(async (_credential, path, putOptions) => {
      const call = { path, body: putOptions.body }
      puts.push(call)
      const answer = options.put
        ? await options.put(call)
        : {
            body: JSON.stringify({
              sha: SQUASH,
              merged: true,
              message: 'Pull Request successfully merged'
            }),
            truncated: false
          }
      merged = true
      return answer
    })
  }
  let reads = 0
  const client: GitHubGraphQlClient = {
    query: vi.fn<GitHubGraphQlClient['query']>(async () => {
      reads += 1
      return detailPage(merged ? 'MERGED' : 'OPEN')
    })
  }
  const service = createPullRequestService({
    listProjects: async () => [PROJECT],
    activeProjectId: async () => PROJECT.id,
    credentials,
    resolver,
    client,
    rest,
    viewer: createGitHubViewerCache({ client, now: () => NOW }),
    now: () => NOW
  })
  return { service, credentials, puts, detailReads: () => reads }
}

const refused = (status: number, detail?: string): GitHubApiError =>
  new GitHubApiError(
    'failed',
    `GitHub could not answer (HTTP ${status}).`,
    undefined,
    status,
    [],
    detail
  )

describe('PullRequestService.merge', () => {
  it('squash-merges the head the reader saw and answers the squash commit', async () => {
    const { service, puts } = setup()
    await expect(service.merge(MERGE)).resolves.toEqual({ ok: true, sha: SQUASH })
    expect(puts).toEqual([
      { path: 'repos/acme/web/pulls/7/merge', body: { merge_method: 'squash', sha: HEAD } }
    ])
  })

  it('drops the cached pull request so the next read shows it merged', async () => {
    const { service, detailReads } = setup()
    const before = await service.detail({ projectId: 'web', repository: 'acme/web', number: 7 })
    expect(before.ok && before.detail.state).toBe('open')
    await service.merge(MERGE)
    const after = await service.detail({ projectId: 'web', repository: 'acme/web', number: 7 })
    expect(after.ok && after.detail.state).toBe('merged')
    expect(detailReads()).toBe(2)
  })

  it.each<[number, string, string]>([
    [
      405,
      'Required status check "ci" is expected.',
      'GitHub refused the merge: Required status check "ci" is expected.'
    ],
    [
      409,
      'Head branch was modified. Review and try the merge again.',
      'GitHub refused the merge: Head branch was modified. Review and try the merge again.'
    ],
    [422, 'Merge conflict', 'GitHub refused the merge: Merge conflict.']
  ])('names GitHub’s reason when it refuses the merge (%i)', async (status, detail, message) => {
    const { service } = setup({
      put: async () => {
        throw refused(status, detail)
      }
    })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: { kind: 'refused', message }
    })
  })

  it('says GitHub refused the merge when it gave no reason', async () => {
    const { service } = setup({
      put: async () => {
        throw refused(405)
      }
    })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: { kind: 'refused', message: 'GitHub refused the merge.' }
    })
  })

  it('treats an answer that says it did not merge as a refusal', async () => {
    const { service } = setup({
      put: async () => ({
        body: JSON.stringify({ merged: false, message: 'Not mergeable right now' }),
        truncated: false
      })
    })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: { kind: 'refused', message: 'GitHub refused the merge: Not mergeable right now.' }
    })
  })

  it('says the token may not merge when GitHub forbids it', async () => {
    const { service } = setup({
      put: async () => {
        throw refused(403, 'Resource not accessible by personal access token')
      }
    })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'forbidden',
        message:
          'GitHub did not let this token merge pull requests in acme/web. Merging needs a token that can write to the repository.'
      }
    })
  })

  it('says when GitHub has no such pull request', async () => {
    const { service } = setup({
      put: async () => {
        throw new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
      }
    })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'GitHub has no pull request #7 in acme/web.' }
    })
  })

  it('drops a refused token and asks to replace it', async () => {
    const { service, credentials } = setup({
      put: async () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
      }
    })
    const answer = await service.merge(MERGE)
    expect(answer).toMatchObject({ ok: false, error: { kind: 'auth_invalid' } })
    expect(credentials.invalidate).toHaveBeenCalled()
  })
})

describe('PullRequestService.merge guards', () => {
  it("refuses a repository that is not the project's remote before the credential or GitHub", async () => {
    const { service, credentials, puts } = setup({ remote: 'git@github.com:acme/other.git' })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'This pull request does not belong to the project.' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(puts).toHaveLength(0)
  })

  it('asks for a token when there is none, without calling GitHub', async () => {
    const { service, puts } = setup({ credential: null })
    await expect(service.merge(MERGE)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'auth_required',
        message:
          'Connect GitHub to merge pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
      }
    })
    expect(puts).toHaveLength(0)
  })
})
