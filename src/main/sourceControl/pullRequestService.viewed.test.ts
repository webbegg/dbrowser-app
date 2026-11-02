import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import {
  decodePullRequestSetFilesViewedInput,
  type PullRequestSetFilesViewedInput,
  type PullRequestViewedFilesInput
} from '@shared/contracts/pullRequestViewed'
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
const MOVED = 'c'.repeat(40)
const INPUT: PullRequestViewedFilesInput = { projectId: 'web', repository: 'acme/web', number: 7 }
const SET: PullRequestSetFilesViewedInput = {
  ...INPUT,
  paths: ['src/app.ts'],
  viewed: true,
  headSha: HEAD
}

const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}

function filesPage(
  files: ReadonlyArray<{ path: string; viewerViewedState: string }>,
  options: { next?: string | null; head?: string } = {}
): unknown {
  return {
    data: {
      repository: {
        pullRequest: {
          id: 'PR_kw7',
          headRefOid: options.head ?? HEAD,
          files: {
            pageInfo: { hasNextPage: options.next != null, endCursor: options.next ?? null },
            nodes: files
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
    /** Answers a read of the marks, by its `after` cursor. */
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
      : filesPage([
          { path: 'src/app.ts', viewerViewedState: 'VIEWED' },
          { path: 'src/b.ts', viewerViewedState: 'UNVIEWED' }
        ])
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

describe('PullRequestService.viewedFiles', () => {
  it("refuses a repository that is not the project's remote before any credential or call", async () => {
    const { service, credentials, reads } = setup({ remote: 'git@github.com:acme/other.git' })
    await expect(service.viewedFiles(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(reads()).toHaveLength(0)
  })

  it('asks for a token when there is none', async () => {
    const { service } = setup({ credential: null })
    await expect(service.viewedFiles(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_required' }
    })
  })

  it('reads every page of marks, then answers from a short cache until a refresh', async () => {
    const { service, reads } = setup({
      read: (after) =>
        after === null
          ? filesPage([{ path: 'a.ts', viewerViewedState: 'VIEWED' }], { next: 'P2' })
          : filesPage([{ path: 'b.ts', viewerViewedState: 'DISMISSED' }])
    })
    const response = await service.viewedFiles(INPUT)
    expect(response).toEqual({
      ok: true,
      viewed: {
        projectId: 'web',
        repository: 'acme/web',
        number: 7,
        nodeId: 'PR_kw7',
        headSha: HEAD,
        files: [
          { path: 'a.ts', state: 'viewed' },
          { path: 'b.ts', state: 'dismissed' }
        ],
        truncated: false
      },
      fetchedAt: new Date(NOW).toISOString()
    })
    expect(reads().map((call) => call.variables)).toEqual([
      { owner: 'acme', name: 'web', number: 7, after: null },
      { owner: 'acme', name: 'web', number: 7, after: 'P2' }
    ])
    await service.viewedFiles(INPUT)
    expect(reads()).toHaveLength(2)
    await service.viewedFiles({ ...INPUT, refresh: true })
    expect(reads()).toHaveLength(4)
  })

  it('stops at GitHub’s 3000 files, or at a cursor seen twice, as truncated', async () => {
    const endless = setup({
      read: (_after, count) =>
        filesPage([{ path: `f${count}.ts`, viewerViewedState: 'VIEWED' }], { next: `P${count}` })
    })
    const response = await endless.service.viewedFiles(INPUT)
    expect(endless.reads()).toHaveLength(30)
    expect(response).toMatchObject({ ok: true, viewed: { truncated: true } })
    const looping = setup({ read: () => filesPage([], { next: 'SAME' }) })
    await expect(looping.service.viewedFiles(INPUT)).resolves.toMatchObject({
      ok: true,
      viewed: { truncated: true }
    })
    expect(looping.reads()).toHaveLength(2)
  })

  it('says GitHub has no such pull request, however GitHub put it', async () => {
    const missing = setup({ read: () => ({ data: { repository: { pullRequest: null } } }) })
    await expect(missing.service.viewedFiles(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found', message: 'GitHub has no pull request #7 in acme/web.' }
    })
    const thrown = setup({
      read: () => {
        throw new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
      }
    })
    await expect(thrown.service.viewedFiles(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
  })
})

describe('PullRequestService.setFilesViewed', () => {
  it('marks the paths with one aliased mutation addressed to the pull request’s node', async () => {
    const { service, writes } = setup()
    await expect(service.setFilesViewed(SET)).resolves.toEqual({ ok: true })
    expect(writes()).toHaveLength(1)
    expect(writes()[0]!.document).toContain('f0: markFileAsViewed(')
    expect(writes()[0]!.variables).toEqual({ pullRequestId: 'PR_kw7', f0_path: 'src/app.ts' })
    await service.setFilesViewed({ ...SET, viewed: false })
    expect(writes()[1]!.document).toContain('f0: unmarkFileAsViewed(')
  })

  it('sends a large batch as documents of at most 50 fields', async () => {
    const paths = Array.from({ length: 100 }, (_, index) => `f${index}.ts`)
    const { service, writes } = setup({
      read: () => filesPage(paths.map((path) => ({ path, viewerViewedState: 'UNVIEWED' })))
    })
    await expect(service.setFilesViewed({ ...SET, paths })).resolves.toEqual({ ok: true })
    expect(writes().map((call) => Object.keys(call.variables).length - 1)).toEqual([50, 50])
    expect(writes()[1]!.variables.f0_path).toBe('f50.ts')
  })

  it('reads the marks again after a write instead of answering from the cache', async () => {
    const { service, reads } = setup()
    await service.viewedFiles(INPUT)
    expect(reads()).toHaveLength(1)
    await service.setFilesViewed(SET)
    await service.viewedFiles(INPUT)
    expect(reads()).toHaveLength(2)
  })

  it('refuses a head that moved since the diff on screen, after checking past the cache', async () => {
    const { service, reads, writes } = setup({
      read: () =>
        filesPage([{ path: 'src/app.ts', viewerViewedState: 'UNVIEWED' }], { head: MOVED })
    })
    await expect(service.setFilesViewed(SET)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'stale',
        message:
          'This pull request changed since its changes were loaded. Refresh to see the new changes.'
      }
    })
    expect(reads()).toHaveLength(2)
    expect(writes()).toHaveLength(0)
  })

  it('writes when a fresh read shows the head the reader saw, though the cache was older', async () => {
    const { service, writes } = setup({
      read: (_after, count) =>
        filesPage([{ path: 'src/app.ts', viewerViewedState: 'UNVIEWED' }], {
          head: count === 1 ? MOVED : HEAD
        })
    })
    await service.viewedFiles(INPUT)
    await expect(service.setFilesViewed(SET)).resolves.toEqual({ ok: true })
    expect(writes()).toHaveLength(1)
  })

  it('refuses paths that are not in the pull request when its file list is whole', async () => {
    const { service, writes } = setup()
    await expect(
      service.setFilesViewed({ ...SET, paths: ['src/app.ts', 'elsewhere.ts'] })
    ).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'Some of these files are not part of this pull request.' }
    })
    expect(writes()).toHaveLength(0)
    const partial = setup({
      read: (_after, count) =>
        filesPage([{ path: `f${count}.ts`, viewerViewedState: 'UNVIEWED' }], { next: `P${count}` })
    })
    await expect(
      partial.service.setFilesViewed({ ...SET, paths: ['beyond-the-list.ts'] })
    ).resolves.toEqual({ ok: true })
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
        'GitHub could not answer: Resource not accessible by integration',
        undefined,
        200
      )
    ]
  ])('reports %s as a token that cannot mark files', async (_label, refusal) => {
    const { service } = setup({
      write: () => {
        throw refusal
      }
    })
    await expect(service.setFilesViewed(SET)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'forbidden',
        message:
          'GitHub did not let this token mark files as viewed in acme/web. Marking files needs a token that can write to pull requests.'
      }
    })
  })

  it('keeps other failures as they were, and drops a refused token', async () => {
    const failed = setup({
      write: () => {
        throw new GitHubApiError('failed', 'GitHub could not answer (HTTP 502).', undefined, 502)
      }
    })
    await expect(failed.service.setFilesViewed(SET)).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'GitHub could not answer (HTTP 502).' }
    })
    const refused = setup({
      write: () => {
        throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
      }
    })
    await expect(refused.service.setFilesViewed(SET)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(refused.credentials.invalidate).toHaveBeenCalled()
  })

  it("refuses a repository that is not the project's remote before any call", async () => {
    const { service, credentials, reads, writes } = setup({
      remote: 'git@github.com:acme/other.git'
    })
    await expect(service.setFilesViewed(SET)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(reads()).toHaveLength(0)
    expect(writes()).toHaveLength(0)
  })
})

