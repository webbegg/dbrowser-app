import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import {
  decodePullRequestReplyToReviewThreadInput,
  type PullRequestReplyToReviewThreadInput,
  type PullRequestReviewThreadsInput,
  type PullRequestSetReviewThreadResolvedInput
} from '@shared/contracts/pullRequestReviewThreads'
import type { GitHubCredential } from './github/gitHubCredentials'
import { createGitHubViewerCache } from './github/gitHubAuth'
import {
  GitHubApiError,
  createGitHubGraphQlClient,
  type GitHubGraphQlClient
} from './github/gitHubGraphQlClient'
import { createGitHubRateLimit } from './github/gitHubRateLimit'
import { parseGitHubRemoteUrl } from './github/gitHubRemote'
import { createPullRequestService } from './pullRequestService'

const NOW = Date.parse('2026-10-14T12:00:00Z')
const CREDENTIAL: GitHubCredential = { token: 'ghp_secret', source: 'env', fingerprint: 'f1' }
const HEAD = 'a'.repeat(40)
const INPUT: PullRequestReviewThreadsInput = { projectId: 'web', repository: 'acme/web', number: 7 }
const REPLY: PullRequestReplyToReviewThreadInput = {
  ...INPUT,
  threadId: 'PRRT_1',
  body: 'Fixed in the next commit.'
}
const RESOLVE: PullRequestSetReviewThreadResolvedInput = {
  ...INPUT,
  threadId: 'PRRT_1',
  resolved: true
}

const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}

interface RawThread {
  readonly id: string
  readonly isResolved?: boolean
  readonly viewerCanReply?: boolean
  readonly viewerCanResolve?: boolean
  readonly viewerCanUnresolve?: boolean
}

function rawThread(thread: RawThread): Record<string, unknown> {
  return {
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
        {
          id: `${thread.id}_c1`,
          author: { login: 'octo', avatarUrl: null },
          body: 'Why?',
          createdAt: '2026-10-13T09:00:00Z',
          url: `https://github.com/acme/web/pull/7#discussion_${thread.id}`
        }
      ]
    },
    ...thread
  }
}

function threadsPage(threads: ReadonlyArray<RawThread>, next: string | null = null): unknown {
  return {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            pageInfo: { hasNextPage: next !== null, endCursor: next },
            nodes: threads.map(rawThread)
          }
        }
      }
    }
  }
}

type Query = { document: string; variables: Record<string, unknown> }

function setup(
  options: {
    remote?: string
    credential?: GitHubCredential | null
    /** Answers a read of the threads, by its `after` cursor. */
    read?: (after: string | null, reads: number) => unknown
    /** Answers a mutation; throws to fail it. */
    write?: (query: Query) => unknown
  } = {}
): {
  service: ReturnType<typeof createPullRequestService>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  reads: () => Query[]
  writes: () => Query[]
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
  const calls: Query[] = []
  let readCount = 0
  const query = vi.fn<GitHubGraphQlClient['query']>(async (_credential, document, variables) => {
    const call = { document, variables: variables ?? {} }
    calls.push(call)
    if (document.startsWith('mutation')) return options.write ? options.write(call) : { data: {} }
    readCount += 1
    const after = (variables?.after as string | null | undefined) ?? null
    return options.read
      ? options.read(after, readCount)
      : threadsPage([{ id: 'PRRT_1' }, { id: 'PRRT_2', isResolved: true }])
  })
  const client: GitHubGraphQlClient = { query }
  const service = createPullRequestService({
    listProjects: async () => [PROJECT],
    credentials,
    resolver,
    client,
    rest: { get: vi.fn() },
    viewer: createGitHubViewerCache({ client, now: () => NOW }),
    now: () => NOW
  })
  return {
    service,
    credentials,
    reads: () => calls.filter((call) => call.document.startsWith('query')),
    writes: () => calls.filter((call) => call.document.startsWith('mutation'))
  }
}

