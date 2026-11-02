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
    activeProjectId: async () => PROJECT.id,
    credentials,
    resolver,
    client,
    rest: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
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
    activeProjectId: async () => PROJECT.id,
    credentials: { get: vi.fn(async () => CREDENTIAL), invalidate: vi.fn() },
    resolver: {
      resolve: vi.fn(async () => {
        const locator = parseGitHubRemoteUrl('git@github.com:acme/web.git')
        return locator ? { ...locator, remoteName: 'origin' } : null
      })
    },
    client,
    rest: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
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

const SECRET = 'ghp_secret'

describe('PullRequestService review thread reply bounds', () => {
  it('sends a 65,536-character body and refuses 65,537 before any credential or call', async () => {
    const ok = setup()
    await expect(
      ok.service.replyToReviewThread({ ...REPLY, body: 'x'.repeat(65_536) })
    ).resolves.toEqual({ ok: true })
    expect(ok.writes()).toHaveLength(1)
    expect((ok.writes()[0]!.variables.body as string).length).toBe(65_536)

    const bad = setup()
    await expect(
      bad.service.replyToReviewThread({ ...REPLY, body: 'x'.repeat(65_537) })
    ).resolves.toMatchObject({ ok: false, error: { kind: 'failed' } })
    for (const body of ['', ' ', '\n\t  \r\n', '  ']) {
      await expect(bad.service.replyToReviewThread({ ...REPLY, body })).resolves.toMatchObject({
        ok: false
      })
    }
    expect(bad.credentials.get).not.toHaveBeenCalled()
    expect(bad.reads()).toHaveLength(0)
    expect(bad.writes()).toHaveLength(0)
  })

  it('carries GraphQL injection strings in the thread id and body only as variables', async () => {
    const hostile = 'PRRT_1"){ deleteRepository(input:{repositoryId:"R"}) { x } }#'
    const { service, writes, reads } = setup({ read: () => threadsPage([{ id: hostile }]) })
    await expect(
      service.replyToReviewThread({ ...REPLY, threadId: hostile, body: hostile })
    ).resolves.toEqual({ ok: true })
    expect(writes()[0]!.document).not.toContain('deleteRepository')
    expect(writes()[0]!.variables).toEqual({ threadId: hostile, body: hostile })
    expect(reads().every((read) => !read.document.includes('deleteRepository'))).toBe(true)
  })
})

describe('PullRequestService review thread write guards', () => {
  it('refuses a thread id of another pull request: two reads, no mutation, and the cache answers afterwards', async () => {
    const { service, reads, writes } = setup({
      read: () => threadsPage([{ id: 'PRRT_1' }])
    })
    await expect(
      service.replyToReviewThread({ ...REPLY, threadId: 'PRRT_OF_PR_8' })
    ).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'This conversation is not part of this pull request.' }
    })
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, threadId: 'PRRT_OF_PR_8' })
    ).resolves.toMatchObject({ ok: false })
    expect(writes()).toHaveLength(0)
    const before = reads().length
    await service.reviewThreads(INPUT)
    expect(reads().length).toBe(before)
  })

  it('refuses a repository that is not the remote, in any write, with no credential read and no call', async () => {
    const { service, credentials, reads, writes } = setup({ remote: 'git@github.com:evil/web.git' })
    await expect(service.replyToReviewThread(REPLY)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    await expect(service.setReviewThreadResolved(RESOLVE)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, repository: 'acme/web2' })
    ).resolves.toMatchObject({ ok: false })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(reads()).toHaveLength(0)
    expect(writes()).toHaveLength(0)
  })

  it('makes no call at all without a credential', async () => {
    const { service, reads, writes } = setup({ credential: null })
    await expect(service.replyToReviewThread(REPLY)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_required' }
    })
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, resolved: false })
    ).resolves.toMatchObject({ ok: false, error: { kind: 'auth_required' } })
    expect(reads()).toHaveLength(0)
    expect(writes()).toHaveLength(0)
  })

  it('refuses resolving a thread GitHub already resolved and reopening an open one', async () => {
    const { service, writes } = setup({
      read: () =>
        threadsPage([
          { id: 'PRRT_1', isResolved: true, viewerCanResolve: false, viewerCanUnresolve: true },
          { id: 'PRRT_2', isResolved: false, viewerCanResolve: true, viewerCanUnresolve: false }
        ])
    })
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, threadId: 'PRRT_1', resolved: true })
    ).resolves.toMatchObject({ ok: false })
    await expect(
      service.setReviewThreadResolved({ ...RESOLVE, threadId: 'PRRT_2', resolved: false })
    ).resolves.toMatchObject({ ok: false })
    expect(writes()).toHaveLength(0)
  })
})

