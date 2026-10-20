import { describe, expect, it, vi } from 'vitest'

import type { DesktopBridge, GitHubAuthStatus } from '@shared/contracts'
import { createSourceControlStore } from './sourceControlStore'

type Bridge = Pick<DesktopBridge, 'getGitHubAuthStatus' | 'setGitHubToken' | 'clearGitHubToken'>

const SIGNED_IN: GitHubAuthStatus = { source: 'settings', login: 'bilal', canStoreToken: true }
const NONE: GitHubAuthStatus = { source: 'none', canStoreToken: true }

function bridge(overrides: Partial<Bridge> = {}): Bridge {
  return {
    getGitHubAuthStatus: vi.fn(async () => NONE),
    setGitHubToken: vi.fn(async () => SIGNED_IN),
    clearGitHubToken: vi.fn(async () => NONE),
    ...overrides
  }
}

describe('createSourceControlStore', () => {
  it('loads the GitHub status once, and refresh asks again', async () => {
    const fake = bridge()
    const store = createSourceControlStore(() => fake)
    await Promise.all([store.getState().load(), store.getState().load()])
    expect(store.getState().gitHub).toEqual(NONE)
    expect(fake.getGitHubAuthStatus).toHaveBeenCalledTimes(1)
    await store.getState().load()
    expect(fake.getGitHubAuthStatus).toHaveBeenCalledTimes(1)
    await store.getState().refresh()
    expect(fake.getGitHubAuthStatus).toHaveBeenCalledTimes(2)
  })

  it('saves a token and keeps only the status it answers with', async () => {
    const fake = bridge()
    const store = createSourceControlStore(() => fake)
    await store.getState().saveToken('ghp_secret123')
    expect(fake.setGitHubToken).toHaveBeenCalledWith('ghp_secret123')
    expect(store.getState()).toMatchObject({ gitHub: SIGNED_IN, saving: false, error: null })
    expect(JSON.stringify(store.getState())).not.toContain('ghp_secret123')
  })

  it('reports a refused save without the Electron prefix, and keeps the old status', async () => {
    const fake = bridge({
      setGitHubToken: vi.fn(async () => {
        throw new Error(
          "Error invoking remote method 'desktop:set-github-token': TokenEncryptionUnavailableError: This system offers no encryption for saved secrets."
        )
      })
    })
    const store = createSourceControlStore(() => fake)
    await store.getState().load()
    await expect(store.getState().saveToken('ghp_x')).rejects.toThrow()
    expect(store.getState()).toMatchObject({
      gitHub: NONE,
      saving: false,
      error: 'This system offers no encryption for saved secrets.'
    })
  })

  it('clears the saved token', async () => {
    const fake = bridge({ getGitHubAuthStatus: vi.fn(async () => SIGNED_IN) })
    const store = createSourceControlStore(() => fake)
    await store.getState().load()
    await store.getState().clearToken()
    expect(fake.clearGitHubToken).toHaveBeenCalled()
    expect(store.getState().gitHub).toEqual(NONE)
  })

  it('says GitHub is desktop-only without a bridge', async () => {
    const store = createSourceControlStore(() => undefined)
    await store.getState().load()
    expect(store.getState().error).toMatch(/desktop app/)
  })
})