type Sent = { query: string; variables: Record<string, unknown> }

/** The service over the real GraphQL client, with only `fetch` faked. */
function setupOverFetch(options: {
  files: ReadonlyArray<string>
  head?: string
  remote?: string
  /** Answers a mutation; may wait. */
  mutate?: (sent: Sent) => Response | Promise<Response>
}): {
  service: ReturnType<typeof createPullRequestService>
  fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  mutations: () => Sent[]
} {
  const sent: Sent[] = []
  const credentials = { get: vi.fn(async () => CREDENTIAL), invalidate: vi.fn() }
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Sent
    sent.push(body)
    if (body.query.startsWith('mutation')) {
      return options.mutate
        ? options.mutate(body)
        : new Response(JSON.stringify({ data: {} }), { status: 200 })
    }
    const page = filesPage(
      options.files.map((path) => ({ path, viewerViewedState: 'UNVIEWED' })),
      { head: options.head }
    )
    return new Response(JSON.stringify(page), { status: 200 })
  })
  const client = createGitHubGraphQlClient({
    fetch,
    rateLimit: createGitHubRateLimit({ now: () => NOW }),
    now: () => NOW
  })
  const url = options.remote ?? 'git@github.com:acme/web.git'
  const service = createPullRequestService({
    listProjects: async () => [PROJECT],
    activeProjectId: async () => PROJECT.id,
    credentials,
    resolver: {
      resolve: vi.fn(async () => {
        const locator = parseGitHubRemoteUrl(url)
        return locator ? { ...locator, remoteName: 'origin' } : null
      })
    },
    client,
    rest: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
    viewer: createGitHubViewerCache({ client, now: () => NOW }),
    now: () => NOW
  })
  return {
    service,
    fetch,
    credentials,
    mutations: () => sent.filter((body) => body.query.startsWith('mutation'))
  }
}

