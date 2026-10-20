import { describe, expect, it, vi } from 'vitest'

import type { ServerProvider, ServerProviderKind } from '@shared/contracts/provider'
import { createProvidersStore, type ProvidersBridge } from './providersStore'

function provider(
  kind: ServerProviderKind,
  overrides: Partial<ServerProvider> = {}
): ServerProvider {
  return {
    provider: kind,
    displayName: kind === 'codex' ? 'Codex' : 'Claude Code',
    installed: false,
    version: null,
    status: 'error',
    auth: { status: 'unknown' },
    message: null,
    checkedAt: '2026-10-19T12:00:00.000Z',
    ...overrides
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const INSTALLED = { installed: true, version: '1.0.0', status: 'ready' } as const

describe('createProvidersStore', () => {
  it('re-probes one provider and replaces only its snapshot', async () => {
    const bridge: Partial<ProvidersBridge> = {
      getProviders: vi.fn(async () => [provider('claudeAgent'), provider('codex')]),
      refreshProvider: vi.fn(async () => provider('codex', INSTALLED))
    }
    const store = createProvidersStore(() => bridge)
    await store.getState().load()

    const pending = store.getState().refreshProvider('codex')
    expect(store.getState().checking).toEqual({ codex: 1 })
    await pending

    expect(bridge.refreshProvider).toHaveBeenCalledWith({ provider: 'codex' })
    expect(store.getState().providers).toEqual([
      provider('claudeAgent'),
      provider('codex', INSTALLED)
    ])
    expect(store.getState().checking).toEqual({})
  })

  it('adds the snapshot of a provider the list did not have yet', async () => {
    const bridge: Partial<ProvidersBridge> = {
      refreshProvider: vi.fn(async () => provider('codex', INSTALLED))
    }
    const store = createProvidersStore(() => bridge)

    await store.getState().refreshProvider('codex')

    expect(store.getState().providers).toEqual([provider('codex', INSTALLED)])
  })

  it('keeps a newer provider snapshot over an older full refresh answered later', async () => {
    const full = deferred<ServerProvider[]>()
    const bridge: Partial<ProvidersBridge> = {
      refreshProviders: vi.fn(() => full.promise),
      refreshProvider: vi.fn(async () => provider('codex', INSTALLED))
    }
    const store = createProvidersStore(() => bridge)

    const refreshing = store.getState().refresh()
    await store.getState().refreshProvider('codex')
    full.resolve([provider('claudeAgent', INSTALLED), provider('codex')])
    await refreshing

    expect(store.getState().providers).toEqual([
      provider('claudeAgent', INSTALLED),
      provider('codex', INSTALLED)
    ])
  })

  it('keeps checking until every concurrent re-probe of a provider answered', async () => {
    const first = deferred<ServerProvider>()
    const second = deferred<ServerProvider>()
    const bridge: Partial<ProvidersBridge> = {
      refreshProvider: vi
        .fn<ProvidersBridge['refreshProvider']>()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
    }
    const store = createProvidersStore(() => bridge)

    const pending = [
      store.getState().refreshProvider('codex'),
      store.getState().refreshProvider('codex')
    ]
    first.resolve(provider('codex'))
    await pending[0]
    expect(store.getState().checking).toEqual({ codex: 1 })

    second.resolve(provider('codex', INSTALLED))
    await pending[1]
    expect(store.getState().checking).toEqual({})
  })

  it('reports a failed re-probe and stops checking', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const bridge: Partial<ProvidersBridge> = {
      refreshProvider: vi.fn(async () => {
        throw new Error('boom')
      })
    }
    const store = createProvidersStore(() => bridge)

    await store.getState().refreshProvider('codex')

    expect(store.getState().error).toBe('Could not check your agents.')
    expect(store.getState().checking).toEqual({})
  })
})
