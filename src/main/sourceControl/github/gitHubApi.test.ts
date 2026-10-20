// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import { classifyGitHubAnswer, gitHubApiUrls } from './gitHubApi'

describe('gitHubApiUrls', () => {
  it('serves github.com and GHE.com from an api subdomain, a server under /api', () => {
    expect(gitHubApiUrls('GitHub.com')).toEqual({
      rest: 'https://api.github.com',
      graphql: 'https://api.github.com/graphql'
    })
    expect(gitHubApiUrls('acme.ghe.com').graphql).toBe('https://api.acme.ghe.com/graphql')
    expect(gitHubApiUrls('git.acme.dev').graphql).toBe('https://git.acme.dev/api/graphql')
  })
})

describe('classifyGitHubAnswer', () => {
  const graphql = (
    status: number,
    body: unknown,
    headers: Record<string, string> = {}
  ): ReturnType<typeof classifyGitHubAnswer> =>
    classifyGitHubAnswer({ status, headers, body: JSON.stringify(body), graphql: true })

  it('reads a 2xx answer without errors as ok', () => {
    expect(graphql(200, { data: {} })).toEqual({ kind: 'ok' })
  })

  it('reads every spelling of a rate limit as one', () => {
    expect(graphql(429, {})).toEqual({ kind: 'rate-limited' })
    expect(graphql(200, { errors: [{ type: 'RATE_LIMITED', message: 'slow down' }] })).toEqual({
      kind: 'rate-limited'
    })
    expect(graphql(200, { errors: [{ message: 'API rate limit already exceeded' }] })).toEqual({
      kind: 'rate-limited'
    })
    expect(graphql(200, { errors: [{ message: 'x' }] }, { 'x-ratelimit-remaining': '0' })).toEqual({
      kind: 'rate-limited'
    })
    expect(graphql(403, { message: 'nope' }, { 'retry-after': '60' })).toEqual({
      kind: 'rate-limited'
    })
  })

  it('reads 401 as an unauthorized token, and 404 or NOT_FOUND as not found', () => {
    expect(graphql(401, { message: 'Bad credentials' })).toEqual({ kind: 'unauthorized' })
    expect(graphql(404, {})).toEqual({ kind: 'not-found' })
    expect(graphql(200, { errors: [{ type: 'NOT_FOUND', message: 'gone' }] })).toEqual({
      kind: 'not-found'
    })
  })

  it('reads GraphQL errors on a 200 as a failure carrying their messages', () => {
    expect(graphql(200, { errors: [{ type: 'INVALID', message: 'bad query' }] })).toEqual({
      kind: 'failed',
      messages: ['bad query']
    })
    expect(graphql(502, {})).toEqual({ kind: 'failed', messages: undefined })
  })
})
