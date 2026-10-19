import { describe, expect, it, vi } from 'vitest'

import type { ServerProvider, ServerProviderKind } from '@shared/contracts/provider'
import { createProviderRegistry } from './providerRegistry'

const NOW = new Date('2026-10-14T12:00:00.000Z')

function snapshot(provider: ServerProviderKind, installed = true): ServerProvider {
  return {
    provider,
    displayName: provider === 'codex' ? 'Codex' : 'Claude Code',
    installed,
    version: installed ? '1.0.0' : null,
    status: installed ? 'ready' : 'error',
    auth: { status: 'unknown' },
    message: null,
    checkedAt: NOW.toISOString()
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('createProviderRegistry', () => {
  it('probes every provider in parallel on first read and returns them in a stable order', async () => {
    const claude = deferred<ServerProvider>()
    const codex = deferred<ServerProvider>()
    const probes = {
      claudeAgent: vi.fn(() => claude.promise),
      codex: vi.fn(() => codex.promise)
    }
    const registry = createProviderRegistry({ probes })

    const pending = registry.getProviders()
    await new Promise((resolve) => setImmediate(resolve))
    // Both probes started before either finished.
    expect(probes.claudeAgent).toHaveBeenCalledTimes(1)
    expect(probes.codex).toHaveBeenCalledTimes(1)

    codex.resolve(snapshot('codex'))
    claude.resolve(snapshot('claudeAgent'))
    const providers = await pending
    expect(providers.map((provider) => provider.provider)).toEqual(['claudeAgent', 'codex'])
  })

  it('returns cached installed snapshots without probing again', async () => {
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi.fn(async () => snapshot('codex'))
    }
    const registry = createProviderRegistry({ probes })

    await registry.getProviders()
    await registry.getProviders()

    expect(probes.claudeAgent).toHaveBeenCalledTimes(1)
    expect(probes.codex).toHaveBeenCalledTimes(1)
  })

  it('never caches a not-installed result', async () => {
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi
        .fn<() => Promise<ServerProvider>>()
        .mockResolvedValueOnce(snapshot('codex', false))
        .mockResolvedValueOnce(snapshot('codex', true))
    }
    const registry = createProviderRegistry({ probes })

    const first = await registry.getProviders()
    const second = await registry.getProviders()

    expect(first[1]?.installed).toBe(false)
    expect(second[1]?.installed).toBe(true)
    expect(probes.claudeAgent).toHaveBeenCalledTimes(1)
    expect(probes.codex).toHaveBeenCalledTimes(2)
  })

  it('re-probes every provider on refresh', async () => {
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi.fn(async () => snapshot('codex'))
    }
    const registry = createProviderRegistry({ probes })

    await registry.getProviders()
    await registry.refreshProviders()

    expect(probes.claudeAgent).toHaveBeenCalledTimes(2)
    expect(probes.codex).toHaveBeenCalledTimes(2)
  })

  it('shares an in-flight probe between concurrent callers', async () => {
    const claude = deferred<ServerProvider>()
    const probes = {
      claudeAgent: vi.fn(() => claude.promise),
      codex: vi.fn(async () => snapshot('codex'))
    }
    const registry = createProviderRegistry({ probes })

    const first = registry.refreshProviders()
    const second = registry.refreshProviders()
    const third = registry.getProviders()
    claude.resolve(snapshot('claudeAgent'))
    await Promise.all([first, second, third])

    expect(probes.claudeAgent).toHaveBeenCalledTimes(1)
  })

  it('re-probes one provider on demand and keeps the result for later reads', async () => {
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi
        .fn<() => Promise<ServerProvider>>()
        .mockResolvedValueOnce(snapshot('codex', true))
        .mockResolvedValueOnce({ ...snapshot('codex', true), version: '2.0.0' })
    }
    const registry = createProviderRegistry({ probes })
    await registry.getProviders()

    const codex = await registry.refreshProvider('codex')
    const providers = await registry.getProviders()

    expect(codex.version).toBe('2.0.0')
    expect(providers[1]?.version).toBe('2.0.0')
    expect(probes.codex).toHaveBeenCalledTimes(2)
    expect(probes.claudeAgent).toHaveBeenCalledTimes(1)
  })

  it('forces a new probe after one already in flight, which may predate a setup', async () => {
    const stale = deferred<ServerProvider>()
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi
        .fn<() => Promise<ServerProvider>>()
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce(snapshot('codex', true))
    }
    const registry = createProviderRegistry({ probes })

    const before = registry.refreshProviders()
    await new Promise((resolve) => setImmediate(resolve))
    const forced = registry.refreshProvider('codex')
    stale.resolve(snapshot('codex', false))

    expect((await before)[1]?.installed).toBe(false)
    expect((await forced).installed).toBe(true)
    expect(probes.codex).toHaveBeenCalledTimes(2)
  })

  it('waits for the environment to be ready before probing', async () => {
    const ready = deferred<void>()
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi.fn(async () => snapshot('codex'))
    }
    const registry = createProviderRegistry({ probes, ready: ready.promise })

    const pending = registry.getProviders()
    await new Promise((resolve) => setImmediate(resolve))
    expect(probes.claudeAgent).not.toHaveBeenCalled()

    ready.resolve()
    await pending
    expect(probes.claudeAgent).toHaveBeenCalledTimes(1)
  })

  it('still probes when environment preparation fails', async () => {
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi.fn(async () => snapshot('codex'))
    }
    const registry = createProviderRegistry({
      probes,
      ready: Promise.reject(new Error('no shell'))
    })

    await expect(registry.getProviders()).resolves.toHaveLength(2)
  })

  it('turns an unexpected probe failure into an error snapshot', async () => {
    const probes = {
      claudeAgent: vi.fn(async () => snapshot('claudeAgent')),
      codex: vi.fn(async (): Promise<ServerProvider> => {
        throw new Error('boom')
      })
    }
    const registry = createProviderRegistry({ probes, now: () => NOW })

    const [, codex] = await registry.getProviders()

    expect(codex).toEqual({
      provider: 'codex',
      displayName: 'Codex',
      installed: true,
      version: null,
      status: 'error',
      auth: { status: 'unknown' },
      message: 'Could not check Codex.',
      checkedAt: NOW.toISOString()
    })
  })
})
