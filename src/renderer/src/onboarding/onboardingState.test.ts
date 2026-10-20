// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClientSettings, DesktopBridge, ServerProvider } from '@shared/contracts'
import { DEFAULT_CLIENT_SETTINGS } from '@shared/contracts/settings'
import { useClientSettingsStore } from '@renderer/clientSettingsStore'
import { useProvidersStore } from '@renderer/providersStore'
import { consumePendingAddProject, requestAddProjectAfterOnboarding } from './pendingAddProject'
import { toOnboardingPlatform } from './onboardingPlatform'

const COMPLETED: ClientSettings = {
  onboardingCompletedAt: '2026-10-14T10:00:00.000Z',
  appearanceMode: 'dark'
}

function provider(kind: ServerProvider['provider']): ServerProvider {
  return {
    provider: kind,
    displayName: kind,
    installed: true,
    version: '1.0.0',
    status: 'ready',
    auth: { status: 'unknown' },
    message: null,
    checkedAt: '2026-10-14T10:00:00.000Z'
  }
}

function installBridge(overrides: Partial<DesktopBridge>): void {
  ;(window as unknown as { desktopBridge?: Partial<DesktopBridge> }).desktopBridge = overrides
}

beforeEach(() => {
  useClientSettingsStore.setState({ status: 'pending', settings: null })
  useProvidersStore.setState({ providers: null, refreshing: false, error: null })
})

afterEach(() => {
  delete (window as unknown as { desktopBridge?: unknown }).desktopBridge
})

describe('useClientSettingsStore', () => {
  it('hydrates settings from the desktop bridge', async () => {
    installBridge({ getClientSettings: async () => COMPLETED })

    await useClientSettingsStore.getState().hydrate()

    expect(useClientSettingsStore.getState()).toMatchObject({
      status: 'ready',
      settings: COMPLETED
    })
  })

  it('reports a failed read', async () => {
    installBridge({
      getClientSettings: async () => {
        throw new Error('unreadable')
      }
    })

    await useClientSettingsStore.getState().hydrate()

    expect(useClientSettingsStore.getState().status).toBe('failed')
  })

  it('uses the defaults outside Electron', async () => {
    await useClientSettingsStore.getState().hydrate()

    expect(useClientSettingsStore.getState()).toMatchObject({
      status: 'ready',
      settings: DEFAULT_CLIENT_SETTINGS
    })
  })

  it('stores the settings returned after completing or resetting onboarding', async () => {
    const setOnboardingCompleted = vi.fn(async (completed: boolean) =>
      completed ? COMPLETED : DEFAULT_CLIENT_SETTINGS
    )
    installBridge({
      getClientSettings: async () => DEFAULT_CLIENT_SETTINGS,
      setOnboardingCompleted
    })
    await useClientSettingsStore.getState().hydrate()

    await useClientSettingsStore.getState().setOnboardingCompleted(true)
    expect(useClientSettingsStore.getState().settings).toEqual(COMPLETED)

    await useClientSettingsStore.getState().setOnboardingCompleted(false)
    expect(useClientSettingsStore.getState().settings).toEqual(DEFAULT_CLIENT_SETTINGS)
    expect(setOnboardingCompleted.mock.calls).toEqual([[true], [false]])
  })

  it('propagates a failed save and keeps the previous settings', async () => {
    installBridge({
      getClientSettings: async () => DEFAULT_CLIENT_SETTINGS,
      setOnboardingCompleted: async () => {
        throw new Error('disk full')
      }
    })
    await useClientSettingsStore.getState().hydrate()

    await expect(useClientSettingsStore.getState().setOnboardingCompleted(true)).rejects.toThrow(
      'disk full'
    )
    expect(useClientSettingsStore.getState().settings).toEqual(DEFAULT_CLIENT_SETTINGS)
  })
})

describe('useProvidersStore', () => {
  it('loads the snapshots once', async () => {
    const getProviders = vi.fn(async () => [provider('claudeAgent'), provider('codex')])
    installBridge({ getProviders })

    await Promise.all([useProvidersStore.getState().load(), useProvidersStore.getState().load()])

    expect(getProviders).toHaveBeenCalledTimes(1)
    expect(useProvidersStore.getState().providers).toHaveLength(2)
  })

  it('marks a refresh in progress and stores the new snapshots', async () => {
    let resolve!: (value: ServerProvider[]) => void
    installBridge({
      refreshProviders: () =>
        new Promise<ServerProvider[]>((r) => {
          resolve = r
        })
    })

    const pending = useProvidersStore.getState().refresh()
    expect(useProvidersStore.getState().refreshing).toBe(true)
    resolve([provider('codex')])
    await pending

    expect(useProvidersStore.getState()).toMatchObject({
      refreshing: false,
      providers: [provider('codex')],
      error: null
    })
  })

  it('keeps previous snapshots and records the error when a refresh fails', async () => {
    useProvidersStore.setState({ providers: [provider('codex')] })
    installBridge({
      refreshProviders: async () => {
        throw new Error('ipc down')
      }
    })

    await useProvidersStore.getState().refresh()

    expect(useProvidersStore.getState()).toMatchObject({
      refreshing: false,
      providers: [provider('codex')],
      error: 'Could not check your agents.'
    })
  })
})

describe('pendingAddProject', () => {
  it('hands the add-project request to the next consumer only once', () => {
    expect(consumePendingAddProject()).toBe(false)
    requestAddProjectAfterOnboarding()
    expect(consumePendingAddProject()).toBe(true)
    expect(consumePendingAddProject()).toBe(false)
  })
})

describe('toOnboardingPlatform', () => {
  it('maps Node platforms to onboarding shells', () => {
    expect(toOnboardingPlatform('darwin')).toBe('darwin')
    expect(toOnboardingPlatform('linux')).toBe('linux')
    expect(toOnboardingPlatform('win32')).toBe('windows')
    expect(toOnboardingPlatform('freebsd')).toBe('unknown')
    expect(toOnboardingPlatform(undefined)).toBe('unknown')
  })
})
