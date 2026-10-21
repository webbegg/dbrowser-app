/**
 * The one way main talks to GitHub's API over `fetch`, shared by the GraphQL
 * and REST clients: bearer token, API version 2022-11-28, `User-Agent:
 * dbrowser`, a 30 s timeout over the headers and the body, a body read up to a
 * byte cap and no further, the `x-ratelimit-*` headers fed to the rate
 * limiter, and every failure turned into a `GitHubApiError` with a kind the
 * page can act on. The token goes into the Authorization header only; no
 * message ever carries it.
 */
import { classifyGitHubAnswer } from './gitHubApi'
import type { GitHubCredential } from './gitHubCredentials'
import { retryAtFromHeaders, type GitHubRateLimit } from './gitHubRateLimit'

export type GitHubApiErrorKind =
  'auth_invalid' | 'rate_limited' | 'network' | 'not_found' | 'failed'

export class GitHubApiError extends Error {
  readonly kind: GitHubApiErrorKind
  /** Epoch ms a rate limit lifts, when known. */
  readonly retryAt: number | undefined
  /** The HTTP status GitHub answered with, when it answered. */
  readonly status: number | undefined

  constructor(kind: GitHubApiErrorKind, message: string, retryAt?: number, status?: number) {
    super(message)
    this.name = 'GitHubApiError'
    this.kind = kind
    this.retryAt = retryAt
    this.status = status
  }
}

export interface GitHubTransportOptions {
  readonly fetch: typeof globalThis.fetch
  readonly rateLimit: GitHubRateLimit
  readonly now?: () => number
  readonly timeoutMs?: number
}

export interface GitHubRequest {
  readonly credential: GitHubCredential
  readonly url: string
  readonly method: 'GET' | 'POST'
  readonly accept: string
  readonly body?: string
  /** GraphQL answers carry their errors in a 200 body, so they are read for them. */
  readonly graphql: boolean
  /** The most of the body that is read; past it the read stops and `truncated` is set. */
  readonly maxBytes: number
  /** The reader asked: may spend the quota's reserve and go through a pause. */
  readonly interactive: boolean
}

export interface GitHubAnswerBody {
  readonly status: number
  readonly body: string
  /** The body went past `maxBytes`; `body` holds only what came before. */
  readonly truncated: boolean
}

const API_VERSION = '2022-11-28'
const USER_AGENT = 'dbrowser'
const TIMEOUT_MS = 30_000

function headersOf(response: Response): Record<string, string> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value
  })
  return headers
}

/** Reads a body as UTF-8 up to `maxBytes`, cancelling the rest rather than downloading it. */
async function readCapped(
  response: Response,
  maxBytes: number
): Promise<{ text: string; truncated: boolean }> {
  if (response.body === null) return { text: '', truncated: false }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return { text: text + decoder.decode(), truncated: false }
    if (received + value.byteLength > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return { text: text + decoder.decode(), truncated: true }
    }
    received += value.byteLength
    text += decoder.decode(value, { stream: true })
  }
}

export async function sendGitHubRequest(
  options: GitHubTransportOptions,
  request: GitHubRequest
): Promise<GitHubAnswerBody> {
  const now = options.now ?? Date.now
  const scope = request.credential.fingerprint
  // REST spends the `core` quota and GraphQL its own, each with its own reserve.
  const resource = request.graphql ? 'graphql' : 'core'
  const admission = options.rateLimit.admit(scope, resource, { interactive: request.interactive })
  if (!admission.ok) {
    throw new GitHubApiError(
      'rate_limited',
      'GitHub requests are paused until the rate limit resets.',
      admission.retryAt
    )
  }

  let response: Response
  let read: { text: string; truncated: boolean }
  try {
    response = await options.fetch(request.url, {
      method: request.method,
      headers: {
        Authorization: `bearer ${request.credential.token}`,
        'X-GitHub-Api-Version': API_VERSION,
        'User-Agent': USER_AGENT,
        Accept: request.accept,
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(request.body === undefined ? {} : { body: request.body }),
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS)
    })
    read = await readCapped(response, request.maxBytes)
  } catch {
    throw new GitHubApiError('network', 'Could not reach GitHub. Check your connection.')
  }

  const headers = headersOf(response)
  options.rateLimit.observe(scope, headers)
  const answer = classifyGitHubAnswer({
    status: response.status,
    headers,
    body: read.text,
    graphql: request.graphql
  })
  switch (answer.kind) {
    case 'rate-limited': {
      const retryAt = options.rateLimit.recordRateLimit(scope, retryAtFromHeaders(headers, now()))
      throw new GitHubApiError(
        'rate_limited',
        'GitHub rate limit reached.',
        retryAt,
        response.status
      )
    }
    case 'unauthorized':
      throw new GitHubApiError(
        'auth_invalid',
        'GitHub refused the token (401).',
        undefined,
        response.status
      )
    case 'not-found':
      throw new GitHubApiError(
        'not_found',
        'GitHub could not find what was asked for.',
        undefined,
        response.status
      )
    case 'failed':
      throw new GitHubApiError(
        'failed',
        answer.messages && answer.messages.length > 0
          ? `GitHub could not answer: ${answer.messages.join('; ')}`
          : `GitHub could not answer (HTTP ${response.status}).`,
        undefined,
        response.status
      )
  }
  options.rateLimit.recordSuccess(scope)
  return { status: response.status, body: read.text, truncated: read.truncated }
}
