import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GitHubApiError } from './gitHubGraphQlClient'
import { GitHubAbortedError, GitHubBodyTimeoutError } from './gitHubHttp'
import { slowFetch } from './slowFetch.testing'
import { createGitHubRateLimit } from './gitHubRateLimit'
import { createGitHubRestClient, type GitHubRestClient } from './gitHubRestClient'

const NOW = Date.parse('2026-10-14T12:00:00Z')
const RESET_SECONDS = NOW / 1000 + 3600
const CREDENTIAL = { token: 'ghp_secret', source: 'settings', fingerprint: 'abc' } as const
const DIFF = 'application/vnd.github.diff'

function client(fetch: typeof globalThis.fetch): {
  rateLimit: ReturnType<typeof createGitHubRateLimit>
  client: GitHubRestClient
} {
  const rateLimit = createGitHubRateLimit({ now: () => NOW })
  return { rateLimit, client: createGitHubRestClient({ fetch, rateLimit, now: () => NOW }) }
}

async function failure(pending: Promise<unknown>): Promise<GitHubApiError> {
  const cause = await pending.then(
    () => undefined,
    (error: unknown) => error
  )
  if (!(cause instanceof GitHubApiError)) throw new Error('expected a GitHubApiError')
  return cause
}

/** A body served a kilobyte at a time, counting how much of it was asked for. */
function chunkedBody(chunks: number): { stream: ReadableStream<Uint8Array>; pulls: () => number } {
  let pulled = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1
      if (pulled > chunks) controller.close()
      else controller.enqueue(new TextEncoder().encode('x'.repeat(1024)))
    }
  })
  return { stream, pulls: () => pulled }
}

describe('createGitHubRestClient timeouts', () => {
  const read = (
    fetch: typeof globalThis.fetch,
    bodyTimeout?: { idleMs: number; totalMs: number }
  ): Promise<{ body: string; truncated: boolean }> =>
    createGitHubRestClient({
      fetch,
      rateLimit: createGitHubRateLimit({ now: () => NOW }),
      now: () => NOW,
      timeoutMs: 60
    }).get(CREDENTIAL, 'repos/acme/web/pulls/7', {
      accept: DIFF,
      maxBytes: 1024 * 1024,
      ...(bodyTimeout === undefined ? {} : { bodyTimeout })
    })

  describe('on a controlled clock', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    /** Runs the clock `ms` forward, then hands back how the read ended. */
    async function after<T>(pending: Promise<T>, ms: number): Promise<T> {
      const outcome = pending.then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      )
      await vi.advanceTimersByTimeAsync(ms)
      const settled = await Promise.race([outcome, Promise.resolve(null)])
      if (settled === null) throw new Error(`the read had not ended after ${ms} ms`)
      if ('error' in settled) throw settled.error
      return settled.value
    }

    it('reads a body slower than the header timeout while it keeps arriving', async () => {
      // 8 chunks 49 ms apart: every wait is under the 50 ms idle limit, the whole is past 60 ms.
      const answer = await after(
        read(slowFetch({ chunks: 8, intervalMs: 49 }), { idleMs: 50, totalMs: 2_000 }),
        1_000
      )
      expect(answer).toEqual({ body: 'x'.repeat(8 * 1024), truncated: false })
    })

    it('fails a body that stalls one tick past the idle timeout as a body timeout', async () => {
      const error = await failure(
        after(read(slowFetch({ chunks: 3, intervalMs: 51 }), { idleMs: 50, totalMs: 2_000 }), 1_000)
      )
      expect(error).toBeInstanceOf(GitHubBodyTimeoutError)
      expect(error.kind).toBe('network')
      expect(error.status).toBe(200)
    })

    it('fails a body that takes longer than the body total as a body timeout', async () => {
      const error = await failure(
        after(read(slowFetch({ chunks: 40, intervalMs: 10 }), { idleMs: 50, totalMs: 100 }), 1_000)
      )
      expect(error).toBeInstanceOf(GitHubBodyTimeoutError)
    })

    it('still fails headers slower than the header timeout as a network error', async () => {
      const error = await failure(
        after(
          read(slowFetch({ headerMs: 61, chunks: 1, intervalMs: 0 }), {
            idleMs: 50,
            totalMs: 2_000
          }),
          1_000
        )
      )
      expect(error.kind).toBe('network')
      expect(error).not.toBeInstanceOf(GitHubBodyTimeoutError)
    })
  })

  it('keeps one timeout over the headers and the body when no body timeout is asked', async () => {
    const error = await failure(read(slowFetch({ chunks: 8, intervalMs: 20 })))
    expect(error.kind).toBe('network')
    expect(error).not.toBeInstanceOf(GitHubBodyTimeoutError)
  })
})

