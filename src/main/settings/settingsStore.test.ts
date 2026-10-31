import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_CLIENT_SETTINGS } from '@shared/contracts/settings'
import { createSettingsStore, type SettingsFileSystem } from './settingsStore'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dbrowser-settings-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('createSettingsStore', () => {
  it('returns the defaults when the file is missing', async () => {
    const store = createSettingsStore({ directory })

    await expect(store.load()).resolves.toEqual(DEFAULT_CLIENT_SETTINGS)
    expect(store.get()).toEqual(DEFAULT_CLIENT_SETTINGS)
  })

  it('returns the defaults when the file is corrupt', async () => {
    await writeFile(join(directory, 'settings.json'), '{ not json', 'utf8')

    await expect(createSettingsStore({ directory }).load()).resolves.toEqual(
      DEFAULT_CLIENT_SETTINGS
    )
  })

  it('falls back per field when stored values are invalid', async () => {
    await writeFile(
      join(directory, 'settings.json'),
      JSON.stringify({ onboardingCompletedAt: 42, appearanceMode: 'light' }),
      'utf8'
    )

    await expect(createSettingsStore({ directory }).load()).resolves.toEqual({
      onboardingCompletedAt: null,
      appearanceMode: 'light',
      activeWorkspaceId: null
    })
  })

  it('persists updates so a new store reads them back', async () => {
    const store = createSettingsStore({ directory })
    await store.load()

    await store.update({ onboardingCompletedAt: '2026-10-14T10:00:00.000Z' })
    await store.update({ appearanceMode: 'system' })

    await expect(createSettingsStore({ directory }).load()).resolves.toEqual({
      onboardingCompletedAt: '2026-10-14T10:00:00.000Z',
      appearanceMode: 'system',
      activeWorkspaceId: null
    })
  })

  it('loads before applying an update made first', async () => {
    await writeFile(
      join(directory, 'settings.json'),
      JSON.stringify({ onboardingCompletedAt: '2026-01-01T00:00:00.000Z' }),
      'utf8'
    )
    const store = createSettingsStore({ directory })

    await expect(store.update({ appearanceMode: 'light' })).resolves.toEqual({
      onboardingCompletedAt: '2026-01-01T00:00:00.000Z',
      appearanceMode: 'light',
      activeWorkspaceId: null
    })
  })

  it('writes through a temporary file and a rename', async () => {
    const calls: string[] = []
    const spyFs: SettingsFileSystem = {
      readFile: fs.readFile,
      mkdir: fs.mkdir,
      rm: fs.rm,
      writeFile: async (path, data, encoding) => {
        calls.push(`write:${path}`)
        await fs.writeFile(path, data, encoding)
      },
      rename: async (from, to) => {
        calls.push(`rename:${from}->${to}`)
        await fs.rename(from, to)
      }
    }
    const store = createSettingsStore({ directory, fs: spyFs })

    await store.update({ appearanceMode: 'light' })

    const target = join(directory, 'settings.json')
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatch(/^write:.*settings\.json\..*\.tmp$/)
    expect(calls[1]).toMatch(new RegExp(`->${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    expect(await readdir(directory)).toEqual(['settings.json'])
  })

  it('preserves unknown keys written by other versions', async () => {
    await writeFile(
      join(directory, 'settings.json'),
      JSON.stringify({ futureSetting: { a: 1 }, appearanceMode: 'dark' }),
      'utf8'
    )
    const store = createSettingsStore({ directory })

    await store.update({ onboardingCompletedAt: '2026-10-14T10:00:00.000Z' })

    const raw = JSON.parse(await readFile(join(directory, 'settings.json'), 'utf8'))
    expect(raw).toEqual({
      futureSetting: { a: 1 },
      appearanceMode: 'dark',
      onboardingCompletedAt: '2026-10-14T10:00:00.000Z',
      activeWorkspaceId: null
    })
  })

  it('applies concurrent updates in order', async () => {
    const store = createSettingsStore({ directory })

    await Promise.all([
      store.update({ onboardingCompletedAt: '2026-10-14T10:00:00.000Z' }),
      store.update({ appearanceMode: 'light' })
    ])

    await expect(createSettingsStore({ directory }).load()).resolves.toEqual({
      onboardingCompletedAt: '2026-10-14T10:00:00.000Z',
      appearanceMode: 'light',
      activeWorkspaceId: null
    })
  })

  it('creates the directory when it does not exist', async () => {
    const nested = join(directory, 'nested', 'user-data')
    const store = createSettingsStore({ directory: nested })

    await store.update({ appearanceMode: 'light' })

    expect(await readdir(nested)).toEqual(['settings.json'])
  })

  it('rejects a failed write, keeps the previous settings and removes the temp file', async () => {
    const rmSpy = vi.fn(fs.rm)
    const failingFs: SettingsFileSystem = {
      readFile: fs.readFile,
      mkdir: fs.mkdir,
      rm: rmSpy,
      writeFile: fs.writeFile,
      rename: async () => {
        throw new Error('disk full')
      }
    }
    const store = createSettingsStore({ directory, fs: failingFs })
    await store.load()

    await expect(store.update({ appearanceMode: 'light' })).rejects.toThrow('disk full')

    expect(store.get()).toEqual(DEFAULT_CLIENT_SETTINGS)
    expect(rmSpy).toHaveBeenCalledTimes(1)
    expect(await readdir(directory)).toEqual([])
    // A later update still goes through once the disk recovers.
    const healthy = createSettingsStore({ directory })
    await expect(healthy.update({ appearanceMode: 'system' })).resolves.toMatchObject({
      appearanceMode: 'system',
      activeWorkspaceId: null
    })
  })
})
