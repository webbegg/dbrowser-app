/**
 * Sends one GraphQL document to GitHub with `fetch`: bearer token, API version
 * 2022-11-28, `User-Agent: dbrowser`, a 30 s timeout. Every answer's
 * `x-ratelimit-*` headers feed the rate limiter, and every failure becomes a
 * `GitHubApiError` with a kind the page can act on. The token goes into the
 * Authorization header only; no message ever carries it.
 */
import { classifyGitHubAnswer, gitHubApiUrls } from './gitHubApi'
import type { GitHubCredential } from './gitHubCredentials'
import { retryAtFromHeaders, type GitHubRateLimit } from './gitHubRateLimit'

export type GitHubApiErrorKind =
  'auth_invalid' | 'rate_limited' | 'network' | 'not_found' | 'failed'

export class GitHubApiError extends Error {
  readonly kind: GitHubApiErrorKind
  /** Epoch ms a rate limit lifts, when known. */
  readonly retryAt: number | undefined

  constructor(kind: GitHubApiErrorKind, message: string, retryAt?: number) {
    super(message)
    this.name = 'GitHubApiError'
    this.kind = kind
    this.retryAt = retryAt
  }
}

export interface GitHubGraphQlClient {
  /**
   * Resolves with the parsed body of a successful answer. `interactive` reads
   * (the reader asked) may spend the quota's reserve and go through a pause.
   */
  query(
    credential: GitHubCredential,
    document: string,
    variables?: Record<string, unknown>,
    options?: { readonly interactive?: boolean }
  ): Promise<unknown>
}

const API_VERSION = '2022-11-28'
const USER_AGENT = 'dbrowser'
const TIMEOUT_MS = 30_000
/** Large enough for a hundred rows with their labels; a bigger body is not a list answer. */
const MAX_BODY_CHARS = 8 * 1024 * 1024

function headersOf(response: Response): Record<string, string> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value
  })
  return headers
}

export function createGitHubGraphQlClient(options: {
  readonly fetch: typeof globalThis.fetch
  readonly rateLimit: GitHubRateLimit
  readonly now?: () => number
  readonly timeoutMs?: number
}): GitHubGraphQlClient {
  const now = options.now ?? Date.now
  const url = gitHubApiUrls('github.com').graphql

  return {
    query: async (credential, document, variables = {}, queryOptions) => {
      const scope = credential.fingerprint
      const interactive = queryOptions?.interactive === true
      const admission = options.rateLimit.admit(scope, 'graphql', { interactive })
      if (!admission.ok) {
        throw new GitHubApiError(
          'rate_limited',
          'GitHub requests are paused until the rate limit resets.',
          admission.retryAt
        )
      }

      let response: Response
      let body: string
      try {
        response = await options.fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `bearer ${credential.token}`,
            'X-GitHub-Api-Version': API_VERSION,
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ query: document, variables }),
          signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS)
        })
        body = await response.text()
      } catch {
        throw new GitHubApiError('network', 'Could not reach GitHub. Check your connection.')
      }

      const headers = headersOf(response)
      options.rateLimit.observe(scope, headers)
      const answer = classifyGitHubAnswer({ status: response.status, headers, body, graphql: true })
      switch (answer.kind) {
        case 'rate-limited': {
          const retryAt = options.rateLimit.recordRateLimit(
            scope,
            retryAtFromHeaders(headers, now())
          )
          throw new GitHubApiError('rate_limited', 'GitHub rate limit reached.', retryAt)
        }
        case 'unauthorized':
          throw new GitHubApiError('auth_invalid', 'GitHub refused the token (401).')
        case 'not-found':
          throw new GitHubApiError('not_found', 'GitHub could not find what was asked for.')
        case 'failed':
          throw new GitHubApiError(
            'failed',
            answer.messages && answer.messages.length > 0
              ? `GitHub could not answer: ${answer.messages.join('; ')}`
              : `GitHub could not answer (HTTP ${response.status}).`
          )
      }
      options.rateLimit.recordSuccess(scope)
      if (body.length > MAX_BODY_CHARS) {
        throw new GitHubApiError('failed', 'GitHub answered with more than a list holds.')
      }
      try {
        return JSON.parse(body) as unknown
      } catch {
        throw new GitHubApiError('failed', 'GitHub answered with something that is not JSON.')
      }
    }
  }
}
