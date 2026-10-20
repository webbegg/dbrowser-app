// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Where the GitHub token comes from, in the upstream order: a token saved in
 * Settings (the most deliberate choice), then `GH_TOKEN` / `GITHUB_TOKEN`,
 * then `gh auth token --hostname github.com`. Callers never see how the token
 * was found beyond its `source`.
 *
 * A `gh` token is reused for 5 minutes so a `gh auth switch` applies soon;
 * "no credential" is retried after 10 seconds so a fresh `gh auth login`
 * takes effect on the next read; a `gh` timeout is never cached. `gh` is
 * spawned directly (after the login-shell PATH is repaired) with a 4 s
 * timeout; a missing binary (`ENOENT`) is simply no credential.
 */
import { createHash } from 'node:crypto'

import { isCommandMissingError, type RunCommand } from '../../providers/runCommand'

export type GitHubCredentialSource = 'settings' | 'env' | 'gh'

export interface GitHubCredential {
  readonly token: string
  readonly source: GitHubCredentialSource
  /** A digest of the token: safe for cache keys and rate-limit scopes, never the token. */
  readonly fingerprint: string
}

export interface GitHubCredentials {
  /** The token to use now, or null when there is none. */
  get(): Promise<GitHubCredential | null>
  /** Drops the held `gh` token (after GitHub refused it, or a Settings change). */
  invalidate(): void
}

const GITHUB_HOST = 'github.com'
const TOKEN_TTL_MS = 5 * 60_000
const MISSING_TTL_MS = 10_000
const GH_TIMEOUT_MS = 4_000

/** Hosts gh treats as github.com-like for `GH_TOKEN`: github.com and GHE.com data residency. */
function isGitHubDotCom(host: string): boolean {
  return host === 'github.com' || host.endsWith('.ghe.com')
}

/**
 * The environment token for a host, in gh's precedence order. An enterprise
 * token only goes to the host `GH_HOST` names: a remote URL picks the host,
 * and a hostile one must not receive it.
 */
export function environmentToken(
  host: string,
  env: Readonly<Record<string, string | undefined>>
): string | null {
  const names = isGitHubDotCom(host)
    ? ['GH_TOKEN', 'GITHUB_TOKEN']
    : env.GH_HOST?.trim().toLowerCase() === host
      ? ['GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']
      : []
  for (const name of names) {
    const value = env[name]?.trim()
    if (value) return value
  }
  return null
}

export function fingerprintToken(token: string): string {
  return createHash('sha256').update(`${GITHUB_HOST}:${token}`).digest('hex').slice(0, 16)
}

export function createGitHubCredentials(options: {
  readonly tokenStore: { read(): Promise<string | null> }
  readonly env: () => NodeJS.ProcessEnv
  readonly runCommand: RunCommand
  /** Settles once PATH is repaired from the login shell; `gh` waits for it. */
  readonly ready?: Promise<unknown>
  readonly now?: () => number
}): GitHubCredentials {
  const now = options.now ?? Date.now
  let ghCache: { token: string | null; expiresAt: number } | null = null

  const credential = (token: string, source: GitHubCredentialSource): GitHubCredential => ({
    token,
    source,
    fingerprint: fingerprintToken(token)
  })

  /** The `gh` answer and how long it may be reused (0 = not at all). */
  const askGh = async (): Promise<{ token: string | null; ttlMs: number }> => {
    await options.ready
    try {
      const output = await options.runCommand('gh', ['auth', 'token', '--hostname', GITHUB_HOST], {
        timeoutMs: GH_TIMEOUT_MS,
        // Never let gh print the token into a debug log, or wait on a prompt.
        env: { ...options.env(), GH_DEBUG: '', GH_PROMPT_DISABLED: '1' }
      })
      const token = output.code === 0 ? output.stdout.trim() : ''
      return token.length > 0
        ? { token, ttlMs: TOKEN_TTL_MS }
        : { token: null, ttlMs: MISSING_TTL_MS }
    } catch (cause) {
      // Not installed is an answer; a timeout or a locked keyring is asked again next time.
      return isCommandMissingError(cause)
        ? { token: null, ttlMs: MISSING_TTL_MS }
        : { token: null, ttlMs: 0 }
    }
  }

  return {
    get: async () => {
      const saved = await options.tokenStore.read()
      if (saved) return credential(saved, 'settings')
      const fromEnv = environmentToken(GITHUB_HOST, options.env())
      if (fromEnv) return credential(fromEnv, 'env')
      if (ghCache === null || ghCache.expiresAt <= now()) {
        const answer = await askGh()
        ghCache = answer.ttlMs > 0 ? { token: answer.token, expiresAt: now() + answer.ttlMs } : null
        return answer.token === null ? null : credential(answer.token, 'gh')
      }
      return ghCache.token === null ? null : credential(ghCache.token, 'gh')
    },
    invalidate: () => {
      ghCache = null
    }
  }
}
