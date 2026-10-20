import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DevServerEvent, DevServerSnapshot } from '@shared/contracts/devServer'
import { createDevServerStore, type DevServerBridge } from './devServerStore'

function snapshot(overrides: Partial<DevServerSnapshot> = {}): DevServerSnapshot {
  return {
    projectId: 'project-1',
    terminalId: 'dev-0123456789abcdef',
    state: { status: 'idle' },
    plan: {
      packageManager: 'pnpm',
      script: 'dev',
      installCommand: 'pnpm install',
      devCommand: 'pnpm run dev',
      needsInstall: false
    },
    problem: null,
    trusted: false,
    ...overrides
  }
}

class FakeBridge implements DevServerBridge {
  listeners = new Set<(event: DevServerEvent) => void>()
  current = snapshot()
  calls: string[] = []

  getDevServer = vi.fn(async () => {
    this.calls.push('get')
    return this.current
  })
  trustDevServer = vi.fn(async () => {
    this.calls.push('trust')
    this.current = { ...this.current, trusted: true }
    return this.current
  })
  startDevServer = vi.fn(async () => {
    this.calls.push('start')
    this.current = { ...this.current, state: { status: 'starting' } }
    return this.current
  })
  stopDevServer = vi.fn(async () => {
    this.calls.push('stop')
    this.current = { ...this.current, state: { status: 'stopped', exitCode: null } }
    return this.current
  })
  onDevServerEvent = vi.fn((listener: (event: DevServerEvent) => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  })

  emit(event: DevServerEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}

let bridge: FakeBridge

beforeEach(() => {
  bridge = new FakeBridge()
})

describe('devServerStore', () => {
  it('loads a project dev server and follows its pushed state', async () => {
    const store = createDevServerStore(() => bridge)

    await store.getState().loadDevServer('project-1')
    bridge.emit({ type: 'state', projectId: 'project-1', state: { status: 'installing' } })

    expect(store.getState().projects['project-1']).toMatchObject({
      state: { status: 'installing' },
      info: { terminalId: 'dev-0123456789abcdef', trusted: false }
    })
    expect(bridge.onDevServerEvent).toHaveBeenCalledTimes(1)
  })

  it('keeps a pushed state newer than a snapshot still in flight', async () => {
    const store = createDevServerStore(() => bridge)
    let answer: (value: DevServerSnapshot) => void = () => {}
    bridge.getDevServer.mockImplementationOnce(
      () => new Promise<DevServerSnapshot>((resolve) => (answer = resolve))
    )

    const loading = store.getState().loadDevServer('project-1')
    bridge.emit({ type: 'state', projectId: 'project-1', state: { status: 'starting' } })
    answer(snapshot())
    await loading

    expect(store.getState().projects['project-1']?.state).toEqual({ status: 'starting' })
  })

  it('counts runs, so the output tab re-attaches to each new run', async () => {
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')

    bridge.emit({ type: 'state', projectId: 'project-1', state: { status: 'starting' } })
    bridge.emit({
      type: 'state',
      projectId: 'project-1',
      state: { status: 'stopped', exitCode: 0 }
    })
    bridge.emit({ type: 'state', projectId: 'project-1', state: { status: 'installing' } })

    expect(store.getState().projects['project-1']?.run).toBe(2)
  })

  it('records a failed load and clears it once a retry succeeds', async () => {
    const store = createDevServerStore(() => bridge)
    bridge.getDevServer.mockRejectedValueOnce(
      new Error("Error invoking remote method 'desktop:dev-server-get': Error: Project not found")
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await store.getState().loadDevServer('project-1')
    expect(store.getState().projects['project-1']).toMatchObject({
      info: null,
      loadError: 'Project not found'
    })
    await store.getState().loadDevServer('project-1')

    expect(store.getState().projects['project-1']).toMatchObject({
      info: { trusted: false },
      loadError: null
    })
    warn.mockRestore()
  })

  it('ignores malformed pushes', async () => {
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')

    bridge.emit({ type: 'state', projectId: 'project-1', state: { status: 'nope' } } as never)

    expect(store.getState().projects['project-1']?.state).toEqual({ status: 'idle' })
  })

  it('asks for trust before starting an untrusted project', async () => {
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')

    await expect(store.getState().startDevServer('project-1')).resolves.toBe('needs-trust')

    expect(bridge.startDevServer).not.toHaveBeenCalled()
  })

  it('trusts, then starts', async () => {
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')

    await store.getState().trustAndStartDevServer('project-1')

    expect(bridge.calls).toEqual(['get', 'trust', 'start'])
    expect(store.getState().projects['project-1']).toMatchObject({
      state: { status: 'starting' },
      info: { trusted: true },
      pending: null
    })
  })

  it('starts a trusted project and stops it', async () => {
    bridge.current = snapshot({ trusted: true })
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')

    await expect(store.getState().startDevServer('project-1')).resolves.toBe('started')
    await store.getState().stopDevServer('project-1')

    expect(bridge.calls).toEqual(['get', 'start', 'stop'])
    expect(store.getState().projects['project-1']?.state).toEqual({
      status: 'stopped',
      exitCode: null
    })
  })

  it('marks the action pending while it runs and clears it when it fails', async () => {
    bridge.current = snapshot({ trusted: true })
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')
    bridge.startDevServer.mockRejectedValueOnce(
      new Error("Error invoking remote method 'desktop:dev-server-start': Error: Not Vite.")
    )

    const starting = store.getState().startDevServer('project-1')
    expect(store.getState().projects['project-1']?.pending).toBe('start')
    await expect(starting).rejects.toThrow('Not Vite.')

    expect(store.getState().projects['project-1']?.pending).toBeNull()
  })

  it("forgets a removed project's dev server, ignoring the stop main pushes after", async () => {
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')
    await store.getState().loadDevServer('project-2')

    store.getState().forgetProject('project-1')
    bridge.emit({
      type: 'state',
      projectId: 'project-1',
      state: { status: 'stopped', exitCode: null }
    })

    expect(store.getState().projects['project-1']).toBeUndefined()
    expect(store.getState().projects['project-2']).toBeDefined()
  })

  it('restarts a running dev server: stop, then start', async () => {
    bridge.current = snapshot({
      trusted: true,
      state: { status: 'running', url: 'http://localhost:5173' }
    })
    const store = createDevServerStore(() => bridge)
    await store.getState().loadDevServer('project-1')

    await store.getState().restartDevServer('project-1')

    expect(bridge.calls).toEqual(['get', 'stop', 'start'])
    expect(store.getState().projects['project-1']?.state.status).toBe('starting')
  })
})
