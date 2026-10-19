import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import type { ServerProviderKind } from '@shared/contracts/provider'
import type {
  SetupTerminalOpenInput,
  TerminalEvent,
  TerminalSnapshot
} from '@shared/contracts/terminal'
import { createSetupTerminalStore, type SetupTerminalBridge } from './setupTerminalStore'

function snapshotFor(input: SetupTerminalOpenInput, history = ''): TerminalSnapshot {
  return {
    terminalId: `setup-${input.provider}`,
    projectId: '',
    status: 'running',
    pid: 100,
    shell: '/bin/zsh',
    exitCode: null,
    signal: null,
    createdAt: '2026-10-19T12:00:00.000Z',
    history
  }
}

class FakeBridge implements SetupTerminalBridge {
  listeners = new Set<(event: TerminalEvent) => void>()
  opens: Array<{
    input: SetupTerminalOpenInput
    resolve: (snapshot: TerminalSnapshot) => void
    reject: (cause: Error) => void
  }> = []
  closes: Array<{ terminalId: string; resolve: () => void }> = []
  autoClose = true
  writes: Array<[string, string]> = []

  openSetupTerminal = vi.fn(
    (input: SetupTerminalOpenInput) =>
      new Promise<TerminalSnapshot>((resolve, reject) =>
        this.opens.push({ input, resolve, reject })
      )
  )
  writeTerminal = vi.fn((input: { terminalId: string; data: string }) => {
    this.writes.push([input.terminalId, input.data])
  })
  resizeTerminal = vi.fn()
  closeTerminal = vi.fn(
    ({ terminalId }: { terminalId: string }) =>
      new Promise<boolean>((resolve) => {
        if (this.autoClose) resolve(true)
        else this.closes.push({ terminalId, resolve: () => resolve(true) })
      })
  )
  onTerminalEvent = vi.fn((listener: (event: TerminalEvent) => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  })

