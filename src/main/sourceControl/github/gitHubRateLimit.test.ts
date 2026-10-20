// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import {
  createGitHubRateLimit,
  fallbackCooldownMs,
  quotaFromHeaders,
  retryAtFromHeader
} from './gitHubRateLimit'

const RESET = Date.parse('2099-08-13T14:00:00Z')
const NOW = Date.parse('2099-08-13T13:00:00Z')
const headers = (
  remaining: number,
  resource = 'graphql',
  reset = RESET
): Record<string, string> => ({
  'x-ratelimit-resource': resource,
  'x-ratelimit-limit': '5000',
  'x-ratelimit-remaining': String(remaining),
  'x-ratelimit-reset': String(reset / 1000)
})

describe('quotaFromHeaders', () => {
  it('reads the quota GitHub reports on every answer', () => {
    expect(quotaFromHeaders(headers(4999))).toEqual({
      resource: 'graphql',
      limit: 5000,
      remaining: 4999,
      resetAtMs: RESET
    })
  })

  it('answers null when the answer names no quota', () => {
    expect(quotaFromHeaders({ 'x-ratelimit-remaining': '0' })).toBeNull()
    expect(quotaFromHeaders({ ...headers(1), 'x-ratelimit-limit': '0' })).toBeNull()
    expect(quotaFromHeaders({ ...headers(1), 'x-ratelimit-remaining': 'many' })).toBeNull()
  })
})

describe('retryAtFromHeader', () => {
  it('reads seconds and HTTP dates, and ignores a date in the past', () => {
    expect(retryAtFromHeader('30', NOW)).toBe(NOW + 30_000)
    expect(retryAtFromHeader(new Date(NOW + 60_000).toUTCString(), NOW)).toBe(NOW + 60_000)
    expect(retryAtFromHeader(new Date(NOW - 60_000).toUTCString(), NOW)).toBeUndefined()
    expect(retryAtFromHeader(undefined, NOW)).toBeUndefined()
  })
})

describe('fallbackCooldownMs', () => {
  it('backs off from 30 seconds, doubling up to 15 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(fallbackCooldownMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000
    ])
  })
})

describe('createGitHubRateLimit', () => {
  it('refuses a background request below the reserve, per quota and account', () => {
    let now = NOW
    const limit = createGitHubRateLimit({ now: () => now })
    limit.observe('a', headers(499))
    expect(limit.admit('a', 'graphql')).toEqual({ ok: false, retryAt: RESET })
    // Another quota and another account each have their own balance.
    expect(limit.admit('a', 'core')).toEqual({ ok: true })
    expect(limit.admit('b', 'graphql')).toEqual({ ok: true })
    // A user's own click may spend the reserve.
    expect(limit.admit('a', 'graphql', { interactive: true })).toEqual({ ok: true })
    now = RESET
    expect(limit.admit('a', 'graphql')).toEqual({ ok: true })
  })

  it('takes the latest balance in a window, and ignores an older window', () => {
    const limit = createGitHubRateLimit({ now: () => NOW })
    limit.observe('a', headers(400))
    expect(limit.admit('a', 'graphql').ok).toBe(false)
    limit.observe('a', headers(900))
    expect(limit.admit('a', 'graphql').ok).toBe(true)
    limit.observe('a', headers(400))
    expect(limit.admit('a', 'graphql').ok).toBe(false)
    limit.observe('a', headers(4000, 'graphql', RESET - 3_600_000))
    expect(limit.admit('a', 'graphql').ok).toBe(false)
    limit.observe('a', headers(4000, 'graphql', RESET + 3_600_000))
    expect(limit.admit('a', 'graphql').ok).toBe(true)
  })

  it('lets interactive requests spend the reserve but not an empty quota', () => {
    const limit = createGitHubRateLimit({ now: () => NOW })
    limit.observe('a', headers(1))
    expect(limit.admit('a', 'graphql', { interactive: true }).ok).toBe(true)
    limit.observe('a', headers(0))
    expect(limit.admit('a', 'graphql', { interactive: true })).toEqual({
      ok: false,
      retryAt: RESET
    })
  })

  it('pauses after a rate-limited answer until the host says, else with a growing cooldown', () => {
    let now = NOW
    const limit = createGitHubRateLimit({ now: () => now })
    expect(limit.recordRateLimit('a', NOW + 5_000)).toBe(NOW + 5_000)
    expect(limit.admit('a', 'graphql')).toEqual({ ok: false, retryAt: NOW + 5_000 })
    // An interactive read goes through a pause; GitHub has the last word.
    expect(limit.admit('a', 'graphql', { interactive: true }).ok).toBe(true)
    now = NOW + 5_000
    expect(limit.admit('a', 'graphql').ok).toBe(true)

    expect(limit.recordRateLimit('a')).toBe(now + 60_000)
    expect(limit.recordRateLimit('a')).toBe(now + 120_000)
    limit.recordSuccess('a')
    expect(limit.recordRateLimit('a')).toBe(now + 30_000)
  })
})
