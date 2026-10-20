/**
 * The GitHub account as Settings shows it: where the credential comes from
 * and whose it is, plus saving and clearing the Settings token. The viewer
 * cache is shared with the pull request list, which resolves `author:me` and
 * the Authored group against the same login.
 */
import type { GitHubAuthStatus } from '@shared/contracts/sourceControl'
import type { GitHubCredential, GitHubCredentials } from './gitHubCredentials'
import { GitHubApiError, type GitHubGraphQlClient } from './gitHubGraphQlClient'
import { VIEWER_GRAPHQL_QUERY, decodeViewerLogin } from './gitHubPullRequestSearch'
import type { GitHubTokenStore } from './gitHubTokenStore'

const VIEWER_TTL_MS = 10 * 60_000
const MAX_TOKEN_LENGTH = 1024

/** Printable ASCII with no spaces: what every GitHub token kind looks like. */
export function isPlausibleGitHubToken(token: string): boolean {
  return token.length > 0 && token.length <= MAX_TOKEN_LENGTH && /^[\x21-\x7e]+$/u.test(token)
}

export interface GitHubViewerCache {
  /** The login a credential signs in as; asks GitHub at most once per token per 10 min. */
  login(credential: GitHubCredential, options?: { readonly interactive?: boolean }): Promise<string>
  /** Records a login another answer already carried. */
  remember(credential: GitHubCredential, login: string): void
}

export function createGitHubViewerCache(options: {
  readonly client: GitHubGraphQlClient
  readonly now?: () => number
}): GitHubViewerCache {
  const now = options.now ?? Date.now
  const logins = new Map<string, { login: string; expiresAt: number }>()
  const remember = (credential: GitHubCredential, login: string): void => {
    logins.set(credential.fingerprint, { login, expiresAt: now() + VIEWER_TTL_MS })
  }
  return {
    login: async (credential, loginOptions) => {
      const held = logins.get(credential.fingerprint)
      if (held !== undefined && held.expiresAt > now()) return held.login
      const body = await options.client.query(credential, VIEWER_GRAPHQL_QUERY, {}, loginOptions)
      const login = decodeViewerLogin(body)
      if (login === null) {
        throw new GitHubApiError('failed', 'GitHub did not say who the token belongs to.')
      }
      remember(credential, login)
      return login
    },
    remember
  }
}

export interface GitHubAuth {
  status(): Promise<GitHubAuthStatus>
  /** Saves a token (trimmed) and answers with the status it produces. */
  setToken(token: string): Promise<GitHubAuthStatus>
  clearToken(): Promise<GitHubAuthStatus>
}

function problemOf(cause: unknown): string {
  if (cause instanceof GitHubApiError) {
    switch (cause.kind) {
      case 'auth_invalid':
        return 'GitHub refused this token. It may have expired or been revoked.'
      case 'network':
        return 'Could not reach GitHub to check the token.'
      case 'rate_limited':
        return 'GitHub rate limit reached; the account could not be checked.'
      default:
        return cause.message
    }
  }
  return 'Could not check the GitHub token.'
}

export function createGitHubAuth(options: {
  readonly tokenStore: Pick<GitHubTokenStore, 'encryptionAvailable' | 'write' | 'clear'>
  readonly credentials: GitHubCredentials
  readonly viewer: GitHubViewerCache
}): GitHubAuth {
  const status = async (): Promise<GitHubAuthStatus> => {
    const canStoreToken = options.tokenStore.encryptionAvailable()
    const credential = await options.credentials.get()
    if (credential === null) return { source: 'none', canStoreToken }
    try {
      const login = await options.viewer.login(credential, { interactive: true })
      return { source: credential.source, login, canStoreToken }
    } catch (cause) {
      return { source: credential.source, canStoreToken, problem: problemOf(cause) }
    }
  }

  return {
    status,
    setToken: async (raw) => {
      const token = raw.trim()
      if (!isPlausibleGitHubToken(token)) {
        throw new Error('That does not look like a GitHub token.')
      }
      await options.tokenStore.write(token)
      options.credentials.invalidate()
      return status()
    },
    clearToken: async () => {
      await options.tokenStore.clear()
      options.credentials.invalidate()
      return status()
    }
  }
}