describe('PullRequestService.reviewThreads', () => {
  it("refuses a repository that is not the project's remote before any credential or call", async () => {
    const { service, credentials, reads } = setup({ remote: 'git@github.com:acme/other.git' })
    await expect(service.reviewThreads(INPUT)).resolves.toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'This pull request does not belong to the project.' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(reads()).toHaveLength(0)
  })

  it('asks for a token when there is none', async () => {
    const { service, reads } = setup({ credential: null })
    await expect(service.reviewThreads(INPUT)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'auth_required',
        message:
          'Connect GitHub to read review conversations: save a token in Settings → Source control, set GH_TOKEN, or run `gh auth login`.'
      }
    })
    expect(reads()).toHaveLength(0)
  })

  it('reads every page of threads, then answers from a short cache until a refresh', async () => {
    const { service, reads } = setup({
      read: (after) =>
        after === null
          ? threadsPage([{ id: 'PRRT_1' }], 'P2')
          : threadsPage([{ id: 'PRRT_2', isResolved: true }])
    })
    const response = await service.reviewThreads(INPUT)
    expect(response).toMatchObject({
      ok: true,
      threads: {
        projectId: 'web',
        repository: 'acme/web',
        number: 7,
        truncated: false,
        threads: [
          { id: 'PRRT_1', path: 'src/app.ts', line: 3, side: 'right', isResolved: false },
          { id: 'PRRT_2', isResolved: true }
        ]
      },
      fetchedAt: new Date(NOW).toISOString()
    })
    expect(reads().map((call) => call.variables)).toEqual([
      { owner: 'acme', name: 'web', number: 7, after: null },
      { owner: 'acme', name: 'web', number: 7, after: 'P2' }
    ])
    await service.reviewThreads(INPUT)
    expect(reads()).toHaveLength(2)
    await service.reviewThreads({ ...INPUT, refresh: true })
    expect(reads()).toHaveLength(4)
  })

  it('stops at ten pages, or at a cursor seen twice, as truncated', async () => {
    const endless = setup({
      read: (_after, count) => threadsPage([{ id: `PRRT_${count}` }], `P${count}`)
    })
    const response = await endless.service.reviewThreads(INPUT)
    expect(endless.reads()).toHaveLength(10)
    expect(response).toMatchObject({ ok: true, threads: { truncated: true } })
    if (response.ok) expect(response.threads.threads).toHaveLength(10)
    const looping = setup({ read: () => threadsPage([], 'SAME') })
    await expect(looping.service.reviewThreads(INPUT)).resolves.toMatchObject({
      ok: true,
      threads: { truncated: true }
    })
    expect(looping.reads()).toHaveLength(2)
  })

  it('says GitHub has no such pull request, however GitHub put it', async () => {
    const missing = setup({ read: () => ({ data: { repository: { pullRequest: null } } }) })
    await expect(missing.service.reviewThreads(INPUT)).resolves.toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'GitHub has no pull request #7 in acme/web.' }
    })
    const thrown = setup({
      read: () => {
        throw new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
      }
    })
    await expect(thrown.service.reviewThreads(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
  })

  it('keeps other read failures, and drops a refused token', async () => {
    const refused = setup({
      read: () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
      }
    })
    await expect(refused.service.reviewThreads(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(refused.credentials.invalidate).toHaveBeenCalled()
    const limited = setup({
      read: () => {
        throw new GitHubApiError(
          'rate_limited',
          'Rate limited.',
          Date.parse('2026-10-14T13:00:00Z')
        )
      }
    })
    await expect(limited.service.reviewThreads(INPUT)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'GitHub rate limit reached. Try again once it resets.',
        retryAt: '2026-10-14T13:00:00.000Z'
      }
    })
  })
})

