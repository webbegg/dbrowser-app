import { describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts/project'
import type { PullRequestDiffInput } from '@shared/contracts/pullRequestDiff'
import type { GitHubCredential } from './github/gitHubCredentials'
import { createGitHubViewerCache } from './github/gitHubAuth'
import { GitHubApiError, type GitHubGraphQlClient } from './github/gitHubGraphQlClient'
import { GitHubBodyTimeoutError } from './github/gitHubHttp'
import { parseGitHubRemoteUrl } from './github/gitHubRemote'
import { createGitHubRateLimit } from './github/gitHubRateLimit'
import { createGitHubRestClient, type GitHubRestClient } from './github/gitHubRestClient'
import { createPullRequestService } from './pullRequestService'

const NOW = Date.parse('2026-10-14T12:00:00Z')
const CREDENTIAL: GitHubCredential = { token: 'ghp_secret', source: 'env', fingerprint: 'f1' }
const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const INPUT: PullRequestDiffInput = { projectId: 'web', repository: 'acme/web', number: 7 }
const DIFF_ACCEPT = 'application/vnd.github.diff'

const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}

const DIFF = [
  'diff --git a/src/app.ts b/src/app.ts',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1 +1,2 @@',
  '-old',
  '+new',
  '+more',
  ''
].join('\n')

type Answer = { body: string; truncated?: boolean } | GitHubApiError

function refs(changedFiles = 1): Answer {
  return {
    body: JSON.stringify({ head: { sha: HEAD }, base: { sha: BASE }, changed_files: changedFiles })
  }
}

function filesPage(page: number, size: number): Answer {
  return {
    body: JSON.stringify(
      Array.from({ length: size }, (_, index) => ({
        filename: `file-${page}-${index}.ts`,
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -0,0 +1 @@\n+x'
      }))
    )
  }
}

interface Setup {
  remote?: string | null
  credential?: GitHubCredential | null
  /** Answers by request: `refs`, `diff`, or `files:<page>`. */
  answer?: (request: string) => Answer | Promise<Answer>
  /** A real client in place of the scripted `answer`s. */
  rest?: GitHubRestClient
}

function setup(options: Setup = {}): {
  service: ReturnType<typeof createPullRequestService>
  credentials: { get: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }
  get: ReturnType<typeof vi.fn<GitHubRestClient['get']>>
  requests: () => string[]
} {
  const credentials = {
    get: vi.fn(async () => (options.credential === undefined ? CREDENTIAL : options.credential)),
    invalidate: vi.fn()
  }
  const url = options.remote === undefined ? 'git@github.com:acme/web.git' : options.remote
  const resolver = {
    resolve: vi.fn(async () => {
      const locator = url === null ? null : parseGitHubRemoteUrl(url)
      return locator ? { ...locator, remoteName: 'origin' } : null
    })
  }
  const name = (path: string, accept: string): string => {
    const page = /\/files\?per_page=100&page=(\d+)$/u.exec(path)
    if (page) return `files:${page[1]}`
    return accept === DIFF_ACCEPT ? 'diff' : 'refs'
  }
  const get = vi.fn<GitHubRestClient['get']>(async (_credential, path, getOptions) => {
    const request = name(path, getOptions.accept)
    const answer = options.answer
      ? await options.answer(request)
      : request === 'refs'
        ? refs()
        : request === 'diff'
          ? { body: DIFF }
          : filesPage(1, 0)
    if (answer instanceof GitHubApiError) throw answer
    return { body: answer.body, truncated: answer.truncated ?? false }
  })
  const client: GitHubGraphQlClient = { query: vi.fn() }
  const service = createPullRequestService({
    listProjects: async () => [PROJECT],
    credentials,
    resolver,
    client,
    rest: options.rest ?? { get },
    viewer: createGitHubViewerCache({ client, now: () => NOW }),
    now: () => NOW
  })
  const requests = (): string[] =>
    get.mock.calls.map(([, path, getOptions]) => name(path, getOptions.accept))
  return { service, credentials, get, requests }
}

