import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  GITHUB_TOKEN_FILE_NAME,
  TokenEncryptionUnavailableError,
  createGitHubTokenStore,
  type SafeStorageLike
} from './gitHubTokenStore'

/** Reversible, and visibly not plain text, so a test can tell the two apart. */
function fakeSafeStorage(available = true, backend?: string): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`enc:${Buffer.from(plain).toString('base64')}`),
    decryptString: (encrypted) => {
      const text = encrypted.toString('utf8')
      if (!text.startsWith('enc:')) throw new Error('Error while decrypting the ciphertext')
      return Buffer.from(text.slice(4), 'base64').toString('utf8')
    },
    ...(backend === undefined ? {} : { getSelectedStorageBackend: () => backend })
  }
}

describe('createGitHubTokenStore', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dbrowser-token-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('reads nothing before a token is saved', async () => {
    const store = createGitHubTokenStore({ directory, safeStorage: fakeSafeStorage() })
    await expect(store.read()).resolves.toBeNull()
  })

  it('writes the token encrypted, never as plain text, readable only by the user', async () => {
    const store = createGitHubTokenStore({ directory, safeStorage: fakeSafeStorage() })
    await store.write('ghp_secret123')

    const file = join(directory, GITHUB_TOKEN_FILE_NAME)
    const bytes = await readFile(file)
    expect(bytes.toString('utf8')).not.toContain('ghp_secret123')
    expect(bytes.toString('utf8').startsWith('enc:')).toBe(true)
    if (process.platform !== 'win32') {
      expect((await stat(file)).mode & 0o777).toBe(0o600)
    }
    await expect(store.read()).resolves.toBe('ghp_secret123')
    // No temporary file is left behind.
    expect(await readdir(directory)).toEqual([GITHUB_TOKEN_FILE_NAME])
    // A fresh store (the next launch) decrypts it from disk.
    const reopened = createGitHubTokenStore({ directory, safeStorage: fakeSafeStorage() })
    await expect(reopened.read()).resolves.toBe('ghp_secret123')
  })

  it('refuses to store a token when the OS offers no encryption', async () => {
    const store = createGitHubTokenStore({ directory, safeStorage: fakeSafeStorage(false) })
    expect(store.encryptionAvailable()).toBe(false)
    await expect(store.write('ghp_secret123')).rejects.toBeInstanceOf(
      TokenEncryptionUnavailableError
    )
    expect(await readdir(directory)).toEqual([])
  })

  it("treats Linux's plain-text fallback backend as no encryption", async () => {
    const store = createGitHubTokenStore({
      directory,
      safeStorage: fakeSafeStorage(true, 'basic_text'),
      platform: 'linux'
    })
    expect(store.encryptionAvailable()).toBe(false)
    await expect(store.write('ghp_secret123')).rejects.toBeInstanceOf(
      TokenEncryptionUnavailableError
    )
    const keyring = createGitHubTokenStore({
      directory,
      safeStorage: fakeSafeStorage(true, 'gnome_libsecret'),
      platform: 'linux'
    })
    expect(keyring.encryptionAvailable()).toBe(true)
  })

  it('clears a saved token, and clearing nothing is fine', async () => {
    const store = createGitHubTokenStore({ directory, safeStorage: fakeSafeStorage() })
    await store.clear()
    await store.write('ghp_secret123')
    await store.clear()
    await expect(store.read()).resolves.toBeNull()
    expect(await readdir(directory)).toEqual([])
  })

  it('reads an undecryptable file as no token rather than failing every read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await writeFile(join(directory, GITHUB_TOKEN_FILE_NAME), 'garbage')
    const store = createGitHubTokenStore({ directory, safeStorage: fakeSafeStorage() })
    await expect(store.read()).resolves.toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