describe('PullRequestService.replyToReviewThread', () => {
  it('sends the reply with the thread and the body as variables', async () => {
    const { service, writes } = setup()
    await expect(service.replyToReviewThread(REPLY)).resolves.toEqual({ ok: true })
    expect(writes()).toHaveLength(1)
    expect(writes()[0]!.document).toContain('addPullRequestReviewThreadReply(')
    expect(writes()[0]!.variables).toEqual({
      threadId: 'PRRT_1',
      body: 'Fixed in the next commit.'
    })
  })

  it('reads the threads again after a reply instead of answering from the cache', async () => {
    const { service, reads } = setup()
    await service.reviewThreads(INPUT)
    expect(reads()).toHaveLength(1)
    await service.replyToReviewThread(REPLY)
    expect(reads()).toHaveLength(1)
    await service.reviewThreads(INPUT)
    expect(reads()).toHaveLength(2)
  })

  it('reads past the cache for a thread it does not know, which may be newer', async () => {
    const { service, reads, writes } = setup({
      read: (_after, count) =>
        count === 1 ? threadsPage([{ id: 'PRRT_1' }]) : threadsPage([{ id: 'PRRT_new' }])
    })
    await service.reviewThreads(INPUT)
    await expect(service.replyToReviewThread({ ...REPLY, threadId: 'PRRT_new' })).resolves.toEqual({
      ok: true
    })
    expect(reads()).toHaveLength(2)
    expect(writes()[0]!.variables.threadId).toBe('PRRT_new')
  })

  it('refuses a thread that is not part of the pull request, and sends nothing', async () => {
    const { service, writes } = setup()
    await expect(
      service.replyToReviewThread({ ...REPLY, threadId: 'PRRT_other' })
    ).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'This conversation is not part of this pull request.' }
    })
    expect(writes()).toHaveLength(0)
  })

  it('refuses a blank or oversized body before any credential or call', async () => {
    const { service, credentials, reads, writes } = setup()
    for (const body of ['  \n ', 'x'.repeat(65_537)]) {
      await expect(service.replyToReviewThread({ ...REPLY, body })).resolves.toEqual({
        ok: false,
        error: { kind: 'failed', message: 'Write a reply of up to 65,536 characters.' }
      })
    }
    expect(credentials.get).not.toHaveBeenCalled()
    expect(reads()).toHaveLength(0)
    expect(writes()).toHaveLength(0)
  })

  it('refuses a reply GitHub says the reader cannot make, and sends nothing', async () => {
    const { service, writes } = setup({
      read: () => threadsPage([{ id: 'PRRT_1', viewerCanReply: false }])
    })
    await expect(service.replyToReviewThread(REPLY)).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'GitHub does not let you reply to this conversation.' }
    })
    expect(writes()).toHaveLength(0)
  })

  it.each([
    [
      'a FORBIDDEN error',
      new GitHubApiError('failed', 'GitHub could not answer: no.', undefined, 200, ['FORBIDDEN'])
    ],
    [
      'an HTTP 403',
      new GitHubApiError('failed', 'GitHub could not answer (HTTP 403).', undefined, 403)
    ],
    [
      'a “Resource not accessible” message',
      new GitHubApiError(
        'failed',
        'GitHub could not answer: Resource not accessible by personal access token',
        undefined,
        200
      )
    ]
  ])('reports %s as a token that cannot write', async (_label, refusal) => {
    const { service } = setup({
      write: () => {
        throw refusal
      }
    })
    await expect(service.replyToReviewThread(REPLY)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'forbidden',
        message:
          'GitHub did not let this token reply in acme/web. Replying needs a token that can write to pull requests.'
      }
    })
  })

  it('says when GitHub no longer has the conversation, and drops a refused token', async () => {
    const gone = setup({
      write: () => {
        throw new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
      }
    })
    await expect(gone.service.replyToReviewThread(REPLY)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'not_found',
        message: 'GitHub could not find this conversation. Refresh to see the current ones.'
      }
    })
    const refused = setup({
      write: () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
      }
    })
    await expect(refused.service.replyToReviewThread(REPLY)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(refused.credentials.invalidate).toHaveBeenCalled()
  })

  it("refuses a repository that is not the project's remote before any credential or call", async () => {
    const { service, credentials, reads, writes } = setup({
      remote: 'git@github.com:acme/other.git'
    })
    await expect(service.replyToReviewThread(REPLY)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(reads()).toHaveLength(0)
    expect(writes()).toHaveLength(0)
  })

  it('asks for a token when there is none, and sends nothing', async () => {
    const { service, writes } = setup({ credential: null })
    await expect(service.replyToReviewThread(REPLY)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_required' }
    })
    expect(writes()).toHaveLength(0)
  })
})

