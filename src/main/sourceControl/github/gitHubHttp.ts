/**
 * The one way main talks to GitHub's API over `fetch`, shared by the GraphQL
 * and REST clients: bearer token, API version 2022-11-28, `User-Agent:
 * dbrowser`, a 30 s timeout over the headers and the body (or, for a large
 * body, over the headers alone, with the body watched for stalls and its own
 * deadline), an optional outside signal that stops the request and its body,
 * a body read up to a byte cap and no further, the `x-ratelimit-*` headers fed to the rate
 * limiter, and every failure turned into a `GitHubApiError` with a kind the
 * page can act on. The token goes into the Authorization header only; no
 * message ever carries it.
 */
import { classifyGitHubAnswer, graphQlErrorTypes } from './gitHubApi'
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
  /** The GraphQL error types GitHub named (`FORBIDDEN`, …); empty otherwise. */
  readonly types: ReadonlyArray<string>
  /**
   * Why GitHub refused a REST request, from its JSON body (`errors[]`, else
   * `message`), cleaned of control characters and capped; undefined when the
   * body named no reason. Only ever GitHub's own words, never the request.
   */
  readonly detail: string | undefined

  constructor(
    kind: GitHubApiErrorKind,
    message: string,
    retryAt?: number,
    status?: number,
    types: ReadonlyArray<string> = [],
    detail?: string
  ) {
    super(message)
    this.name = 'GitHubApiError'
    this.kind = kind
    this.retryAt = retryAt
    this.status = status
    this.types = types
    this.detail = detail
  }
}

const DETAIL_MAX_LENGTH = 300