describe('createGitHubRestClient stop signal', () => {
  const read = (
    fetch: typeof globalThis.fetch,
    signal: AbortSignal,
    bodyTimeout?: { idleMs: number; totalMs: number }
  ): Promise<{ body: string; truncated: boolean }> =>
    createGitHubRestClient({
      fetch,
      rateLimit: createGitHubRateLimit({ now: () => NOW }),
      now: () => NOW,
      timeoutMs: 5_000
    }).get(CREDENTIAL, 'repos/acme/web/pulls/7', {
      accept: DIFF,
      maxBytes: 1024 * 1024,
      signal,
      ...(bodyTimeout === undefined ? {} : { bodyTimeout })
    })

  it('stops waiting for headers once the signal aborts', async () => {
    const stop = new AbortController()
    const pending = failure(
      read(slowFetch({ headerMs: 5_000, chunks: 1, intervalMs: 0 }), stop.signal)
    )
    stop.abort()
    const error = await pending
    expect(error).toBeInstanceOf(GitHubAbortedError)
    expect(error.kind).toBe('network')
  })

  it.each([
    ['with', { idleMs: 5_000, totalMs: 10_000 }],
    ['without', undefined]
  ])('stops a body mid-read %s body limits', async (_label, bodyTimeout) => {
    const stop = new AbortController()
    const fetch = slowFetch({ chunks: 100, intervalMs: 5 })
    const pending = failure(read(fetch, stop.signal, bodyTimeout))
    setTimeout(() => stop.abort(), 20)
    const error = await pending
    expect(error).toBeInstanceOf(GitHubAbortedError)
    expect(error.status).toBe(200)
  })

  it('stops a body that ignores the abort', async () => {
    const stop = new AbortController()
    // A stream that never sends and never errors, whatever the signal does.
    const fetch: typeof globalThis.fetch = async () =>
      new Response(new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) }), {
        status: 200
      })
    const pending = failure(read(fetch, stop.signal))
    setTimeout(() => stop.abort(), 5)
    await expect(pending).resolves.toBeInstanceOf(GitHubAbortedError)
  })

  it('does not send a request whose signal already aborted', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const error = await failure(read(fetch, AbortSignal.abort()))
    expect(error).toBeInstanceOf(GitHubAbortedError)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('createGitHubRestClient', () => {
  it('gets a path from api.github.com with the token, version, user agent and Accept', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response('diff --git a/x b/x\n', { status: 200 })
    )
    const { client: instance } = client(fetch)

    await expect(
      instance.get(CREDENTIAL, 'repos/acme/web/pulls/7', { accept: DIFF, maxBytes: 1024 })
    ).resolves.toEqual({ body: 'diff --git a/x b/x\n', truncated: false })

    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://api.github.com/repos/acme/web/pulls/7')
    expect(init?.method).toBe('GET')
    expect(init?.headers).toMatchObject({
      Authorization: 'bearer ghp_secret',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dbrowser',
      Accept: DIFF
    })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('stops reading a body past the cap instead of buffering all of it', async () => {
    const body = chunkedBody(100)
    const { client: instance } = client(async () => new Response(body.stream, { status: 200 }))

    const answer = await instance.get(CREDENTIAL, 'repos/acme/web/pulls/7', {
      accept: DIFF,
      maxBytes: 2500
    })

    expect(answer.truncated).toBe(true)
    expect(answer.body.length).toBeLessThanOrEqual(2500)
    expect(body.pulls()).toBeLessThan(6)
  })

  it('keeps the status of a refusal so a caller can tell "too large" apart', async () => {
    const { client: instance } = client(
      async () => new Response(JSON.stringify({ message: 'too_large' }), { status: 406 })
    )
    const error = await failure(
      instance.get(CREDENTIAL, 'repos/acme/web/pulls/7', { accept: DIFF, maxBytes: 1024 })
    )
    expect(error.kind).toBe('failed')
    expect(error.status).toBe(406)
  })

  it('maps 401, 404, an unreachable host and a spent core quota like the GraphQL client', async () => {
    const get = (instance: GitHubRestClient): Promise<unknown> =>
      instance.get(CREDENTIAL, 'repos/acme/web/pulls/7', { accept: DIFF, maxBytes: 1024 })

    const unauthorized = await failure(
      get(client(async () => new Response('{}', { status: 401 })).client)
    )
    expect(unauthorized.kind).toBe('auth_invalid')
    expect(unauthorized.message).not.toContain('ghp_secret')
    expect(
      (await failure(get(client(async () => new Response('{}', { status: 404 })).client))).kind
    ).toBe('not_found')
    const offline = client(async () => {
      throw new TypeError('fetch failed')
    })
    expect((await failure(get(offline.client))).kind).toBe('network')

    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response('{"message":"API rate limit exceeded"}', {
          status: 403,
          headers: {
            'x-ratelimit-resource': 'core',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(RESET_SECONDS)
          }
        })
    )
    const { client: limited, rateLimit } = client(fetch)
    const error = await failure(get(limited))
    expect(error.kind).toBe('rate_limited')
    expect(error.retryAt).toBe(RESET_SECONDS * 1000)
    // The REST quota is `core`, apart from GraphQL's.
    expect(rateLimit.admit('abc', 'core', { interactive: true }).ok).toBe(false)
    expect(rateLimit.admit('abc', 'graphql', { interactive: true }).ok).toBe(true)
  })

  it('cuts an endless body at the cap and cancels the stream', async () => {
    let pulls = 0
    let cancelled = false
    const endless = (): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulls += 1
            controller.enqueue(new TextEncoder().encode('x'.repeat(1024)))
          },
          cancel() {
            cancelled = true
          }
        },
        { highWaterMark: 0 }
      )
    const read = (headers: Record<string, string>): Promise<{ body: string; truncated: boolean }> =>
      client(async () => new Response(endless(), { status: 200, headers })).client.get(
        CREDENTIAL,
        'repos/acme/web/pulls/7',
        { accept: DIFF, maxBytes: 4096 }
      )

    // No Content-Length, and one that claims far less than is sent, end the same way.
    for (const headers of [{}, { 'content-length': '10' }] as Array<Record<string, string>>) {
      pulls = 0
      cancelled = false
      const answer = await read(headers)
      expect(answer).toEqual({ body: 'x'.repeat(4096), truncated: true })
      expect(pulls).toBe(5)
      expect(cancelled).toBe(true)
    }
  })
})

