import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import type { PullRequestSubmitReviewInput } from '@shared/contracts/pullRequestReview'
import type { GitHubCredential } from './github/gitHubCredentials'
import { createGitHubViewerCache } from './github/gitHubAuth'
import { GitHubApiError, type GitHubGraphQlClient } from './github/gitHubGraphQlClient'
import type { GitHubRestClient } from './github/gitHubRestClient'
import { parseGitHubRemoteUrl } from './github/gitHubRemote'
import { createPullRequestService } from './pullRequestService'

const NOW = Date.parse('2026-10-14T12:00:00Z')
const CREDENTIAL: GitHubCredential = { token: 'ghp_secret', source: 'env', fingerprint: 'f1' }
const HEAD = 'a'.repeat(40)
const MOVED = 'c'.repeat(40)
const TARGET = { projectId: 'web', repository: 'acme/web', number: 7 }
const REVIEW: PullRequestSubmitReviewInput = {
  ...TARGET,
  headSha: HEAD,
  event: 'COMMENT',
  body: 'A few questions.',
  comments: [{ path: 'src/app.ts', line: 4, side: 'right', body: 'Why?' }]
}

const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}

function threadsPage(): unknown {
  return {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                id: 'PRRT_1',
                path: 'src/app.ts',
                line: 3,
                startLine: null,
                originalLine: 3,
                diffSide: 'RIGHT',
                isResolved: false,
                isOutdated: false,
                viewerCanReply: true,
                viewerCanResolve: true,
                viewerCanUnresolve: true,
                comments: {
                  totalCount: 1,
                  nodes: [
                    { id: 'C_1', author: null, body: 'Why?', createdAt: '2026-10-13T09:00:00Z' }
                  ]
                }
              }
            ]
          }
        }
      }
    }
  }
}