/** One line of printable text, at most `DETAIL_MAX_LENGTH` characters. */
function cleanDetail(text: string): string | undefined {
  const line = text
    .replace(/[\r\n\t]+/gu, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (line.length === 0) return undefined
  return line.length > DETAIL_MAX_LENGTH ? `${line.slice(0, DETAIL_MAX_LENGTH - 1)}…` : line
}

/** The reason a REST refusal's JSON body gives: its `errors[]` (text or `message`, else `field code`), else its `message`. */
function restRefusalDetail(body: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const { message, errors } = parsed as Record<string, unknown>
  const reasons = Array.isArray(errors)
    ? errors.flatMap((error): string[] => {
        if (typeof error === 'string') return [error]
        if (typeof error !== 'object' || error === null) return []
        const entry = error as Record<string, unknown>
        if (typeof entry.message === 'string') return [entry.message]
        const named = [entry.field, entry.code].filter(
          (part): part is string => typeof part === 'string'
        )
        return named.length > 0 ? [named.join(' ')] : []
      })
    : []
  if (reasons.length > 0) return cleanDetail(reasons.join('; '))
  return typeof message === 'string' ? cleanDetail(message) : undefined
}

/**
 * GitHub answered, then the body stopped arriving or took longer than its
 * deadline. A `network` error, apart so a caller can try a smaller read.
 */
export class GitHubBodyTimeoutError extends GitHubApiError {
  constructor(status: number) {
    super(
      'network',
      'GitHub took too long to send the answer. Check your connection.',
      undefined,
      status
    )
    this.name = 'GitHubBodyTimeoutError'
  }
}

/**
 * The caller stopped the read with its `signal` (a deadline over several
 * requests, say) before GitHub finished answering. A `network` error.
 */
export class GitHubAbortedError extends GitHubApiError {
  constructor(status?: number) {
    super('network', 'The read stopped before GitHub finished answering.', undefined, status)
    this.name = 'GitHubAbortedError'
  }
}

/** How long a large body may take once the headers came, and how long it may pause. */
export interface GitHubBodyTimeout {
  /** The longest wait for the next chunk. */
  readonly idleMs: number
  /** The longest the whole body may take. */
  readonly totalMs: number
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
  readonly method: 'GET' | 'POST' | 'PUT'
  readonly accept: string
  readonly body?: string
  /** GraphQL answers carry their errors in a 200 body, so they are read for them. */
  readonly graphql: boolean
  /** The most of the body that is read; past it the read stops and `truncated` is set. */
  readonly maxBytes: number
  /** The reader asked: may spend the quota's reserve and go through a pause. */
  readonly interactive: boolean
  /**
   * When set, the transport timeout covers the headers only and the body
   * gets these limits instead; past one the read fails with a
   * `GitHubBodyTimeoutError`. Unset, one timeout covers the headers and the body.
   */
  readonly bodyTimeout?: GitHubBodyTimeout
  /** Stops the request and its body when it aborts; the read then fails with a `GitHubAbortedError`. */
  readonly signal?: AbortSignal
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

class BodyTimedOut extends Error {}
class ReadAborted extends Error {}

/**
 * Reads a body as UTF-8 up to `maxBytes`, cancelling the rest rather than
 * downloading it. With `limits`, a read that waits past the idle time or the
 * body's deadline is cancelled and throws `BodyTimedOut`.
 */
async function readCapped(
  response: Response,
  maxBytes: number,
  limits?: GitHubBodyTimeout,
  signal?: AbortSignal
): Promise<{ text: string; truncated: boolean }> {
  if (response.body === null) return { text: '', truncated: false }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const deadline = limits === undefined ? 0 : Date.now() + limits.totalMs
  const next = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    if (limits === undefined && signal === undefined) return reader.read()
    if (signal?.aborted) {
      await reader.cancel().catch(() => undefined)
      throw new ReadAborted()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const stops: Array<Promise<never>> = []
    if (limits !== undefined) {
      const wait = Math.max(0, Math.min(limits.idleMs, deadline - Date.now()))
      stops.push(
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new BodyTimedOut()), wait)
        })
      )
    }
    if (signal !== undefined) {
      // A body that ignores the abort still stops being waited for.
      stops.push(
        new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(new ReadAborted())
          signal.addEventListener('abort', onAbort, { once: true })
        })
      )
    }
    try {
      return await Promise.race([reader.read(), ...stops])
    } catch (cause) {
      if (cause instanceof BodyTimedOut || cause instanceof ReadAborted) {
        await reader.cancel().catch(() => undefined)
      }
      throw cause
    } finally {
      clearTimeout(timer)
      if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort)
    }
  }
  let received = 0
  let text = ''
  for (;;) {
    const { done, value } = await next()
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

  if (request.signal?.aborted) throw new GitHubAbortedError()
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS
  const headersOnly = request.bodyTimeout !== undefined
  const controller = headersOnly ? new AbortController() : null
  const headerTimer =
    controller === null ? undefined : setTimeout(() => controller.abort(), timeoutMs)
  const ownSignal = controller?.signal ?? AbortSignal.timeout(timeoutMs)
  const signal =
    request.signal === undefined ? ownSignal : AbortSignal.any([ownSignal, request.signal])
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
      signal
    })
  } catch {
    if (request.signal?.aborted) throw new GitHubAbortedError()
    throw new GitHubApiError('network', 'Could not reach GitHub. Check your connection.')
  } finally {
    clearTimeout(headerTimer)
  }
  try {
    read = await readCapped(response, request.maxBytes, request.bodyTimeout, request.signal)
  } catch (cause) {
    if (cause instanceof ReadAborted || request.signal?.aborted) {
      controller?.abort()
      throw new GitHubAbortedError(response.status)
    }
    if (cause instanceof BodyTimedOut) {
      controller?.abort()
      throw new GitHubBodyTimeoutError(response.status)
    }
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
        response.status,
        request.graphql ? graphQlErrorTypes(read.text) : [],
        request.graphql ? undefined : restRefusalDetail(read.text)
      )
  }
  options.rateLimit.recordSuccess(scope)
  return { status: response.status, body: read.text, truncated: read.truncated }
}
