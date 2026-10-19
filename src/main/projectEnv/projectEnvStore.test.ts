import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MAX_ENV_ENTRIES, MAX_ENV_TOTAL_LENGTH } from '@shared/contracts/projectEnv'
import type { SafeStorageLike } from '../sourceControl/github/gitHubTokenStore'
import {
  PROJECT_ENV_DIRECTORY_NAME,
  SecretEncryptionUnavailableError,
  createProjectEnvStore,
  type ProjectEnvStore
} from './projectEnvStore'

/** Reversible but not plain text, so a test can tell the file is not the value. */
function fakeSafeStorage(
  available = true
): SafeStorageLike & { decryptString: ReturnType<typeof vi.fn> } {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText) => Buffer.from(`enc:${Buffer.from(plainText).toString('base64')}`),
    decryptString: vi.fn((encrypted: Buffer) => {
      const text = encrypted.toString()
      if (!text.startsWith('enc:')) throw new Error('Cannot decrypt')
      return Buffer.from(text.slice(4), 'base64').toString()
    })
  }
}

let userData: string
let safeStorage: ReturnType<typeof fakeSafeStorage>

function store(options: { available?: boolean; platform?: NodeJS.Platform } = {}): ProjectEnvStore {
  safeStorage = fakeSafeStorage(options.available ?? true)
  return createProjectEnvStore({
    directory: userData,
    safeStorage,
    ...(options.platform ? { platform: options.platform } : {})
  })
}

async function storedFiles(): Promise<string[]> {
  return readdir(join(userData, PROJECT_ENV_DIRECTORY_NAME)).catch(() => [])
}

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'dbrowser-project-env-store-'))
})

afterEach(async () => {
  await rm(userData, { recursive: true, force: true })
})

describe('overrides', () => {
  it('persists per project as JSON, readable by a new store', async () => {
    await store().writeOverrides('project-1', [
      { key: 'API_URL', value: 'http://localhost:3000' },
      { key: 'PORT', value: '4000' }
    ])
    await store().writeOverrides('project-2', [{ key: 'OTHER', value: '1' }])

    expect(await store().readOverrides('project-1')).toEqual([
      { key: 'API_URL', value: 'http://localhost:3000' },
      { key: 'PORT', value: '4000' }
    ])
    expect(await store().readOverrides('unknown')).toEqual([])
    const files = await storedFiles()
    expect(files).toHaveLength(2)
    // File names never carry the raw project id.
    expect(files.every((name) => /^[0-9a-f]{32}\.overrides\.json$/.test(name))).toBe(true)
  })

  it('reads a corrupted or tampered file as empty, dropping invalid entries', async () => {
    const overrides = store()
    await overrides.writeOverrides('project-1', [{ key: 'A', value: '1' }])
    const [name] = await storedFiles()
    const path = join(userData, PROJECT_ENV_DIRECTORY_NAME, name!)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await writeFile(path, '{ not json')
    expect(await store().readOverrides('project-1')).toEqual([])
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        entries: [{ key: 'OK', value: '1' }, { key: '1BAD', value: '2' }, 'x']
      })
    )
    expect(await store().readOverrides('project-1')).toEqual([{ key: 'OK', value: '1' }])
    warn.mockRestore()
  })
})