describe('PullRequestService.setReviewThreadResolved', () => {
  it('resolves and unresolves the thread named by a variable', async () => {
    const { service, writes } = setup()
    await expect(service.setReviewThreadResolved(RESOLVE)).resolves.toEqual({ ok: true })
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, threadId: 'PRRT_2', resolved: false })
    ).resolves.toEqual({ ok: true })
    expect(
      writes().map((call) => [call.document.match(/(\w+)\(input/)?.[1], call.variables])
    ).toEqual([
      ['resolveReviewThread', { threadId: 'PRRT_1' }],
      ['unresolveReviewThread', { threadId: 'PRRT_2' }]
    ])
  })

  it('reads the threads again after resolving', async () => {
    const { service, reads } = setup()
    await service.reviewThreads(INPUT)
    await service.setReviewThreadResolved(RESOLVE)
    await service.reviewThreads(INPUT)
    expect(reads()).toHaveLength(2)
  })

  it('refuses what GitHub says the reader cannot do, and sends nothing', async () => {
    const { service, writes } = setup({
      read: () =>
        threadsPage([{ id: 'PRRT_1', viewerCanResolve: false, viewerCanUnresolve: false }])
    })
    await expect(service.setReviewThreadResolved(RESOLVE)).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'GitHub does not let you resolve this conversation.' }
    })
    await expect(service.setReviewThreadResolved({ ...RESOLVE, resolved: false })).resolves.toEqual(
      {
        ok: false,
        error: { kind: 'failed', message: 'GitHub does not let you reopen this conversation.' }
      }
    )
    expect(writes()).toHaveLength(0)
  })

  it('refuses a thread that is not part of the pull request, and sends nothing', async () => {
    const { service, writes } = setup()
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, threadId: 'PRRT_other' })
    ).resolves.toMatchObject({ ok: false, error: { kind: 'failed' } })
    expect(writes()).toHaveLength(0)
  })

  it('reports a token that cannot write as forbidden', async () => {
    const { service } = setup({
      write: () => {
        throw new GitHubApiError('failed', 'GitHub could not answer (HTTP 403).', undefined, 403)
      }
    })
    await expect(service.setReviewThreadResolved(RESOLVE)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'forbidden',
        message:
          'GitHub did not let this token resolve conversations in acme/web. Resolving needs a token that can write to pull requests.'
      }
    })
  })

  it("refuses a repository that is not the project's remote before any credential or call", async () => {
    const { service, credentials, writes } = setup({ remote: 'git@github.com:acme/other.git' })
    await expect(service.setReviewThreadResolved(RESOLVE)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  })
})

type Sent = { query: string; variables: Record<string, unknown> }