function detailPage(): unknown {
  return {
    data: {
      repository: {
        viewerPermission: 'WRITE',
        pullRequest: {
          id: 'PR_kw7',
          number: 7,
          title: 'Add review',
          url: 'https://github.com/acme/web/pull/7',
          body: '',
          state: 'OPEN',
          isDraft: false,
          mergeable: 'MERGEABLE',
          reviewDecision: 'REVIEW_REQUIRED',
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          createdAt: '2026-10-13T09:00:00Z',
          updatedAt: '2026-10-13T09:00:00Z',
          mergedAt: null,
          closedAt: null,
          headRefName: 'feat/review',
          baseRefName: 'main',
          headRefOid: HEAD,
          baseRefOid: 'b'.repeat(40),
          viewerDidAuthor: false,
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
    /** The head GitHub reports for the pull request now. */
    head?: string
    /** Answers the review; throws to fail it. */
    post?: (call: Call) => Promise<{ body: string; truncated: boolean }>
    /** Answers a GraphQL mutation (a thread write); throws to fail it. */
    mutate?: () => Promise<unknown>
    /** Fails the read of the pull request's head. */
    headError?: Error
    /** Answers a read of the detail, by how many were asked for; the default answers at once. */
    readDetail?: (reads: number) => Promise<unknown>
  } = {}
): {
  service: ReturnType<typeof createPullRequestService>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  resolver: { resolve: ReturnType<typeof vi.fn> }
  gets: Call[]
  posts: Call[]
  queries: Array<{ document: string }>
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
  const gets: Call[] = []
  const posts: Call[] = []
  const queries: Array<{ document: string }> = []
  const rest: GitHubRestClient = {
    get: vi.fn(async (_credential, path) => {
      gets.push({ path })
      if (options.headError) throw options.headError
      return {
        body: JSON.stringify({
          head: { sha: options.head ?? HEAD },
          base: { sha: 'b'.repeat(40) },
          changed_files: 1
        }),
        truncated: false
      }
    }),
    post: vi.fn(async (_credential, path, postOptions) => {
      const call = { path, body: postOptions.body }
      posts.push(call)
      return options.post
        ? options.post(call)
        : { body: JSON.stringify({ id: 80, state: 'COMMENTED' }), truncated: false }
    }),
    put: vi.fn()
  }
  let detailReads = 0
  const query = vi.fn<GitHubGraphQlClient['query']>(async (_credential, document) => {
    queries.push({ document })
    if (document.startsWith('mutation')) return options.mutate ? options.mutate() : { data: {} }
    if (document.includes('reviewThreads')) return threadsPage()
    detailReads += 1
    return options.readDetail ? options.readDetail(detailReads) : detailPage()
  })
  const client: GitHubGraphQlClient = { query }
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
  return { service, credentials, resolver, gets, posts, queries }
}

const refused = (
  status: number,
  message = 'GitHub could not answer.',
  detail?: string
): GitHubApiError => new GitHubApiError('failed', message, undefined, status, [], detail)

describe('PullRequestService.submitReview guards', () => {
  it('refuses an empty comment review before the remote, the credential or GitHub', async () => {
    const { service, credentials, resolver, gets, posts } = setup()
    await expect(service.submitReview({ ...REVIEW, body: ' ', comments: [] })).resolves.toEqual({
      ok: false,
      error: {
        kind: 'failed',
        message: 'Write a summary or at least one comment to send this review.'
      }
    })
    expect(resolver.resolve).not.toHaveBeenCalled()
    expect(credentials.get).not.toHaveBeenCalled()
    expect(gets).toHaveLength(0)
    expect(posts).toHaveLength(0)
  })

  it("refuses a repository that is not the project's remote before the credential or GitHub", async () => {
    const { service, credentials, gets, posts } = setup({ remote: 'git@github.com:acme/other.git' })
    await expect(service.submitReview(REVIEW)).resolves.toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'This pull request does not belong to the project.' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(gets).toHaveLength(0)
    expect(posts).toHaveLength(0)
  })

  it('asks for a token when there is none, without calling GitHub', async () => {
    const { service, gets, posts } = setup({ credential: null })
    await expect(service.submitReview(REVIEW)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'auth_required',
        message:
          'Connect GitHub to review pull requests: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
      }
    })
    expect(gets).toHaveLength(0)
    expect(posts).toHaveLength(0)
  })
})

describe('PullRequestService.submitReview', () => {
  it('sends one review with every comment, pinned to the head on screen', async () => {
    const { service, gets, posts } = setup()
    const review: PullRequestSubmitReviewInput = {
      ...REVIEW,
      event: 'REQUEST_CHANGES',
      comments: [
        { path: 'src/app.ts', line: 4, side: 'right', body: 'Why?' },
        { path: 'src/app.ts', line: 9, startLine: 6, side: 'right', body: 'All of these.' },
        { path: 'old.ts', line: 2, side: 'left', body: 'Keep.' }
      ]
    }
    await expect(service.submitReview(review)).resolves.toEqual({ ok: true, state: 'COMMENTED' })
    expect(gets).toEqual([{ path: 'repos/acme/web/pulls/7' }])
    expect(posts).toEqual([
      {
        path: 'repos/acme/web/pulls/7/reviews',
        body: {
          commit_id: HEAD,
          event: 'REQUEST_CHANGES',
          body: 'A few questions.',
          comments: [
            { path: 'src/app.ts', line: 4, side: 'RIGHT', body: 'Why?' },
            {
              path: 'src/app.ts',
              start_line: 6,
              start_side: 'RIGHT',
              line: 9,
              side: 'RIGHT',
              body: 'All of these.'
            },
            { path: 'old.ts', line: 2, side: 'LEFT', body: 'Keep.' }
          ]
        }
      }
    ])
  })

  it('takes the repository spelling of the remote, not of the request', async () => {
    const { service, posts } = setup({ remote: 'git@github.com:Acme/Web.git' })
    await service.submitReview({ ...REVIEW, repository: 'acme/web' })
    expect(posts[0]!.path).toBe('repos/Acme/Web/pulls/7/reviews')
  })

  it('answers stale, sending nothing, when the pull request moved since the diff on screen', async () => {
    const { service, posts } = setup({ head: MOVED })
    await expect(service.submitReview(REVIEW)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'stale',
        message:
          'This pull request changed since its changes were loaded. Copy any comments you want to keep, then refresh to review the new changes.'
      }
    })
    expect(posts).toHaveLength(0)
  })

  it('answers stale when GitHub cannot place a comment on the lines or the commit (422)', async () => {
    for (const detail of [
      'pull_request_review_thread.line must be part of the diff',
      'Line could not be resolved',
      'Path could not be resolved',
      'pull_request_review_thread.start_line must be part of the same hunk as the line.',
      'commit_id is not part of the pull request',
      'No commit found for SHA: abc',
      "Pull request review thread diff hunk can't be blank"
    ]) {
      const { service } = setup({
        post: async () => {
          throw refused(422, 'GitHub could not answer (HTTP 422).', detail)
        }
      })
      await expect(service.submitReview(REVIEW), detail).resolves.toEqual({
        ok: false,
        error: {
          kind: 'stale',
          message:
            'GitHub could not place this review on the lines shown. The pull request may have changed: refresh it and try again.'
        }
      })
    }
  })

  it('answers with GitHub’s reason when it refuses the review for anything else (422)', async () => {
    const { service } = setup({
      post: async () => {
        throw refused(
          422,
          'GitHub could not answer (HTTP 422).',
          'User can only have one pending review per pull request'
        )
      }
    })
    await expect(service.submitReview(REVIEW)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'refused',
        message:
          'GitHub refused this review: User can only have one pending review per pull request.'
      }
    })
    const silent = setup({
      post: async () => {
        throw refused(422)
      }
    })
    await expect(silent.service.submitReview(REVIEW)).resolves.toEqual({
      ok: false,
      error: { kind: 'refused', message: 'GitHub refused this review.' }
    })
  })

  it('answers forbidden for a token that may not write', async () => {
    for (const cause of [
      refused(403),
      refused(422, 'Resource not accessible by integration'),
      new GitHubApiError('failed', 'GitHub could not answer.', undefined, 200, ['FORBIDDEN'])
    ]) {
      const { service } = setup({
        post: async () => {
          throw cause
        }
      })
      await expect(service.submitReview(REVIEW)).resolves.toEqual({
        ok: false,
        error: {
          kind: 'forbidden',
          message:
            'GitHub did not let this token review pull requests in acme/web. Reviewing needs a token that can write to pull requests.'
        }
      })
    }
  })

  it('answers forbidden, sending nothing, when the token may not even read the head', async () => {
    const { service, posts } = setup({
      headError: refused(403, 'Resource not accessible by personal access token')
    })
    await expect(service.submitReview(REVIEW)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'forbidden' }
    })
    expect(posts).toHaveLength(0)
  })

  it('carries a comment path only in the request body, never in the URL', async () => {
    const { service, posts } = setup()
    const path = '../../etc/%2e%2e/passwd'
    await service.submitReview({
      ...REVIEW,
      comments: [{ path, line: 1, side: 'left', body: 'x' }]
    })
    expect(posts).toHaveLength(1)
    expect(posts[0]!.path).toBe('repos/acme/web/pulls/7/reviews')
    expect((posts[0]!.body as { comments: Array<{ path: string }> }).comments[0]!.path).toBe(path)
  })

  it('drops a token GitHub refused, and reports the refusal', async () => {
    const { service, credentials } = setup({
      post: async () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).', undefined, 401)
      }
    })
    await expect(service.submitReview(REVIEW)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(credentials.invalidate).toHaveBeenCalled()
  })

  it('reads the conversations and the detail afresh after a review', async () => {
    const { service, queries } = setup()
    const threadReads = (): number =>
      queries.filter((query) => query.document.includes('reviewThreads')).length
    const detailReads = (): number =>
      queries.filter(
        (query) => !query.document.includes('reviewThreads') && query.document.startsWith('query')
      ).length
    await expect(service.reviewThreads(TARGET)).resolves.toMatchObject({ ok: true })
    await expect(service.detail(TARGET)).resolves.toMatchObject({ ok: true })
    await service.reviewThreads(TARGET)
    await service.detail(TARGET)
    expect([threadReads(), detailReads()]).toEqual([1, 1])
    await expect(service.submitReview(REVIEW)).resolves.toMatchObject({ ok: true })
    await service.reviewThreads(TARGET)
    await service.detail(TARGET)
    expect([threadReads(), detailReads()]).toEqual([2, 2])
  })

  it('does not keep a detail read that started before the review and ends after it', async () => {
    let releaseFirst: (() => void) | undefined
    const { service, queries } = setup({
      readDetail: async (reads) => {
        if (reads === 1) await new Promise<void>((resolve) => (releaseFirst = resolve))
        return detailPage()
      }
    })
    const detailReads = (): number =>
      queries.filter(
        (query) => !query.document.includes('reviewThreads') && query.document.startsWith('query')
      ).length
    const early = service.detail(TARGET)
    await vi.waitFor(() => expect(releaseFirst).toBeDefined())
    await expect(
      service.submitReview({ ...REVIEW, event: 'APPROVE', body: '', comments: [] })
    ).resolves.toEqual({ ok: true, state: 'COMMENTED' })
    releaseFirst!()
    await early
    await service.detail(TARGET)
    expect(detailReads()).toBe(2)
  })

  it('reads them afresh after a review that failed too, since it may have landed', async () => {
    const { service, queries } = setup({
      post: async () => {
        throw new GitHubApiError('network', 'Could not reach GitHub.')
      }
    })
    await service.reviewThreads(TARGET)
    await expect(service.submitReview(REVIEW)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'network' }
    })
    await service.reviewThreads(TARGET)
    expect(queries.filter((query) => query.document.includes('reviewThreads'))).toHaveLength(2)
  })
})