describe('createGitHubRestClient post', () => {
  it('posts a JSON body to a path, with the token, version, user agent and JSON types', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response('{"id":1}', { status: 200 })
    )
    const { client: instance } = client(fetch)

    await expect(
      instance.post(CREDENTIAL, 'repos/acme/web/pulls/7/reviews', {
        body: { event: 'APPROVE', body: '' },
        maxBytes: 1024
      })
    ).resolves.toEqual({ body: '{"id":1}', truncated: false })

    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://api.github.com/repos/acme/web/pulls/7/reviews')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe('{"event":"APPROVE","body":""}')
    expect(init?.headers).toMatchObject({
      Authorization: 'bearer ghp_secret',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dbrowser',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    })
  })

  it('keeps the status of a refused write, 403 and 422 alike', async () => {
    for (const status of [403, 422]) {
      const { client: instance } = client(
        async () => new Response(JSON.stringify({ message: 'no' }), { status })
      )
      const error = await failure(
        instance.post(CREDENTIAL, 'repos/acme/web/pulls/7/reviews', { body: {}, maxBytes: 1024 })
      )
      expect(error.kind).toBe('failed')
      expect(error.status).toBe(status)
    }
  })
})

describe('createGitHubRestClient put', () => {
  it('puts a JSON body to a path, with the token, version, user agent and JSON types', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response('{"merged":true}', { status: 200 })
    )
    const { client: instance } = client(fetch)

    await expect(
      instance.put(CREDENTIAL, 'repos/acme/web/pulls/7/merge', {
        body: { merge_method: 'squash' },
        maxBytes: 1024
      })
    ).resolves.toEqual({ body: '{"merged":true}', truncated: false })

    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://api.github.com/repos/acme/web/pulls/7/merge')
    expect(init?.method).toBe('PUT')
    expect(init?.body).toBe('{"merge_method":"squash"}')
    expect(init?.headers).toMatchObject({
      Authorization: 'bearer ghp_secret',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dbrowser',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    })
  })

  it('keeps the status and GitHub’s reason of a refused write, 405 and 409 alike', async () => {
    for (const status of [405, 409]) {
      const { client: instance } = client(
        async () =>
          new Response(JSON.stringify({ message: 'Pull Request is not mergeable' }), { status })
      )
      const error = await failure(
        instance.put(CREDENTIAL, 'repos/acme/web/pulls/7/merge', { body: {}, maxBytes: 1024 })
      )
      expect(error.kind).toBe('failed')
      expect(error.status).toBe(status)
      expect(error.detail).toBe('Pull Request is not mergeable')
    }
  })
})