function refused(status: number): GitHubApiError {
  return new GitHubApiError(
    'failed',
    `GitHub could not answer (HTTP ${status}).`,
    undefined,
    status
  )
}

describe('PullRequestService.diff', () => {
  it("refuses a repository that is not the project's remote before any credential or call", async () => {
    const { service, credentials, get } = setup({ remote: 'git@github.com:acme/other.git' })
    await expect(service.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    await expect(service.diff({ ...INPUT, projectId: 'missing' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()

    const { service: signedOut, get: none } = setup({ credential: null })
    await expect(signedOut.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_required' }
    })
    expect(none).not.toHaveBeenCalled()
  })

  it('reads the commits, then the unified diff with a size cap', async () => {
    const { service, get } = setup()
    const response = await service.diff(INPUT)
    expect(response).toEqual({
      ok: true,
      fetchedAt: new Date(NOW).toISOString(),
      diff: {
        projectId: 'web',
        repository: 'acme/web',
        number: 7,
        headSha: HEAD,
        baseSha: BASE,
        source: 'diff',
        files: [
          {
            path: 'src/app.ts',
            previousPath: null,
            status: 'modified',
            additions: 2,
            deletions: 1,
            patch: DIFF,
            binary: false,
            patchMissing: false
          }
        ],
        additions: 2,
        deletions: 1,
        changedFiles: 1,
        truncated: false
      }
    })
    expect(get.mock.calls.map(([, path, getOptions]) => [path, getOptions.accept])).toEqual([
      ['repos/acme/web/pulls/7', 'application/vnd.github+json'],
      ['repos/acme/web/pulls/7', DIFF_ACCEPT]
    ])
    expect(get.mock.calls[1]![2].maxBytes).toBe(20 * 1024 * 1024)
  })

  it('falls back to the paged file list when the diff is past the cap', async () => {
    const { service, requests } = setup({
      answer: (request) =>
        request === 'refs'
          ? refs(3)
          : request === 'diff'
            ? { body: DIFF.slice(0, 20), truncated: true }
            : filesPage(1, 3)
    })
    const response = await service.diff(INPUT)
    expect(requests()).toEqual(['refs', 'diff', 'files:1'])
    expect(response).toMatchObject({
      ok: true,
      diff: { source: 'files', changedFiles: 3, additions: 3, truncated: false }
    })
    if (response.ok) expect(response.diff.files).toHaveLength(3)
  })

  it.each([406, 422])(
    'falls back to the file list when GitHub refuses the diff (%i)',
    async (status) => {
      const { service, requests } = setup({
        answer: (request) =>
          request === 'refs' ? refs(2) : request === 'diff' ? refused(status) : filesPage(1, 2)
      })
      await expect(service.diff(INPUT)).resolves.toMatchObject({
        ok: true,
        diff: { source: 'files', changedFiles: 2 }
      })
      expect(requests()).toEqual(['refs', 'diff', 'files:1'])
    }
  )

  it('pages until a short page, and stops at GitHub’s 3000 files', async () => {
    const { service, requests } = setup({
      answer: (request) =>
        request === 'refs'
          ? refs(130)
          : request === 'diff'
            ? refused(406)
            : filesPage(Number(request.slice(6)), request === 'files:2' ? 30 : 100)
    })
    const response = await service.diff(INPUT)
    expect(requests()).toEqual(['refs', 'diff', 'files:1', 'files:2'])
    expect(response).toMatchObject({ ok: true, diff: { changedFiles: 130, truncated: false } })
    if (response.ok) expect(response.diff.files).toHaveLength(130)

    const { service: huge, requests: hugeRequests } = setup({
      answer: (request) =>
        request === 'refs'
          ? refs(3500)
          : request === 'diff'
            ? refused(406)
            : filesPage(Number(request.slice(6)), 100)
    })
    const capped = await huge.diff(INPUT)
    expect(hugeRequests()).toHaveLength(32)
    expect(hugeRequests().at(-1)).toBe('files:30')
    expect(capped).toMatchObject({ ok: true, diff: { changedFiles: 3500, truncated: true } })
    if (capped.ok) expect(capped.diff.files).toHaveLength(3000)
  })

  it('falls back to the file list when the diff body stalls, with body limits on both reads', async () => {
    const { service, requests, get } = setup({
      answer: (request) =>
        request === 'refs'
          ? refs(3)
          : request === 'diff'
            ? new GitHubBodyTimeoutError(200)
            : filesPage(1, 3)
    })
    const response = await service.diff(INPUT)
    expect(requests()).toEqual(['refs', 'diff', 'files:1'])
    expect(response).toMatchObject({ ok: true, diff: { source: 'files', truncated: false } })
    const [refsRead, diffRead, filesRead] = get.mock.calls.map(([, , getOptions]) => getOptions)
    expect(refsRead?.bodyTimeout).toBeUndefined()
    expect(diffRead?.bodyTimeout).toEqual({ idleMs: 30_000, totalMs: 180_000 })
    expect(filesRead?.bodyTimeout).toEqual({ idleMs: 30_000, totalMs: 180_000 })
  })

  it('reports a stalled file list as a network error', async () => {
    const { service } = setup({
      answer: (request) =>
        request === 'refs'
          ? refs(3)
          : request === 'diff'
            ? new GitHubBodyTimeoutError(200)
            : new GitHubBodyTimeoutError(200)
    })
    await expect(service.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'network' }
    })
  })

  it('answers too_large only when a page of the file list is past its cap too', async () => {
    const { service } = setup({
      answer: (request) =>
        request === 'refs'
          ? refs(2)
          : request === 'diff'
            ? { body: '', truncated: true }
            : { body: '[', truncated: true }
    })
    await expect(service.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'too_large' }
    })
  })

  it('reports the diff refusal when the file list fails too', async () => {
    const { service } = setup({
      answer: (request) =>
        request === 'refs' ? refs(2) : request === 'diff' ? refused(406) : refused(500)
    })
    await expect(service.diff(INPUT)).resolves.toEqual({
      ok: false,
      error: { kind: 'failed', message: 'GitHub could not answer (HTTP 406).' }
    })
  })

  it('maps a missing pull request, a refused token, a rate limit and the network', async () => {
    const notFound = setup({
      answer: () => new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
    })
    await expect(notFound.service.diff(INPUT)).resolves.toEqual({
      ok: false,
      error: { kind: 'not_found', message: 'GitHub has no pull request #7 in acme/web.' }
    })

    const invalid = setup({
      answer: () => new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
    })
    await expect(invalid.service.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'auth_invalid' }
    })
    expect(invalid.credentials.invalidate).toHaveBeenCalledTimes(1)

    const retryAt = NOW + 60_000
    const limited = setup({
      answer: () => new GitHubApiError('rate_limited', 'GitHub rate limit reached.', retryAt)
    })
    await expect(limited.service.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'rate_limited', retryAt: new Date(retryAt).toISOString() }
    })

    const offline = setup({
      answer: () => new GitHubApiError('network', 'Could not reach GitHub.')
    })
    await expect(offline.service.diff(INPUT)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'network' }
    })
  })

  it('caches a diff for 30 s, and refresh asks again', async () => {
    const { service, get } = setup()
    await service.diff(INPUT)
    await service.diff({ ...INPUT, repository: 'ACME/web' })
    expect(get).toHaveBeenCalledTimes(2)
    await service.diff({ ...INPUT, refresh: true })
    expect(get).toHaveBeenCalledTimes(4)
  })

  it('shares a read in flight and keeps a refresh shared while an older read finishes', async () => {
    const releases: Array<() => void> = []
    const { service, requests } = setup({
      answer: (request) =>
        request === 'refs'
          ? new Promise<Answer>((resolve) => {
              // The older read fails (so nothing is cached); the refresh succeeds.
              const answer = releases.length === 0 ? refused(502) : refs()
              releases.push(() => resolve(answer))
            })
          : { body: DIFF }
    })
    const first = service.diff(INPUT)
    const same = service.diff(INPUT)
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    const refresh = service.diff({ ...INPUT, refresh: true })
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    releases[0]!()
    await Promise.all([first, same])
    // The refresh is still running: a plain read joins it instead of asking again.
    const joined = service.diff(INPUT)
    await new Promise((resolve) => setTimeout(resolve, 0))
    releases[1]!()
    await Promise.all([refresh, joined])
    expect(requests().filter((request) => request === 'refs')).toHaveLength(2)
  })

  it('keeps the refresh answer when an older read finishes after it', async () => {
    const releases: Array<() => void> = []
    const { service, requests } = setup({
      answer: (request) =>
        request === 'refs'
          ? new Promise<Answer>((resolve) => {
              const sha = releases.length === 0 ? 'c'.repeat(40) : HEAD
              releases.push(() =>
                resolve({
                  body: JSON.stringify({ head: { sha }, base: { sha: BASE }, changed_files: 1 })
                })
              )
            })
          : { body: DIFF }
    })
    const older = service.diff(INPUT)
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    const refresh = service.diff({ ...INPUT, refresh: true })
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    releases[1]!()
    expect(await refresh).toMatchObject({ ok: true, diff: { headSha: HEAD } })
    releases[0]!()
    expect(await older).toMatchObject({ ok: true, diff: { headSha: 'c'.repeat(40) } })
    expect(await service.diff(INPUT)).toMatchObject({ ok: true, diff: { headSha: HEAD } })
    expect(requests().filter((request) => request === 'refs')).toHaveLength(2)
  })

  it('gives the diff its own rate limit copy', async () => {
    const { service } = setup({
      answer: () => new GitHubApiError('rate_limited', 'GitHub rate limit reached.')
    })
    await expect(service.diff(INPUT)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'GitHub rate limit reached. Try again once it resets.'
      }
    })
  })
})

