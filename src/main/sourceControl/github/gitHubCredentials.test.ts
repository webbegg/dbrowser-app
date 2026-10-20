import { describe, expect, it, vi } from 'vitest'

import { CommandTimeoutError, type RunCommand } from '../../providers/runCommand'
import { createGitHubCredentials, environmentToken } from './gitHubCredentials'

function enoent(): Error {
  return Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })
}

function store(token: string | null): { read: () => Promise<string | null> } {
  return { read: vi.fn(async () => token) }
}

describe('environmentToken', () => {
  it('takes GH_TOKEN before GITHUB_TOKEN for github.com, ignoring blanks', () => {
    expect(environmentToken('github.com', { GH_TOKEN: 'a', GITHUB_TOKEN: 'b' })).toBe('a')
    expect(environmentToken('github.com', { GH_TOKEN: '  ', GITHUB_TOKEN: ' b ' })).toBe('b')
    expect(environmentToken('acme.ghe.com', { GITHUB_TOKEN: 'b' })).toBe('b')
    expect(environmentToken('github.com', {})).toBeNull()
  })

  it('hands an enterprise token only to the host GH_HOST names', () => {
    const env = { GH_ENTERPRISE_TOKEN: 'e', GH_HOST: 'git.acme.dev', GH_TOKEN: 'a' }
    expect(environmentToken('git.acme.dev', env)).toBe('e')
    expect(environmentToken('evil.example', env)).toBeNull()
  })
})

describe('createGitHubCredentials', () => {
  it('takes a token saved in Settings before the environment and gh', async () => {
    const runCommand = vi.fn<RunCommand>()
    const credentials = createGitHubCredentials({
      tokenStore: store('saved'),
      env: () => ({ GH_TOKEN: 'from-env' }),
      runCommand
    })
    await expect(credentials.get()).resolves.toMatchObject({ token: 'saved', source: 'settings' })
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('falls back to GH_TOKEN, then GITHUB_TOKEN', async () => {
    const runCommand = vi.fn<RunCommand>()
    const fromGhToken = createGitHubCredentials({
      tokenStore: store(null),
      env: () => ({ GH_TOKEN: 'gh-token', GITHUB_TOKEN: 'github-token' }),
      runCommand
    })
    await expect(fromGhToken.get()).resolves.toMatchObject({ token: 'gh-token', source: 'env' })
    const fromGitHubToken = createGitHubCredentials({
      tokenStore: store(null),
      env: () => ({ GITHUB_TOKEN: 'github-token' }),
      runCommand
    })
    await expect(fromGitHubToken.get()).resolves.toMatchObject({
      token: 'github-token',
      source: 'env'
    })
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('asks gh last, after the login-shell PATH, without letting it prompt or log', async () => {
    let ready = false
    const runCommand = vi.fn<RunCommand>(async () => {
      expect(ready).toBe(true)
      return { code: 0, stdout: 'gho_fromgh\n', stderr: '' }
    })
    const credentials = createGitHubCredentials({
      tokenStore: store(null),
      env: () => ({ PATH: '/opt/bin' }),
      runCommand,
      ready: Promise.resolve().then(() => {
        ready = true
      })
    })
    await expect(credentials.get()).resolves.toMatchObject({ token: 'gho_fromgh', source: 'gh' })
    expect(runCommand).toHaveBeenCalledWith('gh', ['auth', 'token', '--hostname', 'github.com'], {
      timeoutMs: 4_000,
      env: { PATH: '/opt/bin', GH_DEBUG: '', GH_PROMPT_DISABLED: '1' }
    })
  })

  it('reads a missing gh, a signed-out gh and a timeout as no credential', async () => {
    for (const run of [
      async () => {
        throw enoent()
      },
      async () => ({ code: 1, stdout: '', stderr: 'no oauth token' }),
      async () => ({ code: 0, stdout: '  \n', stderr: '' }),
      async () => {
        throw new CommandTimeoutError('gh', 4_000)
      }
    ] as RunCommand[]) {
      const credentials = createGitHubCredentials({
        tokenStore: store(null),
        env: () => ({}),
        runCommand: vi.fn(run)
      })
      await expect(credentials.get()).resolves.toBeNull()
    }
  })

  it('reuses a gh token for a while, and asks again after invalidate', async () => {
    let now = 0
    const runCommand = vi.fn<RunCommand>(async () => ({ code: 0, stdout: 'gho_a', stderr: '' }))
    const credentials = createGitHubCredentials({
      tokenStore: store(null),
      env: () => ({}),
      runCommand,
      now: () => now
    })
    await credentials.get()
    now = 60_000
    await credentials.get()
    expect(runCommand).toHaveBeenCalledTimes(1)
    now = 6 * 60_000
    await credentials.get()
    expect(runCommand).toHaveBeenCalledTimes(2)
    credentials.invalidate()
    await credentials.get()
    expect(runCommand).toHaveBeenCalledTimes(3)
  })

  it('asks a signed-out gh again soon, and never caches a timeout', async () => {
    let now = 0
    const signedOut = vi.fn<RunCommand>(async () => ({ code: 1, stdout: '', stderr: '' }))
    const credentials = createGitHubCredentials({
      tokenStore: store(null),
      env: () => ({}),
      runCommand: signedOut,
      now: () => now
    })
    await credentials.get()
    await credentials.get()
    expect(signedOut).toHaveBeenCalledTimes(1)
    now = 11_000
    await credentials.get()
    expect(signedOut).toHaveBeenCalledTimes(2)

    const timingOut = vi.fn<RunCommand>(async () => {
      throw new CommandTimeoutError('gh', 4_000)
    })
    const flaky = createGitHubCredentials({
      tokenStore: store(null),
      env: () => ({}),
      runCommand: timingOut,
      now: () => 0
    })
    await flaky.get()
    await flaky.get()
    expect(timingOut).toHaveBeenCalledTimes(2)
  })

  it('fingerprints a credential without carrying the token in it', async () => {
    const credentials = createGitHubCredentials({
      tokenStore: store('ghp_secret'),
      env: () => ({}),
      runCommand: vi.fn<RunCommand>()
    })
    const credential = await credentials.get()
    expect(credential?.fingerprint).toMatch(/^[0-9a-f]{16}$/)
    expect(credential?.fingerprint).not.toContain('ghp_secret')
  })
})