describe('createGitHubRestClient refusal details', () => {
  const refuse = async (status: number, body: string): Promise<GitHubApiError> => {
    const { client: instance } = client(async () => new Response(body, { status }))
    return failure(
      instance.post(CREDENTIAL, 'repos/acme/web/pulls/7/reviews', { body: {}, maxBytes: 1024 })
    )
  }

  it('keeps GitHub’s reason for a refused write beside the unchanged message', async () => {
    const error = await refuse(
      422,
      JSON.stringify({
        message: 'Unprocessable Entity',
        errors: ['User can only have one pending review per pull request'],
        documentation_url: 'https://docs.github.com/rest'
      })
    )
    expect(error.message).toBe('GitHub could not answer (HTTP 422).')
    expect(error.status).toBe(422)
    expect(error.detail).toBe('User can only have one pending review per pull request')
  })

  it('reads errors given as objects, and the message when there are none', async () => {
    const objects = await refuse(
      422,
      JSON.stringify({
        message: 'Validation Failed',
        errors: [
          {
            resource: 'PullRequestReviewComment',
            code: 'custom',
            message: 'Line could not be resolved'
          },
          { resource: 'PullRequestReview', code: 'invalid', field: 'commit_id' }
        ]
      })
    )
    expect(objects.detail).toBe('Line could not be resolved; commit_id invalid')
    const plain = await refuse(422, JSON.stringify({ message: 'Unprocessable Entity' }))
    expect(plain.detail).toBe('Unprocessable Entity')
  })

  it('strips control characters and caps a long reason', async () => {
    const error = await refuse(
      422,
      JSON.stringify({ message: 'x', errors: [`bad\u0000\u001b[31m\nline ${'y'.repeat(400)}`] })
    )
    expect([...error.detail!].some((char) => char.charCodeAt(0) < 0x20 || char === '\u007f')).toBe(
      false
    )
    expect(error.detail!.startsWith('bad[31m line yyy')).toBe(true)
    expect(error.detail!.length).toBeLessThanOrEqual(300)
  })

  it('leaves no reason for a body that is not GitHub’s JSON', async () => {
    expect((await refuse(422, '<html>busy</html>')).detail).toBeUndefined()
  })

  it('keeps the message of other refusals byte for byte', async () => {
    const { client: instance } = client(
      async () => new Response(JSON.stringify({ message: 'Server Error' }), { status: 500 })
    )
    const error = await failure(
      instance.get(CREDENTIAL, 'repos/acme/web/pulls/7', { accept: DIFF, maxBytes: 1024 })
    )
    expect(error.message).toBe('GitHub could not answer (HTTP 500).')
  })
})
