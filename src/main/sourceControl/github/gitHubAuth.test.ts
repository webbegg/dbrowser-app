import { describe, expect, it, vi } from 'vitest'

import type { GitHubCredential } from './gitHubCredentials'
import { createGitHubAuth, createGitHubViewerCache, isPlausibleGitHubToken } from './gitHubAuth'
import { GitHubApiError, type GitHubGraphQlClient } from './gitHubGraphQlClient'
import { TokenEncryptionUnavailableError } from './gitHubTokenStore'

const SETTINGS: GitHubCredential = { token: 'ghp_saved', source: 'settings', fingerprint: 'f1' }

function viewerClient(answer: () => Promise<unknown>): GitHubGraphQlClient {
  return { query: vi.fn(answer) }
}

function fakeTokenStore(available = true): {
  encryptionAvailable: () => boolean
  read: () => Promise<string | null>
  write: (next: string) => Promise<void>
  clear: () => Promise<void>
} {
  let token: string | null = null
  return {
    encryptionAvailable: () => available,
    read: vi.fn(async () => token),
    write: vi.fn(async (next: string) => {
      if (!available) throw new TokenEncryptionUnavailableError()
      token = next
    }),
    clear: vi.fn(async () => {
      token = null
    })
  }
}

describe('isPlausibleGitHubToken', () => {
  it('takes printable tokens and refuses blanks, spaces and control characters', () => {
    expect(isPlausibleGitHubToken('ghp_abc123')).toBe(true)
    expect(isPlausibleGitHubToken('github_pat_11AAA_bbb')).toBe(true)
    expect(isPlausibleGitHubToken('')).toBe(false)
    expect(isPlausibleGitHubToken('ghp abc')).toBe(false)
    expect(isPlausibleGitHubToken('ghp\nabc')).toBe(false)
    expect(isPlausibleGitHubToken('x'.repeat(1025))).toBe(false)
  })
})

describe('createGitHubViewerCache', () => {
  it('asks GitHub who the token is once per token, and remembers what a search said', async () => {
    let now = 0
    const client = viewerClient(async () => ({ data: { viewer: { login: 'bilal' } } }))
    const viewer = createGitHubViewerCache({ client, now: () => now })
    await expect(viewer.login(SETTINGS)).resolves.toBe('bilal')
    await expect(viewer.login(SETTINGS)).resolves.toBe('bilal')
    expect(client.query).toHaveBeenCalledTimes(1)
    viewer.remember({ ...SETTINGS, fingerprint: 'f2' }, 'octocat')
    await expect(viewer.login({ ...SETTINGS, fingerprint: 'f2' })).resolves.toBe('octocat')
    now = 11 * 60_000
    await viewer.login(SETTINGS)
    expect(client.query).toHaveBeenCalledTimes(2)
  })
})

describe('createGitHubAuth', () => {
  it('reports no credential as none, with no login', async () => {
    const auth = createGitHubAuth({
      tokenStore: fakeTokenStore(),
      credentials: { get: async () => null, invalidate: vi.fn() },
      viewer: createGitHubViewerCache({ client: viewerClient(async () => ({})) })
    })
    await expect(auth.status()).resolves.toEqual({ source: 'none', canStoreToken: true })
  })

  it('reports the source and the login, never the token', async () => {
    const auth = createGitHubAuth({
      tokenStore: fakeTokenStore(),
      credentials: { get: async () => SETTINGS, invalidate: vi.fn() },
      viewer: createGitHubViewerCache({
        client: viewerClient(async () => ({ data: { viewer: { login: 'bilal' } } }))
      })
    })
    const status = await auth.status()
    expect(status).toEqual({ source: 'settings', login: 'bilal', canStoreToken: true })
    expect(JSON.stringify(status)).not.toContain('ghp_saved')
  })

  it('says why a credential could not be checked', async () => {
    for (const [error, problem] of [
      [new GitHubApiError('auth_invalid', 'GitHub refused the token.'), /refused/],
      [new GitHubApiError('network', 'Could not reach GitHub.'), /reach/]
    ] as const) {
      const auth = createGitHubAuth({
        tokenStore: fakeTokenStore(),
        credentials: { get: async () => ({ ...SETTINGS, source: 'env' }), invalidate: vi.fn() },
        viewer: createGitHubViewerCache({
          client: viewerClient(async () => {
            throw error
          })
        })
      })
      const status = await auth.status()
      expect(status.source).toBe('env')
      expect(status.login).toBeUndefined()
      expect(status.problem).toMatch(problem)
    }
  })

  it('saves a token, drops the cached credential, and answers with the new status', async () => {
    const tokenStore = fakeTokenStore()
    const invalidate = vi.fn()
    const auth = createGitHubAuth({
      tokenStore,
      credentials: {
        get: async () => {
          const token = await tokenStore.read()
          return token === null ? null : { ...SETTINGS, token }
        },
        invalidate
      },
      viewer: createGitHubViewerCache({
        client: viewerClient(async () => ({ data: { viewer: { login: 'bilal' } } }))
      })
    })
    await expect(auth.setToken('  ghp_new  ')).resolves.toEqual({
      source: 'settings',
      login: 'bilal',
      canStoreToken: true
    })
    expect(tokenStore.write).toHaveBeenCalledWith('ghp_new')
    expect(invalidate).toHaveBeenCalled()
    await expect(auth.clearToken()).resolves.toEqual({ source: 'none', canStoreToken: true })
    expect(tokenStore.clear).toHaveBeenCalled()
  })

  it('refuses an implausible token, and saving without OS encryption', async () => {
    const auth = createGitHubAuth({
      tokenStore: fakeTokenStore(false),
      credentials: { get: async () => null, invalidate: vi.fn() },
      viewer: createGitHubViewerCache({ client: viewerClient(async () => ({})) })
    })
    await expect(auth.setToken('has space')).rejects.toThrow(/token/i)
    await expect(auth.setToken('ghp_ok')).rejects.toBeInstanceOf(TokenEncryptionUnavailableError)
    await expect(auth.status()).resolves.toEqual({ source: 'none', canStoreToken: false })
  })
})
