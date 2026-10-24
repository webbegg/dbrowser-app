import { describe, expect, it, vi } from 'vitest'

import {
  GitHubApiError,
  createGitHubGraphQlClient,
  type GitHubGraphQlClient
} from './gitHubGraphQlClient'
import { createGitHubRateLimit } from './gitHubRateLimit'
import { slowFetch } from './slowFetch.testing'

const NOW = Date.parse('2026-10-14T12:00:00Z')
const RESET_SECONDS = NOW / 1000 + 3600
const CREDENTIAL = { token: 'ghp_secret', source: 'settings', fingerprint: 'abc' } as const

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })
}

async function failure(pending: Promise<unknown>): Promise<GitHubApiError> {
  const cause = await pending.then(
    () => undefined,
    (error: unknown) => error
  )
  if (!(cause instanceof GitHubApiError)) throw new Error('expected a GitHubApiError')
  return cause
}

function client(
  fetch: typeof globalThis.fetch,
  now = (): number => NOW
): { rateLimit: ReturnType<typeof createGitHubRateLimit>; client: GitHubGraphQlClient } {
  const rateLimit = createGitHubRateLimit({ now })
  return { rateLimit, client: createGitHubGraphQlClient({ fetch, rateLimit, now }) }
}

describe('createGitHubGraphQlClient', () => {
  it('posts the document to api.github.com with the token, version and user agent', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      reply(200, { data: { viewer: { login: 'bilal' } } })
    )
    const { client: instance } = client(fetch)

    await expect(
      instance.query(CREDENTIAL, 'query { viewer { login } }', { q: 'x' })
    ).resolves.toEqual({ data: { viewer: { login: 'bilal' } } })

    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://api.github.com/graphql')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      Authorization: 'bearer ghp_secret',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dbrowser'
    })
    expect(JSON.parse(String(init?.body))).toEqual({
      query: 'query { viewer { login } }',
      variables: { q: 'x' }
    })
  })

  it('maps 401 to an invalid token without echoing the token', async () => {
    const { client: instance } = client(async () => reply(401, { message: 'Bad credentials' }))
    const error = await failure(instance.query(CREDENTIAL, 'query { viewer { login } }'))
    expect(error.kind).toBe('auth_invalid')
    expect(String(error.message)).not.toContain('ghp_secret')
  })

  it('maps a rate limit to its reset time, then refuses background reads until then', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      reply(
        200,
        { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] },
        {
          'x-ratelimit-resource': 'graphql',
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(RESET_SECONDS)
        }
      )
    )
    const { client: instance } = client(fetch)
    const error = await failure(instance.query(CREDENTIAL, 'q', {}, { interactive: true }))
    expect(error.kind).toBe('rate_limited')
    expect(error.retryAt).toBe(RESET_SECONDS * 1000)

    const paused = await failure(instance.query(CREDENTIAL, 'q'))
    expect(paused.kind).toBe('rate_limited')
    expect(paused.retryAt).toBe(RESET_SECONDS * 1000)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('leaves the last tenth of the quota to interactive reads', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      reply(
        200,
        { data: {} },
        {
          'x-ratelimit-resource': 'graphql',
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '400',
          'x-ratelimit-reset': String(RESET_SECONDS)
        }
      )
    )
    const { client: instance } = client(fetch)
    await instance.query(CREDENTIAL, 'q', {}, { interactive: true })
    const refused = await failure(instance.query(CREDENTIAL, 'q'))
    expect(refused.kind).toBe('rate_limited')
    await expect(instance.query(CREDENTIAL, 'q', {}, { interactive: true })).resolves.toEqual({
      data: {}
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('maps an unreachable host to a network error', async () => {
    const { client: instance } = client(async () => {
      throw new TypeError('fetch failed')
    })
    const error = await failure(instance.query(CREDENTIAL, 'q'))
    expect(error.kind).toBe('network')
  })

  it('maps GraphQL errors and server errors to a failure with their message', async () => {
    const { client: failing } = client(async () =>
      reply(200, { errors: [{ type: 'INVALID', message: 'Something went wrong' }] })
    )
    const error = await failure(failing.query(CREDENTIAL, 'q'))
    expect(error.kind).toBe('failed')
    expect(error.message).toContain('Something went wrong')

    const { client: down } = client(async () => reply(502, {}))
    expect((await failure(down.query(CREDENTIAL, 'q'))).kind).toBe('failed')

    const { client: garbled } = client(async () => new Response('<html>', { status: 200 }))
    expect((await failure(garbled.query(CREDENTIAL, 'q'))).kind).toBe('failed')
  })

  it('keeps the GraphQL error types of a failure, so a caller can tell a refusal apart', async () => {
    const { client: instance } = client(async () =>
      reply(200, {
        data: { f0: null },
        errors: [
          { type: 'FORBIDDEN', message: 'Resource not accessible by personal access token' },
          { message: 'untyped' }
        ]
      })
    )
    const error = await failure(instance.query(CREDENTIAL, 'mutation { f0: x }'))
    expect(error.kind).toBe('failed')
    expect(error.types).toEqual(['FORBIDDEN'])
    expect(error.message).toBe(
      'GitHub could not answer: Resource not accessible by personal access token; untyped'
    )
    const { client: plain } = client(async () => reply(500, { message: 'boom' }))
    expect((await failure(plain.query(CREDENTIAL, 'q'))).types).toEqual([])
  })

  it('stops reading an answer larger than a list holds and fails it', async () => {
    let pulled = 0
    const chunk = new TextEncoder().encode(' '.repeat(64 * 1024))
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 1024) controller.close()
        else controller.enqueue(chunk)
      }
    })
    const { client: instance } = client(async () => new Response(stream, { status: 200 }))
    const error = await failure(instance.query(CREDENTIAL, 'q'))
    expect(error.kind).toBe('failed')
    expect(error.message).toBe('GitHub answered with more than a list holds.')
    // 8 MiB is 128 chunks; the 64 MiB body is never read to its end.
    expect(pulled).toBeLessThan(140)
  })

  it('keeps one timeout over the headers and the body, as the list and detail rely on', async () => {
    // Every kilobyte arrives within the timeout, but the whole body does not.
    const instance = createGitHubGraphQlClient({
      fetch: slowFetch({ chunks: 8, intervalMs: 20 }),
      rateLimit: createGitHubRateLimit({ now: () => NOW }),
      now: () => NOW,
      timeoutMs: 60
    })
    const error = await failure(instance.query(CREDENTIAL, 'query { viewer { login } }'))
    expect(error.kind).toBe('network')
    expect(error.message).toBe('Could not reach GitHub. Check your connection.')
  })
})
