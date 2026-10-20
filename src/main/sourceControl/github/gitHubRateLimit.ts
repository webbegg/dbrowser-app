// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * GitHub rate limits, in plain TypeScript: the quota every answer reports in
 * its `x-ratelimit-*` headers, a reserve that background reads leave for the
 * reader's next click, and a pause after a rate-limited answer (the host's
 * `retry-after` / reset when given, else 30 s doubling up to 15 min).
 *
 * Ported from the upstream GitHub quota service and the shared source-control
 * rate-limit service. Keyed by a credential scope (a token fingerprint) so a
 * new token starts with a clean slate.
 */

/** The share of each quota a background read leaves for a user's next click. */
const RESERVE_RATIO = 0.1
const FALLBACK_COOLDOWN_MS = 30_000
const MAX_FALLBACK_COOLDOWN_MS = 15 * 60_000

export type GitHubHeaders = Readonly<Record<string, string | undefined>>

export interface GitHubQuotaSnapshot {
  readonly resource: string
  readonly limit: number
  readonly remaining: number
  readonly resetAtMs: number
}

/**
 * What GitHub says is left of one quota. Null when the answer named no quota,
 * which an Enterprise host with limits off does.
 */
export function quotaFromHeaders(headers: GitHubHeaders): GitHubQuotaSnapshot | null {
  const resource = headers['x-ratelimit-resource']?.trim()
  const limit = Number(headers['x-ratelimit-limit'])
  const remaining = Number(headers['x-ratelimit-remaining'])
  const reset = Number(headers['x-ratelimit-reset'])
  if (
    !resource ||
    !Number.isFinite(limit) ||
    limit <= 0 ||
    !Number.isFinite(remaining) ||
    remaining < 0 ||
    !Number.isFinite(reset)
  ) {
    return null
  }
  return { resource, limit, remaining, resetAtMs: reset * 1_000 }
}

/** A `retry-after` value (seconds or an HTTP date) as an epoch time, when it is in the future. */
export function retryAtFromHeader(value: string | undefined, now: number): number | undefined {
  if (value === undefined) return undefined
  const normalized = value.trim()
  if (/^\d+$/u.test(normalized)) {
    const retryAt = now + Number(normalized) * 1_000
    return Number.isSafeInteger(retryAt) ? retryAt : undefined
  }
  const retryAt = Date.parse(normalized)
  return Number.isFinite(retryAt) && retryAt > now ? retryAt : undefined
}

/** The pause GitHub asked for, from `retry-after` or the primary limit's reset. */
export function retryAtFromHeaders(headers: GitHubHeaders, now: number): number | undefined {
  const fromRetryAfter = retryAtFromHeader(headers['retry-after'], now)
  if (fromRetryAfter !== undefined) return fromRetryAfter
  const reset = Number(headers['x-ratelimit-reset']) * 1_000
  return Number.isFinite(reset) && reset > now ? reset : undefined
}

/** 30 s for the first rate-limited answer, doubling with each one after, up to 15 min. */
export function fallbackCooldownMs(attempt: number): number {
  return Math.min(FALLBACK_COOLDOWN_MS * 2 ** Math.max(0, attempt - 1), MAX_FALLBACK_COOLDOWN_MS)
}

export type GitHubAdmission =
  { readonly ok: true } | { readonly ok: false; readonly retryAt: number }

export interface GitHubRateLimit {
  /**
   * Whether a request may go out now. Background reads are refused below the
   * reserve and during a pause; interactive ones may spend the reserve and go
   * through a pause, but not a quota GitHub already reported empty.
   */
  admit(
    scope: string,
    resource: string,
    options?: { readonly interactive?: boolean }
  ): GitHubAdmission
  /** Records the balance an answer reported. */
  observe(scope: string, headers: GitHubHeaders): void
  /** Pauses after a rate-limited answer; resolves with the time the pause ends. */
  recordRateLimit(scope: string, retryAt?: number): number
  /** Resets the cooldown after an answer that was not rate limited. */
  recordSuccess(scope: string): void
}

export function createGitHubRateLimit(
  options: { readonly now?: () => number } = {}
): GitHubRateLimit {
  const now = options.now ?? Date.now
  const quotas = new Map<string, GitHubQuotaSnapshot>()
  const pauses = new Map<string, { attempt: number; retryAt: number }>()
  const quotaKey = (scope: string, resource: string): string => `${scope}\0${resource}`

  return {
    admit(scope, resource, admitOptions) {
      const current = now()
      const interactive = admitOptions?.interactive === true
      const pause = pauses.get(scope)
      if (pause !== undefined && pause.retryAt > current && !interactive) {
        return { ok: false, retryAt: pause.retryAt }
      }
      const snapshot = quotas.get(quotaKey(scope, resource))
      if (snapshot === undefined || snapshot.resetAtMs <= current) return { ok: true }
      const floor = interactive ? 1 : snapshot.limit * RESERVE_RATIO
      return snapshot.remaining >= floor ? { ok: true } : { ok: false, retryAt: snapshot.resetAtMs }
    },
    observe(scope, headers) {
      const quota = quotaFromHeaders(headers)
      if (quota === null) return
      const key = quotaKey(scope, quota.resource)
      const previous = quotas.get(key)
      // The latest answer wins within a window (GitHub serves from several
      // regions); an answer from an older window says nothing of this one.
      if (previous !== undefined && quota.resetAtMs < previous.resetAtMs) return
      quotas.set(key, quota)
    },
    recordRateLimit(scope, retryAt) {
      const current = now()
      const attempt = (pauses.get(scope)?.attempt ?? 0) + 1
      const until =
        retryAt !== undefined && retryAt > current ? retryAt : current + fallbackCooldownMs(attempt)
      pauses.set(scope, { attempt, retryAt: until })
      return until
    },
    recordSuccess(scope) {
      pauses.delete(scope)
    }
  }
}