describe('PullRequestService review thread writes refused over the GraphQL client', () => {
  const variants: Array<[string, () => Response]> = [
    ['plain 403', () => new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 })],
    [
      '403 resource not accessible',
      () =>
        new Response(
          JSON.stringify({ message: 'Resource not accessible by personal access token' }),
          { status: 403 }
        )
    ],
    [
      '200 FORBIDDEN type',
      () =>
        new Response(
          JSON.stringify({ data: null, errors: [{ type: 'FORBIDDEN', message: 'nope' }] }),
          { status: 200 }
        )
    ],
    [
      '200 untyped resource not accessible',
      () =>
        new Response(
          JSON.stringify({
            data: null,
            errors: [{ message: 'Resource not accessible by integration' }]
          }),
          { status: 200 }
        )
    ]
  ]
  for (const [name, answer] of variants) {
    it(`maps ${name} to forbidden for reply and resolve, and never echoes the token`, async () => {
      const { service } = setupOverFetch({ threads: [{ id: 'PRRT_1' }], mutate: answer })
      const reply = await service.replyToReviewThread(REPLY)
      const resolve = await service.setReviewThreadResolved(RESOLVE)
      expect(reply).toMatchObject({ ok: false, error: { kind: 'forbidden' } })
      expect(resolve).toMatchObject({ ok: false, error: { kind: 'forbidden' } })
      expect(JSON.stringify([reply, resolve])).not.toContain(SECRET)
    })
  }
})

describe('PullRequestService review thread write order', () => {
  it('a failed write does not block the next write for the same pull request', async () => {
    let n = 0
    const { service, writes } = setup({
      write: () => {
        n += 1
        if (n === 1) throw new GitHubApiError('network', 'offline')
        return { data: {} }
      }
    })
    const first = service.replyToReviewThread(REPLY)
    const second = service.setReviewThreadResolved(RESOLVE)
    await expect(first).resolves.toMatchObject({ ok: false })
    await expect(second).resolves.toEqual({ ok: true })
    expect(writes()).toHaveLength(2)
  })

  it('a thrown (non-API) error in a write does not block the queue', async () => {
    let n = 0
    const { service, writes } = setup({
      write: () => {
        n += 1
        if (n === 1) throw new Error('boom')
        return { data: {} }
      }
    })
    const first = service.replyToReviewThread(REPLY)
    const second = service.replyToReviewThread({ ...REPLY, body: 'again' })
    await expect(first).resolves.toMatchObject({ ok: false, error: { kind: 'failed' } })
    await expect(second).resolves.toEqual({ ok: true })
    expect(writes().map((w) => w.variables.body)).toEqual([REPLY.body, 'again'])
  })

  it('reply, resolve, unresolve on one PR reach GitHub in the order sent', async () => {
    const held: Array<() => void> = []
    const order: string[] = []
    const { service } = setup({
      write: (call) =>
        new Promise((resolve) => {
          order.push(
            call.document.includes('unresolve')
              ? 'unresolve'
              : call.document.includes('resolveReviewThread')
                ? 'resolve'
                : 'reply'
          )
          held.push(() => resolve({ data: {} }))
        })
    })
    const a = service.replyToReviewThread(REPLY)
    const b = service.setReviewThreadResolved(RESOLVE)
    const c = service.setReviewThreadResolved({ ...RESOLVE, resolved: false })
    for (let i = 0; i < 3; i += 1) {
      await vi.waitFor(() => expect(held.length).toBe(1))
      held.shift()!()
    }
    await Promise.all([a, b, c])
    expect(order).toEqual(['reply', 'resolve', 'unresolve'])
  })

  it('writes for different pull requests run concurrently', async () => {
    const held: Array<() => void> = []
    const { service, writes } = setup({
      write: () => new Promise((resolve) => held.push(() => resolve({ data: {} })))
    })
    const a = service.replyToReviewThread(REPLY)
    const b = service.replyToReviewThread({ ...REPLY, number: 8 })
    await vi.waitFor(() => expect(writes()).toHaveLength(2))
    held.forEach((release) => release())
    await expect(Promise.all([a, b])).resolves.toEqual([{ ok: true }, { ok: true }])
  })
})