describe('PullRequestService.submitReview shares the pull request’s write queue', () => {
  it('waits behind a thread write sent before it, and a viewed mark waits behind it', async () => {
    const order: string[] = []
    const heldReply: Array<() => void> = []
    const heldReview: Array<() => void> = []
    const { service, queries } = setup({
      mutate: () =>
        new Promise((resolve) => {
          order.push('reply')
          heldReply.push(() => resolve({ data: {} }))
        }),
      post: () =>
        new Promise((resolve) => {
          order.push('review')
          heldReview.push(() =>
            resolve({ body: JSON.stringify({ id: 80, state: 'COMMENTED' }), truncated: false })
          )
        })
    })
    const viewedReads = (): number =>
      queries.filter((query) => query.document.includes('viewerViewedState')).length
    const reply = service.replyToReviewThread({ ...TARGET, threadId: 'PRRT_1', body: 'Done.' })
    const review = service.submitReview(REVIEW)
    const mark = service.setFilesViewed({
      ...TARGET,
      paths: ['src/app.ts'],
      viewed: true,
      headSha: HEAD
    })
    await vi.waitFor(() => expect(order).toEqual(['reply']))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(order).toEqual(['reply'])
    heldReply.shift()!()
    await expect(reply).resolves.toEqual({ ok: true })
    await vi.waitFor(() => expect(order).toEqual(['reply', 'review']))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(viewedReads()).toBe(0)
    heldReview.shift()!()
    await expect(review).resolves.toEqual({ ok: true, state: 'COMMENTED' })
    await mark
    expect(viewedReads()).toBe(1)
  })

  it('a review that throws does not hold the writes sent after it', async () => {
    const { service, queries } = setup({
      post: async () => {
        throw new Error('boom')
      }
    })
    await expect(service.submitReview(REVIEW)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'failed' }
    })
    await expect(
      service.replyToReviewThread({ ...TARGET, threadId: 'PRRT_1', body: 'Ok' })
    ).resolves.toEqual({ ok: true })
    await service.setFilesViewed({
      ...TARGET,
      paths: ['src/app.ts'],
      viewed: true,
      headSha: HEAD
    })
    expect(queries.filter((query) => query.document.includes('viewerViewedState'))).toHaveLength(1)
  })

  it('a thread write that fails does not hold the review sent after it', async () => {
    const { service, posts } = setup({
      mutate: async () => {
        throw new Error('kaput')
      }
    })
    const reply = service.replyToReviewThread({ ...TARGET, threadId: 'PRRT_1', body: 'Ok' })
    const review = service.submitReview(REVIEW)
    await expect(reply).resolves.toMatchObject({ ok: false })
    await expect(review).resolves.toMatchObject({ ok: true })
    expect(posts).toHaveLength(1)
  })

  it('a review held on one pull request does not hold another', async () => {
    const held: Array<() => void> = []
    const { service, posts } = setup({
      post: () =>
        new Promise((resolve) =>
          held.push(() => resolve({ body: '{"id":1,"state":"APPROVED"}', truncated: false }))
        )
    })
    const first = service.submitReview(REVIEW)
    const second = service.submitReview({ ...REVIEW, number: 8 })
    await vi.waitFor(() => expect(posts).toHaveLength(2))
    held.forEach((release) => release())
    await expect(first).resolves.toMatchObject({ ok: true })
    await expect(second).resolves.toMatchObject({ ok: true })
  })
})
