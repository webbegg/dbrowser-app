import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  nativeTheme: { themeSource: 'system' as string }
}))

vi.mock('electron', () => ({
  app: { getName: () => 'dbrowser', getVersion: () => '1.0.0' },
  BrowserWindow: { fromWebContents: () => null },
  nativeTheme: electron.nativeTheme,
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      electron.handlers.set(channel, handler)
    },
    on: vi.fn()
  }
}))

import { DEFAULT_CLIENT_SETTINGS, IPC_CHANNELS, type ClientSettings } from '@shared/contracts'
import type { ProviderRegistry } from '../providers/providerRegistry'
import type { SettingsStore } from '../settings/settingsStore'
import { registerIpcHandlers } from './registerIpcHandlers'

const NOW = new Date('2026-10-14T12:00:00.000Z')

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return Promise.resolve().then(() => handler({}, ...args))
}

let updates: Array<Partial<ClientSettings>>
let registry: ProviderRegistry

beforeEach(() => {
  electron.handlers.clear()
  electron.nativeTheme.themeSource = 'system'
  updates = []
  const settingsStore: SettingsStore = {
    filePath: '/tmp/settings.json',
    load: async () => DEFAULT_CLIENT_SETTINGS,
    get: () => DEFAULT_CLIENT_SETTINGS,
    update: async (patch) => {
      updates.push(patch)
      return { ...DEFAULT_CLIENT_SETTINGS, ...patch }
    }
  }
  registry = { getProviders: vi.fn(async () => []), refreshProviders: vi.fn(async () => []) }
  registerIpcHandlers({ settingsStore, providerRegistry: registry, now: () => NOW })
})

describe('registerIpcHandlers', () => {
  it('applies and persists a valid theme source', async () => {
    await invoke(IPC_CHANNELS.setThemeSource, 'light')

    expect(electron.nativeTheme.themeSource).toBe('light')
    expect(updates).toEqual([{ appearanceMode: 'light' }])
  })

  it('does not rewrite an unchanged appearance mode', async () => {
    await invoke(IPC_CHANNELS.setThemeSource, DEFAULT_CLIENT_SETTINGS.appearanceMode)

    expect(electron.nativeTheme.themeSource).toBe(DEFAULT_CLIENT_SETTINGS.appearanceMode)
    expect(updates).toEqual([])
  })

  it('rejects an invalid theme source without persisting it', async () => {
    await expect(invoke(IPC_CHANNELS.setThemeSource, 'plum')).rejects.toThrow(
      'Invalid theme source'
    )
    expect(electron.nativeTheme.themeSource).toBe('system')
    expect(updates).toEqual([])
  })

  it('stamps onboarding completion with the current time and resets it', async () => {
    await expect(invoke(IPC_CHANNELS.setOnboardingCompleted, true)).resolves.toMatchObject({
      onboardingCompletedAt: NOW.toISOString()
    })
    await expect(invoke(IPC_CHANNELS.setOnboardingCompleted, false)).resolves.toMatchObject({
      onboardingCompletedAt: null
    })
  })

  it('rejects a non-boolean onboarding state', async () => {
    await expect(invoke(IPC_CHANNELS.setOnboardingCompleted, 'yes')).rejects.toThrow(
      'Invalid onboarding state'
    )
    expect(updates).toEqual([])
  })

  it('reads settings and delegates provider calls to the registry', async () => {
    await expect(invoke(IPC_CHANNELS.getClientSettings)).resolves.toEqual(DEFAULT_CLIENT_SETTINGS)
    await invoke(IPC_CHANNELS.getProviders)
    await invoke(IPC_CHANNELS.refreshProviders)

    expect(registry.getProviders).toHaveBeenCalledTimes(1)
    expect(registry.refreshProviders).toHaveBeenCalledTimes(1)
  })
})