describe('PullRequestService.diff through the REST client', () => {
  const MIB = 1024 * 1024

  /** A real REST client over a fetch that answers by request: `refs`, `diff`, or `files:<page>`. */
  function wired(answer: (request: string) => Response): {
    service: ReturnType<typeof createPullRequestService>
    credentials: ReturnType<typeof setup>['credentials']
    fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>
    requests: () => string[]
  } {
    const name = (url: string, accept: string): string => {
      const page = /\/files\?per_page=100&page=(\d+)$/u.exec(url)
      if (page) return `files:${page[1]}`
      return accept === DIFF_ACCEPT ? 'diff' : 'refs'
    }
    const acceptOf = (init?: RequestInit): string =>
      (init?.headers as Record<string, string> | undefined)?.Accept ?? ''
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) =>
      answer(name(String(url), acceptOf(init)))
    )
    const rest = createGitHubRestClient({
      fetch,
      rateLimit: createGitHubRateLimit({ now: () => NOW }),
      now: () => NOW
    })
    const { service, credentials } = setup({ rest })
    const requests = (): string[] =>
      fetch.mock.calls.map(([url, init]) => name(String(url), acceptOf(init)))
    return { service, credentials, fetch, requests }
  }

  const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200 })
  const refsBody = { head: { sha: HEAD }, base: { sha: BASE }, changed_files: 1 }

  /** A one-file diff padded with one long added line to exactly `bytes`. */
  function diffOf(bytes: number): string {
    const head = 'diff --git a/big.txt b/big.txt\n--- a/big.txt\n+++ b/big.txt\n@@ -0,0 +1 @@\n+'
    return `${head}${'x'.repeat(bytes - head.length - 1)}\n`
  }

  it('uses a diff exactly at the 20 MiB cap, and falls back one byte past it', async () => {
    const at = wired((request) =>
      request === 'refs' ? json(refsBody) : new Response(diffOf(20 * MIB), { status: 200 })
    )
    const exact = await at.service.diff(INPUT)
    expect(at.requests()).toEqual(['refs', 'diff'])
    expect(exact).toMatchObject({ ok: true, diff: { source: 'diff', additions: 1 } })

    const over = wired((request) =>
      request === 'refs'
        ? json(refsBody)
        : request === 'diff'
          ? new Response(diffOf(20 * MIB + 1), { status: 200 })
          : json([{ filename: 'big.txt', status: 'added', additions: 1, deletions: 0 }])
    )
    const fallback = await over.service.diff(INPUT)
    expect(over.requests()).toEqual(['refs', 'diff', 'files:1'])
    expect(fallback).toMatchObject({
      ok: true,
      diff: { source: 'files', truncated: false, files: [{ path: 'big.txt', patchMissing: true }] }
    })
  })

  it('answers too_large when a page of the file list is past its 8 MiB cap', async () => {
    const { service, requests } = wired((request) =>
      request === 'refs'
        ? json(refsBody)
        : request === 'diff'
          ? new Response('{}', { status: 406 })
          : new Response(`[${' '.repeat(8 * MIB)}]`, { status: 200 })
    )
    await expect(service.diff(INPUT)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'too_large',
        message: "This pull request's changes are too large to show here."
      }
    })
    expect(requests()).toEqual(['refs', 'diff', 'files:1'])
  })

  it('maps a 403 rate limit to rate_limited with its reset time', async () => {
    const reset = NOW / 1000 + 3600
    const { service } = wired(
      () =>
        new Response('{"message":"API rate limit exceeded"}', {
          status: 403,
          headers: {
            'x-ratelimit-resource': 'core',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(reset)
          }
        })
    )
    await expect(service.diff(INPUT)).resolves.toEqual({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'GitHub rate limit reached. Try again once it resets.',
        retryAt: new Date(reset * 1000).toISOString()
      }
    })
  })

  it('reads no credential and fetches nothing for a repository outside the project', async () => {
    const { service, credentials, fetch } = wired(() => json(refsBody))
    await expect(service.diff({ ...INPUT, repository: 'acme/other' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not_found' }
    })
    expect(credentials.get).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('PullRequestService.diff file list paging', () => {
  const fallback = (changedFiles: number | null, sizes: number[]): Setup['answer'] => {
    return (request) =>
      request === 'refs'
        ? {
            body: JSON.stringify({
              head: { sha: HEAD },
              base: { sha: BASE },
              ...(changedFiles === null ? {} : { changed_files: changedFiles })
            })
          }
        : request === 'diff'
          ? refused(406)
          : filesPage(Number(request.slice(6)), sizes[Number(request.slice(6)) - 1] ?? 0)
  }

  it('reads pages of 100, 100 and 5 as all 205 files', async () => {
    const { service, requests } = setup({ answer: fallback(null, [100, 100, 5]) })
    const response = await service.diff(INPUT)
    expect(requests()).toEqual(['refs', 'diff', 'files:1', 'files:2', 'files:3'])
    expect(response).toMatchObject({ ok: true, diff: { changedFiles: 205, truncated: false } })
    if (response.ok) expect(response.diff.files).toHaveLength(205)
  })

  it.each([
    [3000, false],
    [3500, true]
  ])('reads 30 full pages of %i changed files as truncated: %s', async (changed, truncated) => {
    const { service, requests } = setup({
      answer: fallback(
        changed,
        Array.from({ length: 30 }, () => 100)
      )
    })
    const response = await service.diff(INPUT)
    expect(requests().at(-1)).toBe('files:30')
    expect(response).toMatchObject({ ok: true, diff: { changedFiles: changed, truncated } })
    if (response.ok) expect(response.diff.files).toHaveLength(3000)
  })
})