/** The service over the real GraphQL client, with only `fetch` faked. */
function setupOverFetch(options: {
  threads: ReadonlyArray<RawThread>
  /** Answers a mutation; may wait. */
  mutate?: (sent: Sent) => Response | Promise<Response>
}): {
  service: ReturnType<typeof createPullRequestService>
  mutations: () => Sent[]
} {
  const sent: Sent[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Sent
    sent.push(body)
    if (body.query.startsWith('mutation')) {
      return options.mutate
        ? options.mutate(body)
        : new Response(JSON.stringify({ data: {} }), { status: 200 })
    }
    if (body.query.includes('reviewThreads')) {
      return new Response(JSON.stringify(threadsPage(options.threads)), { status: 200 })
    }
    const files = {
      data: {
        repository: {
          pullRequest: {
            id: 'PR_kw7',
            headRefOid: HEAD,
            files: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [{ path: 'x.ts', viewerViewedState: 'UNVIEWED' }]
            }
          }
        }
      }
    }
    return new Response(JSON.stringify(files), { status: 200 })
  })
  const client = createGitHubGraphQlClient({
    fetch,
    rateLimit: createGitHubRateLimit({ now: () => NOW }),
    now: () => NOW
  })
  const service = createPullRequestService({
    listProjects: async () => [PROJECT],
    credentials: { get: vi.fn(async () => CREDENTIAL), invalidate: vi.fn() },
    resolver: {
      resolve: vi.fn(async () => {
        const locator = parseGitHubRemoteUrl('git@github.com:acme/web.git')
        return locator ? { ...locator, remoteName: 'origin' } : null
      })
    },
    client,
    rest: { get: vi.fn() },
    viewer: createGitHubViewerCache({ client, now: () => NOW }),
    now: () => NOW
  })
  return { service, mutations: () => sent.filter((body) => body.query.startsWith('mutation')) }
}

describe('PullRequestService review thread writes over the GraphQL client', () => {
  it('carries a hostile body as a variable, never in the document', async () => {
    const { service, mutations } = setupOverFetch({ threads: [{ id: 'PRRT_1' }] })
    const body = '"}) { x } $threadId\n"""block"""\n💥'
    const input = decodePullRequestReplyToReviewThreadInput({ ...REPLY, body, token: 'ghp_x' })
    await expect(service.replyToReviewThread(input)).resolves.toEqual({ ok: true })
    expect(mutations()).toHaveLength(1)
    expect(mutations()[0]!.variables).toEqual({ threadId: 'PRRT_1', body })
    expect(mutations()[0]!.query).not.toContain('💥')
    expect(mutations()[0]!.query).not.toContain('PRRT_1')
  })

  it('reports GitHub’s FORBIDDEN answer as a token that cannot write', async () => {
    const { service } = setupOverFetch({
      threads: [{ id: 'PRRT_1' }],
      mutate: () =>
        new Response(
          JSON.stringify({
            data: { addPullRequestReviewThreadReply: null },
            errors: [
              { type: 'FORBIDDEN', message: 'Resource not accessible by personal access token' }
            ]
          }),
          { status: 200 }
        )
    })
    await expect(service.replyToReviewThread(REPLY)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'forbidden' }
    })
  })

  it('waits behind a viewed write for the same pull request, sent before it', async () => {
    const held: Array<() => void> = []
    const { service, mutations } = setupOverFetch({
      threads: [{ id: 'PRRT_1' }],
      mutate: () =>
        new Promise<Response>((resolve) =>
          held.push(() => resolve(new Response('{"data":{}}', { status: 200 })))
        )
    })
    const mark = service.setFilesViewed({
      ...INPUT,
      paths: ['x.ts'],
      viewed: true,
      headSha: HEAD
    })
    const reply = service.replyToReviewThread(REPLY)
    // Another pull request does not wait behind this one.
    const other = service.setReviewThreadResolved({ ...RESOLVE, number: 8 })
    await vi.waitFor(() => expect(mutations()).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(
      mutations().map((write) => write.query.includes('addPullRequestReviewThreadReply'))
    ).toEqual([false, false])
    for (const release of held.splice(0)) release()
    await expect(mark).resolves.toEqual({ ok: true })
    await expect(other).resolves.toEqual({ ok: true })
    await vi.waitFor(() => expect(mutations()).toHaveLength(3))
    expect(mutations()[2]!.query).toContain('addPullRequestReviewThreadReply')
    for (const release of held.splice(0)) release()
    await expect(reply).resolves.toEqual({ ok: true })
  })
})
