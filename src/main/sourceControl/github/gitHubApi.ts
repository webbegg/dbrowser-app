// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Where a GitHub host's API lives, and what one answer means. Ported from the
 * upstream GitHub API service (`gitHubApiUrls`, `classify`) as pure functions.
 */
import type { GitHubHeaders } from './gitHubRateLimit'

function normalizeHost(host: string): string {
  return host.trim().toLowerCase()
}

/**
 * github.com and GHE.com data residency serve the API from an `api.`
 * subdomain; GitHub Enterprise Server serves it under `/api` on the instance.
 */
export function gitHubApiUrls(host: string): { readonly rest: string; readonly graphql: string } {
  const normalized = normalizeHost(host)
  if (normalized === 'github.com') {
    return { rest: 'https://api.github.com', graphql: 'https://api.github.com/graphql' }
  }
  if (normalized.endsWith('.ghe.com')) {
    return { rest: `https://api.${normalized}`, graphql: `https://api.${normalized}/graphql` }
  }
  return { rest: `https://${normalized}/api/v3`, graphql: `https://${normalized}/api/graphql` }
}

export type GitHubAnswer =
  | { readonly kind: 'ok' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly messages: ReadonlyArray<string> | undefined }

interface GraphQlError {
  readonly type?: string
  readonly message?: string
}

function graphQlErrors(body: string): ReadonlyArray<GraphQlError> | undefined {
  try {
    const parsed: unknown = JSON.parse(body)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const errors = (parsed as { errors?: unknown }).errors
    if (!Array.isArray(errors) || errors.length === 0) return undefined
    return errors.map((error) => {
      const record = (typeof error === 'object' && error !== null ? error : {}) as Record<
        string,
        unknown
      >
      return {
        ...(typeof record.type === 'string' ? { type: record.type } : {}),
        ...(typeof record.message === 'string' ? { message: record.message } : {})
      }
    })
  } catch {
    return undefined
  }
}

/** The types of a GraphQL answer's errors (`FORBIDDEN`, `NOT_FOUND`, …); empty when it has none. */
export function graphQlErrorTypes(body: string): ReadonlyArray<string> {
  return (
    graphQlErrors(body)?.flatMap((error) => (error.type === undefined ? [] : [error.type])) ?? []
  )
}

/**
 * GitHub reports a failed GraphQL document with HTTP 200 and an `errors`
 * list, so a GraphQL body is read for its error types as well as its status.
 * An exhausted quota can answer 200 with an untyped "rate limit exceeded"
 * error, or 403 with `x-ratelimit-remaining: 0`; both are rate limits.
 */
export function classifyGitHubAnswer(input: {
  readonly status: number
  readonly headers: GitHubHeaders
  readonly body: string
  readonly graphql: boolean
}): GitHubAnswer {
  const { status, headers, body } = input
  const errors = input.graphql ? graphQlErrors(body) : undefined
  const types = errors?.flatMap((error) => (error.type === undefined ? [] : [error.type])) ?? []
  const messages = errors?.flatMap((error) => (error.message === undefined ? [] : [error.message]))
  if (
    status === 429 ||
    types.includes('RATE_LIMITED') ||
    (input.graphql && errors !== undefined && headers['x-ratelimit-remaining'] === '0') ||
    (input.graphql &&
      messages !== undefined &&
      messages.some((message) => /rate limit (already )?exceeded/i.test(message))) ||
    (status === 403 &&
      (headers['x-ratelimit-remaining'] === '0' ||
        headers['retry-after'] !== undefined ||
        /rate limit/i.test(body)))
  ) {
    return { kind: 'rate-limited' }
  }
  if (status === 401) return { kind: 'unauthorized' }
  if (
    status === 404 ||
    (errors !== undefined && errors.every((error) => error.type === 'NOT_FOUND'))
  ) {
    return { kind: 'not-found' }
  }
  if (errors !== undefined) return { kind: 'failed', messages }
  if (status >= 200 && status < 300) return { kind: 'ok' }
  return { kind: 'failed', messages: undefined }
}