const HOSTILE_PATHS = [
  '../../etc/passwd',
  '"}){ x }',
  '$pullRequestId',
  'a\\"b',
  'ünï/💥.ts',
  ' lead and trail ',
  'f0_path',
  '"""block"""',
  'x\ny'
]

describe('PullRequestService.setFilesViewed over the GraphQL client', () => {
  it('carries every path as a variable, never in the document, to the node GitHub named', async () => {
    const { service, mutations } = setupOverFetch({ files: HOSTILE_PATHS })
    const input = decodePullRequestSetFilesViewedInput({
      ...SET,
      paths: HOSTILE_PATHS,
      token: 'ghp_evil',
      pullRequestId: 'PR_evil'
    })
    await expect(service.setFilesViewed(input)).resolves.toEqual({ ok: true })
    expect(mutations()).toHaveLength(1)
    const [write] = mutations()
    // Two of the paths are words the document itself uses.
    for (const path of HOSTILE_PATHS.filter((p) => p !== 'f0_path' && p !== '$pullRequestId')) {
      expect(write!.query).not.toContain(path)
    }
    const lines = write!.query.split('\n')
    expect(lines[0]).toMatch(/^mutation\(\$pullRequestId: ID!(, \$f\d+_path: String!)+\) \{$/)
    for (const line of lines.slice(1, -1)) {
      expect(line).toMatch(
        /^ {2}f(\d+): markFileAsViewed\(input: \{ pullRequestId: \$pullRequestId, path: \$f\1_path \}\) \{ clientMutationId \}$/
      )
    }
    expect(write!.variables.pullRequestId).toBe('PR_kw7')
    expect(HOSTILE_PATHS.map((_, index) => write!.variables[`f${index}_path`])).toEqual(
      HOSTILE_PATHS
    )
    expect(write!.query).not.toContain('unmarkFileAsViewed')
  })

  it('unmarks 100 paths as two documents of 50 uniquely aliased fields, in order', async () => {
    const files = Array.from({ length: 100 }, (_, index) => `f/${index}.ts`)
    const { service, mutations } = setupOverFetch({ files })
    await expect(service.setFilesViewed({ ...SET, paths: files, viewed: false })).resolves.toEqual({
      ok: true
    })
    expect(mutations()).toHaveLength(2)
    const carried: unknown[] = []
    for (const write of mutations()) {
      const aliases = [...write.query.matchAll(/^ {2}(f\d+): unmarkFileAsViewed/gm)].map(
        (match) => match[1]
      )
      expect(aliases).toHaveLength(50)
      expect(new Set(aliases).size).toBe(50)
      expect(write.query).not.toMatch(/\bmarkFileAsViewed/)
      carried.push(...aliases.map((alias) => write.variables[`${alias}_path`]))
    }
    expect(carried).toEqual(files)
  })

  it('sends no mutation for a moved head, an unknown path or a foreign remote', async () => {
    const moved = setupOverFetch({ files: ['x.ts'], head: MOVED })
    await expect(moved.service.setFilesViewed({ ...SET, paths: ['x.ts'] })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'stale' }
    })
    expect(moved.mutations()).toHaveLength(0)

    const unknown = setupOverFetch({ files: ['x.ts'] })
    await expect(
      unknown.service.setFilesViewed({ ...SET, paths: ['x.ts', 'y.ts'] })
    ).resolves.toMatchObject({ ok: false, error: { kind: 'failed' } })
    expect(unknown.mutations()).toHaveLength(0)

    const foreign = setupOverFetch({ files: ['x.ts'], remote: 'git@github.com:acme/other.git' })
    await expect(
      foreign.service.setFilesViewed({ ...SET, paths: ['x.ts'] })
    ).resolves.toMatchObject({ ok: false, error: { kind: 'not_found' } })
    expect(foreign.credentials.get).not.toHaveBeenCalled()
    expect(foreign.fetch).not.toHaveBeenCalled()
  })

  it.each([
    [
      'a FORBIDDEN error',
      (): Response =>
        new Response(
          JSON.stringify({ data: { f0: null }, errors: [{ type: 'FORBIDDEN', message: 'nope' }] }),
          { status: 200 }
        )
    ],
    [
      'a 403 “Resource not accessible”',
      (): Response =>
        new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), {
          status: 403
        })
    ]
  ])('reports %s from GitHub as forbidden', async (_label, mutate) => {
    const { service } = setupOverFetch({ files: ['x.ts'], mutate })
    await expect(service.setFilesViewed({ ...SET, paths: ['x.ts'] })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'forbidden' }
    })
  })

  it('keeps a 403 rate limit as rate limited', async () => {
    const { service } = setupOverFetch({
      files: ['x.ts'],
      mutate: () =>
        new Response('{"message":"API rate limit exceeded"}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0' }
        })
    })
    await expect(service.setFilesViewed({ ...SET, paths: ['x.ts'] })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'rate_limited' }
    })
  })

  it('fails when the second document fails, after the first was sent', async () => {
    const files = Array.from({ length: 100 }, (_, index) => `f/${index}.ts`)
    let sent = 0
    const { service, mutations } = setupOverFetch({
      files,
      mutate: () =>
        ++sent === 2
          ? new Response('boom', { status: 500 })
          : new Response('{"data":{}}', { status: 200 })
    })
    await expect(service.setFilesViewed({ ...SET, paths: files })).resolves.toMatchObject({
      ok: false
    })
    expect(mutations()).toHaveLength(2)
  })

  it('applies the writes for one pull request one after another, in the order they were sent', async () => {
    const held: Array<() => void> = []
    const { service, mutations } = setupOverFetch({
      files: ['x.ts'],
      mutate: () =>
        new Promise<Response>((resolve) =>
          held.push(() => resolve(new Response('{"data":{}}', { status: 200 })))
        )
    })
    const mark = service.setFilesViewed({ ...SET, paths: ['x.ts'], viewed: true })
    const unmark = service.setFilesViewed({ ...SET, paths: ['x.ts'], viewed: false })
    // Another pull request does not wait behind this one.
    const other = service.setFilesViewed({ ...SET, number: 8, paths: ['x.ts'], viewed: true })
    await vi.waitFor(() => expect(mutations()).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mutations()).toHaveLength(2)
    expect(mutations().map((write) => write.query.includes('unmarkFileAsViewed'))).toEqual([
      false,
      false
    ])

    for (const release of held.splice(0)) release()
    await expect(mark).resolves.toEqual({ ok: true })
    await expect(other).resolves.toEqual({ ok: true })
    await vi.waitFor(() => expect(mutations()).toHaveLength(3))
    expect(mutations()[2]!.query).toContain('unmarkFileAsViewed')
    for (const release of held.splice(0)) release()
    await expect(unmark).resolves.toEqual({ ok: true })
  })
})