  emit(event: TerminalEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}

function fakeView(): {
  onSnapshot: Mock<(snapshot: TerminalSnapshot) => void>
  write: Mock<(data: string) => void>
} {
  return { onSnapshot: vi.fn(), write: vi.fn() }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

let bridge: FakeBridge
let refreshProvider: Mock<(provider: ServerProviderKind) => Promise<void>>

function setup(): ReturnType<typeof createSetupTerminalStore> {
  return createSetupTerminalStore(() => bridge, { refreshProvider })
}

beforeEach(() => {
  bridge = new FakeBridge()
  refreshProvider = vi.fn(async () => undefined)
})

describe('createSetupTerminalStore', () => {
  it('opens the setup shell by provider and action only and delivers its snapshot', async () => {
    const store = setup()
    store.getState().open('codex', 'install')
    const view = fakeView()

    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, view)
    expect(bridge.opens.map((open) => open.input)).toEqual([
      { provider: 'codex', action: 'install', cols: 80, rows: 12 }
    ])
    expect(store.getState().terminals.codex?.status).toBe('starting')

    const snapshot = snapshotFor(bridge.opens[0]!.input)
    bridge.opens[0]?.resolve(snapshot)
    await flush()
    expect(view.onSnapshot).toHaveBeenCalledWith(snapshot)
    // Still starting until the shell prints something.
    expect(store.getState().terminals.codex?.status).toBe('starting')

    bridge.emit({ type: 'output', terminalId: 'setup-codex', data: '~ % ' })
    expect(view.write).toHaveBeenCalledWith('~ % ')
    expect(store.getState().terminals.codex?.status).toBe('running')
  })

  it('keeps the first action while that provider has a terminal open', () => {
    const store = setup()
    store.getState().open('codex', 'install')
    store.getState().open('codex', 'login')

    expect(store.getState().terminals.codex?.action).toBe('install')
  })

  it('drops events while the open is in flight (the snapshot holds them)', async () => {
    const store = setup()
    store.getState().open('codex', 'login')
    const view = fakeView()
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, view)

    bridge.emit({ type: 'output', terminalId: 'setup-codex', data: 'early' })
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input, 'early'))
    await flush()

    expect(view.write).not.toHaveBeenCalled()
    expect(store.getState().terminals.codex?.status).toBe('running')
  })

  it('closes the session and re-probes the provider when the shell exits', async () => {
    const store = setup()
    store.getState().open('claudeAgent', 'login')
    store.getState().attach({ provider: 'claudeAgent', cols: 80, rows: 12 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await flush()

    bridge.emit({ type: 'exited', terminalId: 'setup-claudeAgent', exitCode: 0, signal: null })
    await flush()

    expect(store.getState().terminals.claudeAgent).toBeUndefined()
    expect(bridge.closeTerminal).toHaveBeenCalledWith({ terminalId: 'setup-claudeAgent' })
    expect(refreshProvider).toHaveBeenCalledWith('claudeAgent')
  })

  it('closes and re-probes a shell that exited while the attach was in flight', async () => {
    const store = setup()
    store.getState().open('codex', 'login')
    const view = fakeView()
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, view)

    // The exit event is dropped while the open is in flight; the snapshot carries it.
    bridge.emit({ type: 'exited', terminalId: 'setup-codex', exitCode: 0, signal: null })
    bridge.opens[0]?.resolve({
      ...snapshotFor(bridge.opens[0].input, 'done'),
      status: 'exited',
      pid: null,
      exitCode: 0
    })
    await flush()

    expect(store.getState().terminals.codex).toBeUndefined()
    expect(bridge.closeTerminal).toHaveBeenCalledWith({ terminalId: 'setup-codex' })
    expect(refreshProvider).toHaveBeenCalledWith('codex')
    expect(view.onSnapshot).not.toHaveBeenCalled()
  })

  it('closes the session and re-probes the provider when the user closes it', async () => {
    const store = setup()
    store.getState().open('codex', 'install')
    const view = fakeView()
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, view)
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await flush()

    await store.getState().close('codex')
    bridge.emit({ type: 'output', terminalId: 'setup-codex', data: 'late' })

    expect(store.getState().terminals.codex).toBeUndefined()
    expect(bridge.closeTerminal).toHaveBeenCalledWith({ terminalId: 'setup-codex' })
    expect(refreshProvider).toHaveBeenCalledWith('codex')
    expect(view.write).not.toHaveBeenCalled()
  })

  it('waits for a closing session to end before opening it again', async () => {
    bridge.autoClose = false
    const store = setup()
    store.getState().open('codex', 'install')
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await flush()

    const closing = store.getState().close('codex')
    store.getState().open('codex', 'login')
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, fakeView())
    await flush()
    expect(bridge.opens).toHaveLength(1)

    bridge.closes[0]?.resolve()
    await closing
    await flush()
    expect(bridge.opens.map((open) => open.input.action)).toEqual(['install', 'login'])
  })

  it('shows a failed start without re-probing', async () => {
    const store = setup()
    store.getState().open('codex', 'install')
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, fakeView())

    bridge.opens[0]?.reject(
      new Error("Error invoking remote method 'desktop:terminal-open-setup': Error: no shell")
    )
    await flush()

    expect(store.getState().terminals.codex).toMatchObject({ status: 'exited', error: 'no shell' })
    expect(refreshProvider).not.toHaveBeenCalled()
  })

  it('ignores events of other terminals', async () => {
    const store = setup()
    store.getState().open('codex', 'install')
    const view = fakeView()
    store.getState().attach({ provider: 'codex', cols: 80, rows: 12 }, view)
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await flush()

    bridge.emit({ type: 'exited', terminalId: 'term-1', exitCode: 0, signal: null })
    bridge.emit({ type: 'exited', terminalId: 'setup-claudeAgent', exitCode: 0, signal: null })
    bridge.emit({ type: 'output', terminalId: 'dev-0123456789abcdef', data: 'x' })
    await flush()

    expect(store.getState().terminals.codex?.status).toBe('starting')
    expect(view.write).not.toHaveBeenCalled()
    expect(bridge.closeTerminal).not.toHaveBeenCalled()
  })

  it('types and resizes through the setup id', () => {
    const store = setup()
    store.getState().open('codex', 'install')

    store.getState().write('codex', '\r')
    store.getState().resize('codex', 100, 20)

    expect(bridge.writes).toEqual([['setup-codex', '\r']])
    expect(bridge.resizeTerminal).toHaveBeenCalledWith({
      terminalId: 'setup-codex',
      cols: 100,
      rows: 20
    })
  })

  it('closes every open setup terminal at once', async () => {
    const store = setup()
    store.getState().open('codex', 'install')
    store.getState().open('claudeAgent', 'login')

    await store.getState().closeAll()

    expect(store.getState().terminals).toEqual({})
    expect(bridge.closeTerminal).toHaveBeenCalledTimes(2)
    expect(refreshProvider).toHaveBeenCalledTimes(2)
  })
})