describe('PullRequestService review thread cache after a write', () => {
  it('a read started before a write lands is not stored; the next read is fresh and post-write', async () => {
    let resolvedOnGitHub = false
    const heldReads: Array<() => void> = []
    let holdReads = false
    const { service, reads } = setup({
      read: () => {
        const answer = threadsPage([{ id: 'PRRT_1', isResolved: resolvedOnGitHub }])
        if (!holdReads) return answer
        return new Promise((resolve) => heldReads.push(() => resolve(answer)))
      },
      write: () => {
        resolvedOnGitHub = true
        return { data: {} }
      }
    })
    await service.reviewThreads(INPUT)
    holdReads = true
    const stale = service.reviewThreads({ ...INPUT, refresh: true })
    await vi.waitFor(() => expect(heldReads).toHaveLength(1))
    holdReads = false
    await expect(service.setReviewThreadResolved(RESOLVE)).resolves.toEqual({ ok: true })
    heldReads.shift()!()
    const staleAnswer = await stale
    expect(staleAnswer.ok && staleAnswer.threads.threads[0]!.isResolved).toBe(false)
    const count = reads().length
    const after = await service.reviewThreads(INPUT)
    expect(reads().length).toBe(count + 1)
    expect(after.ok && after.threads.threads[0]!.isResolved).toBe(true)
  })

  it('a failed write also forgets the cache (it may have landed)', async () => {
    const { service, reads } = setup({
      write: () => {
        throw new GitHubApiError('network', 'reset')
      }
    })
    await service.reviewThreads(INPUT)
    await service.replyToReviewThread(REPLY)
    const count = reads().length
    await service.reviewThreads(INPUT)
    expect(reads().length).toBe(count + 1)
  })
})

describe('PullRequestService review thread writes and viewed marks share one queue', () => {
  it('a viewed write sent after a held reply waits for it', async () => {
    const held: Array<() => void> = []
    const { service, mutations } = setupOverFetch({
      threads: [{ id: 'PRRT_1' }],
      mutate: () =>
        new Promise<Response>((resolve) =>
          held.push(() => resolve(new Response('{"data":{}}', { status: 200 })))
        )
    })
    const reply = service.replyToReviewThread(REPLY)
    const mark = service.setFilesViewed({ ...INPUT, paths: ['x.ts'], viewed: true, headSha: HEAD })
    await vi.waitFor(() => expect(mutations()).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mutations()).toHaveLength(1)
    expect(mutations()[0]!.query).toContain('addPullRequestReviewThreadReply')
    held.shift()!()
    await expect(reply).resolves.toEqual({ ok: true })
    await vi.waitFor(() => expect(mutations()).toHaveLength(2))
    held.shift()!()
    await expect(mark).resolves.toEqual({ ok: true })
  })
})