describe('secrets', () => {
  it('stores values encrypted, never as plain text, and decrypts them for main', async () => {
    const secrets = store()
    await secrets.setSecret('project-1', 'API_TOKEN', 'dummy-secret-value')
    await secrets.setSecret('project-1', 'DB_PASSWORD', 'dummy-password')
    await secrets.setSecret('project-1', 'API_TOKEN', 'dummy-rotated')

    const files = await storedFiles()
    expect(files).toHaveLength(1)
    const path = join(userData, PROJECT_ENV_DIRECTORY_NAME, files[0]!)
    const onDisk = await readFile(path, 'utf8')
    expect(onDisk).not.toContain('dummy')
    expect(onDisk).not.toContain('API_TOKEN')
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600)

    expect(await store().readSecrets('project-1')).toEqual([
      { key: 'API_TOKEN', value: 'dummy-rotated' },
      { key: 'DB_PASSWORD', value: 'dummy-password' }
    ])
  })

  it('decrypts once and serves later reads from memory', async () => {
    const secrets = store()
    await secrets.setSecret('project-1', 'TOKEN', 'dummy')
    const fresh = store()
    await fresh.readSecrets('project-1')
    await fresh.readSecrets('project-1')
    expect(safeStorage.decryptString).toHaveBeenCalledTimes(1)
  })

  it('deletes one secret and reports unknown keys', async () => {
    const secrets = store()
    await secrets.setSecret('project-1', 'A', 'dummy-a')
    await secrets.setSecret('project-1', 'B', 'dummy-b')

    await expect(secrets.deleteSecret('project-1', 'A')).resolves.toBe(true)
    await expect(secrets.deleteSecret('project-1', 'A')).resolves.toBe(false)
    expect(await store().readSecrets('project-1')).toEqual([{ key: 'B', value: 'dummy-b' }])
  })

  it('refuses to store anything without encryption, and never falls back to plain text', async () => {
    const secrets = store({ available: false })

    expect(secrets.secretsAvailable()).toBe(false)
    await expect(secrets.setSecret('project-1', 'TOKEN', 'dummy')).rejects.toBeInstanceOf(
      SecretEncryptionUnavailableError
    )
    expect(await storedFiles()).toEqual([])
    expect(await secrets.readSecrets('project-1')).toEqual([])
  })

  it("treats Linux's plain-text backend as no encryption", async () => {
    safeStorage = { ...fakeSafeStorage(), getSelectedStorageBackend: () => 'basic_text' }
    const secrets = createProjectEnvStore({ directory: userData, safeStorage, platform: 'linux' })
    expect(secrets.secretsAvailable()).toBe(false)
    await expect(secrets.setSecret('project-1', 'TOKEN', 'dummy')).rejects.toBeInstanceOf(
      SecretEncryptionUnavailableError
    )
  })

  it('reads secrets another keychain wrote as none, without logging them', async () => {
    const secrets = store()
    await secrets.setSecret('project-1', 'TOKEN', 'dummy')
    const [name] = await storedFiles()
    await writeFile(join(userData, PROJECT_ENV_DIRECTORY_NAME, name!), 'garbage')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(await store().readSecrets('project-1')).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('dummy')
    warn.mockRestore()
  })

  it('bounds how many secrets and characters a project keeps, without echoing values', async () => {
    const secrets = store()
    for (let index = 0; index < MAX_ENV_ENTRIES; index += 1) {
      await secrets.setSecret('project-1', `K${index}`, 'v')
    }
    await expect(secrets.setSecret('project-1', 'ONE_MORE', 'dummy-extra')).rejects.toThrow(
      /at most 100/
    )
    // Replacing an existing key is still allowed at the limit.
    await expect(secrets.setSecret('project-1', 'K0', 'w')).resolves.toBeUndefined()

    const big = store()
    const value = 'x'.repeat(MAX_ENV_TOTAL_LENGTH / 4)
    await big.setSecret('project-2', 'A', value)
    await big.setSecret('project-2', 'B', value)
    await big.setSecret('project-2', 'C', value)
    const error = await big.setSecret('project-2', 'D', value).catch((cause: unknown) => cause)
    expect(String(error)).not.toContain('xxx')
  })
})

describe('removeProject', () => {
  it("deletes a project's overrides and secrets, and only those", async () => {
    const env = store()
    await env.writeOverrides('project-1', [{ key: 'A', value: '1' }])
    await env.setSecret('project-1', 'TOKEN', 'dummy')
    await env.writeOverrides('project-2', [{ key: 'B', value: '2' }])

    await env.removeProject('project-1')

    expect(await env.readOverrides('project-1')).toEqual([])
    expect(await env.readSecrets('project-1')).toEqual([])
    expect(await store().readSecrets('project-1')).toEqual([])
    expect(await env.readOverrides('project-2')).toEqual([{ key: 'B', value: '2' }])
    expect(await storedFiles()).toHaveLength(1)
  })
})
