import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  TerminalEvent,
  TerminalOpenInput,
  TerminalSnapshot,
  TerminalSummary
} from '@shared/contracts/terminal'
import {
  createTerminalStore,
  TERMINAL_DRAWER_STORAGE_KEY,
  type TerminalBridge
} from './terminalStore'

function snapshotFor(input: TerminalOpenInput, history = ''): TerminalSnapshot {
  return {
    terminalId: input.terminalId ?? 'generated',
    projectId: input.projectId,
    status: 'running',
    pid: 100,
    shell: '/bin/zsh',
    exitCode: null,
    signal: null,
    createdAt: '2026-10-19T12:00:00.000Z',
    history
  }
}

class FakeBridge implements TerminalBridge {
  listeners = new Set<(event: TerminalEvent) => void>()
  opens: Array<{ input: TerminalOpenInput; resolve: (snapshot: TerminalSnapshot) => void }> = []
  listed: TerminalSummary[] = []
  closed: string[] = []
  writes: Array<[string, string]> = []

  openTerminal = vi.fn(
    (input: TerminalOpenInput) =>
      new Promise<TerminalSnapshot>((resolve) => this.opens.push({ input, resolve }))
  )
  writeTerminal = vi.fn((input: { terminalId: string; data: string }) => {
    this.writes.push([input.terminalId, input.data])
  })
  resizeTerminal = vi.fn()
  closeTerminal = vi.fn(async ({ terminalId }: { terminalId: string }) => {
    this.closed.push(terminalId)
    return true
  })
  listTerminals = vi.fn(async () => this.listed)
  onTerminalEvent = vi.fn((listener: (event: TerminalEvent) => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  })

  emit(event: TerminalEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}

function listed(terminalId: string, overrides: Partial<TerminalSummary> = {}): TerminalSummary {
  return {
    terminalId,
    projectId: 'project-1',
    status: 'running',
    pid: 100,
    shell: '/bin/zsh',
    exitCode: null,
    signal: null,
    createdAt: '2026-10-19T12:00:00.000Z',
    ...overrides
  }
}

let bridge: FakeBridge
let ids: number

function setup(): ReturnType<typeof createTerminalStore> {
  return createTerminalStore(() => bridge, { createId: () => `term-${ids++}` })
}

function view(): {
  onSnapshot: ReturnType<typeof vi.fn<(snapshot: TerminalSnapshot) => void>>
  write: ReturnType<typeof vi.fn<(data: string) => void>>
} {
  return { onSnapshot: vi.fn(), write: vi.fn() }
}

beforeEach(() => {
  bridge = new FakeBridge()
  ids = 1
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A localStorage holding a drawer left open on `projectIds` by the last launch. */
function persistOpenDrawers(projectIds: string[]): void {
  const items = new Map<string, string>([
    [
      TERMINAL_DRAWER_STORAGE_KEY,
      JSON.stringify({ state: { drawerHeight: 280, openProjectIds: projectIds }, version: 1 })
    ]
  ])
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => items.set(name, value),
    removeItem: (name: string) => items.delete(name)
  })
}

describe('terminalStore', () => {
  it('opens the drawer with a first terminal once the sessions are loaded', async () => {
    const store = setup()

    store.getState().toggleDrawer('project-1')
    await vi.waitFor(() => expect(store.getState().projects['project-1']?.tabs).toHaveLength(1))

    expect(store.getState().projects['project-1']).toMatchObject({
      drawerOpen: true,
      activeTerminalId: 'term-1',
      tabs: [{ terminalId: 'term-1', title: 'Terminal 1', status: 'starting' }]
    })
  })

  it('starts no shell on relaunch for a drawer left open, and closes it when nothing runs', async () => {
    persistOpenDrawers(['project-1'])
    const store = setup()
    expect(store.getState().projects['project-1']?.drawerOpen).toBe(true)

    await store.getState().loadTerminals('project-1')

    expect(store.getState().projects['project-1']).toMatchObject({
      drawerOpen: false,
      tabs: [],
      activeTerminalId: null
    })
    expect(bridge.openTerminal).not.toHaveBeenCalled()
  })

  it("keeps a drawer left open on relaunch when main still runs the project's shells", async () => {
    persistOpenDrawers(['project-1'])
    bridge.listed = [listed('kept-1')]
    const store = setup()

    await store.getState().loadTerminals('project-1')

    expect(store.getState().projects['project-1']).toMatchObject({
      drawerOpen: true,
      activeTerminalId: 'kept-1'
    })
    expect(store.getState().projects['project-1']?.tabs).toHaveLength(1)
  })

  it('starts the first shell when the user opens the drawer while the page loads', async () => {
    const store = setup()

    const pageLoad = store.getState().loadTerminals('project-1')
    store.getState().setDrawerOpen('project-1', true)
    await pageLoad
    await vi.waitFor(() => expect(store.getState().projects['project-1']?.tabs).toHaveLength(1))

    expect(store.getState().projects['project-1']).toMatchObject({
      drawerOpen: true,
      activeTerminalId: 'term-1'
    })
  })

  it("restores main's sessions as tabs instead of starting a new one", async () => {
    const store = setup()
    bridge.listed = [listed('kept-1'), listed('kept-2')]

    await store.getState().loadTerminals('project-1')
    store.getState().toggleDrawer('project-1')

    const project = store.getState().projects['project-1']
    expect(project?.tabs.map((entry) => entry.terminalId)).toEqual(['kept-1', 'kept-2'])
    expect(project?.activeTerminalId).toBe('kept-1')
  })

  it("drops a terminal's events while its open is in flight, then streams to the view", async () => {
    const store = setup()
    await store.getState().loadTerminals('project-1')
    const terminalId = store.getState().newTerminal('project-1')
    const handle = view()

    store
      .getState()
      .attachTerminal({ projectId: 'project-1', terminalId, cols: 80, rows: 24 }, handle)
    bridge.emit({ type: 'output', terminalId, data: 'in history already' })
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input, 'in history already'))
    await vi.waitFor(() => expect(handle.onSnapshot).toHaveBeenCalledTimes(1))
    bridge.emit({ type: 'output', terminalId, data: 'live' })

    expect(handle.write.mock.calls).toEqual([['live']])
    expect(store.getState().projects['project-1']?.tabs[0]?.status).toBe('running')
  })

  it('does not deliver to a view that detached before its open answered', async () => {
    const store = setup()
    await store.getState().loadTerminals('project-1')
    const terminalId = store.getState().newTerminal('project-1')
    const handle = view()

    const detach = store
      .getState()
      .attachTerminal({ projectId: 'project-1', terminalId, cols: 80, rows: 24 }, handle)
    detach()
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()
    bridge.emit({ type: 'output', terminalId, data: 'live' })

    expect(handle.onSnapshot).not.toHaveBeenCalled()
    expect(handle.write).not.toHaveBeenCalled()
  })

  it('marks a tab exited, with its code', async () => {
    const store = setup()
    bridge.listed = [listed('kept-1')]
    await store.getState().loadTerminals('project-1')

    bridge.emit({ type: 'exited', terminalId: 'kept-1', exitCode: 3, signal: null })

    expect(store.getState().projects['project-1']?.tabs[0]).toMatchObject({
      status: 'exited',
      exitCode: 3
    })
  })

  it('records a failed open on its tab', async () => {
    const store = setup()
    await store.getState().loadTerminals('project-1')
    const terminalId = store.getState().newTerminal('project-1')
    bridge.openTerminal.mockRejectedValueOnce(
      new Error("Error invoking remote method 'desktop:terminal-open': Error: posix_spawnp failed.")
    )

    store
      .getState()
      .attachTerminal({ projectId: 'project-1', terminalId, cols: 80, rows: 24 }, view())

    await vi.waitFor(() =>
      expect(store.getState().projects['project-1']?.tabs[0]).toMatchObject({
        status: 'exited',
        error: 'posix_spawnp failed.'
      })
    )
  })

  it('closes a tab, ends its session and activates its neighbour', async () => {
    const store = setup()
    bridge.listed = [listed('a'), listed('b'), listed('c')]
    await store.getState().loadTerminals('project-1')
    store.getState().setActiveTerminal('project-1', 'b')

    await store.getState().closeTerminal('project-1', 'b')

    expect(bridge.closed).toEqual(['b'])
    expect(store.getState().projects['project-1']).toMatchObject({
      activeTerminalId: 'c',
      tabs: [{ terminalId: 'a' }, { terminalId: 'c' }]
    })
  })

  it('closes the drawer with its last tab', async () => {
    const store = setup()
    bridge.listed = [listed('a')]
    await store.getState().loadTerminals('project-1')
    store.getState().toggleDrawer('project-1')

    await store.getState().closeTerminal('project-1', 'a')

    expect(store.getState().projects['project-1']?.drawerOpen).toBe(false)
  })

  it('restarts an exited tab as a fresh session under the same id', async () => {
    const store = setup()
    bridge.listed = [listed('a', { status: 'exited', pid: null, exitCode: 1 })]
    await store.getState().loadTerminals('project-1')

    await store.getState().restartTerminal('project-1', 'a')

    expect(bridge.closed).toEqual(['a'])
    expect(store.getState().projects['project-1']?.tabs[0]).toMatchObject({
      terminalId: 'a',
      status: 'starting',
      exitCode: null,
      generation: 1
    })
  })

  it('keeps a running tab that a stale list response does not know yet', async () => {
    const store = setup()
    await store.getState().loadTerminals('project-1')
    let answerStale: (sessions: TerminalSummary[]) => void = () => {}
    bridge.listTerminals.mockImplementationOnce(
      () => new Promise<TerminalSummary[]>((resolve) => (answerStale = resolve))
    )
    // Requested before the session exists in main.
    const stale = store.getState().loadTerminals('project-1')
    const terminalId = store.getState().newTerminal('project-1')
    store
      .getState()
      .attachTerminal({ projectId: 'project-1', terminalId, cols: 80, rows: 24 }, view())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input, 'prompt$ '))
    await vi.waitFor(() =>
      expect(store.getState().projects['project-1']?.tabs[0]?.status).toBe('running')
    )

    answerStale([])
    await stale

    expect(store.getState().projects['project-1']?.tabs.map((entry) => entry.terminalId)).toEqual([
      terminalId
    ])
  })

  it('ignores a list response older than one already applied', async () => {
    const store = setup()
    let answerOlder: (sessions: TerminalSummary[]) => void = () => {}
    bridge.listTerminals.mockImplementationOnce(
      () => new Promise<TerminalSummary[]>((resolve) => (answerOlder = resolve))
    )
    const older = store.getState().loadTerminals('project-1')
    bridge.listed = [listed('a'), listed('b')]
    await store.getState().loadTerminals('project-1')

    answerOlder([listed('a')])
    await older

    expect(store.getState().projects['project-1']?.tabs.map((entry) => entry.terminalId)).toEqual([
      'a',
      'b'
    ])
  })

  it('does not bring back a tab closed while a list request was in flight', async () => {
    const store = setup()
    bridge.listed = [listed('a'), listed('b')]
    await store.getState().loadTerminals('project-1')
    let answerStale: (sessions: TerminalSummary[]) => void = () => {}
    bridge.listTerminals.mockImplementationOnce(
      () => new Promise<TerminalSummary[]>((resolve) => (answerStale = resolve))
    )
    const stale = store.getState().loadTerminals('project-1')

    await store.getState().closeTerminal('project-1', 'b')
    answerStale([listed('a'), listed('b')])
    await stale

    expect(store.getState().projects['project-1']?.tabs.map((entry) => entry.terminalId)).toEqual([
      'a'
    ])
  })

  describe('dev server tab', () => {
    const DEV = 'dev-0123456789abcdef'

    it('opens the drawer on the dev server output without starting a shell', async () => {
      const store = setup()
      store.getState().setDevServerTerminal('project-1', DEV)

      store.getState().showDevServerOutput('project-1')
      await vi.waitFor(() => expect(store.getState().projects['project-1']?.loaded).toBe(true))

      expect(store.getState().projects['project-1']).toMatchObject({
        drawerOpen: true,
        activeTerminalId: DEV,
        devServerTerminalId: DEV,
        tabs: []
      })
      expect(bridge.openTerminal).not.toHaveBeenCalled()
    })

    it('can be activated like a tab and stays active when a shell tab closes', async () => {
      const store = setup()
      bridge.listed = [listed('a'), listed('b')]
      await store.getState().loadTerminals('project-1')
      store.getState().setDevServerTerminal('project-1', DEV)

      store.getState().setActiveTerminal('project-1', DEV)
      await store.getState().closeTerminal('project-1', 'a')

      expect(store.getState().projects['project-1']?.activeTerminalId).toBe(DEV)
    })

    it('keeps the drawer open on the dev server output when the last shell closes', async () => {
      const store = setup()
      bridge.listed = [listed('a')]
      await store.getState().loadTerminals('project-1')
      store.getState().setDevServerTerminal('project-1', DEV)
      store.getState().toggleDrawer('project-1')

      await store.getState().closeTerminal('project-1', 'a')

      expect(store.getState().projects['project-1']).toMatchObject({
        drawerOpen: true,
        activeTerminalId: DEV
      })
    })

    it('does not activate an id that is neither a tab nor the dev server', async () => {
      const store = setup()
      await store.getState().loadTerminals('project-1')

      store.getState().setActiveTerminal('project-1', DEV)

      expect(store.getState().projects['project-1']?.activeTerminalId).toBeNull()
    })
  })

  it('subscribes to terminal events once', async () => {
    const store = setup()

    await store.getState().loadTerminals('project-1')
    await store.getState().loadTerminals('project-2')

    expect(bridge.onTerminalEvent).toHaveBeenCalledTimes(1)
  })

  it("forgets a removed project's tabs and drawer, and ignores its late events", async () => {
    const store = setup()
    store.getState().toggleDrawer('project-1')
    store.getState().setDevServerTerminal('project-1', 'dev-1')
    store.getState().toggleDrawer('project-2')
    await vi.waitFor(() => expect(store.getState().projects['project-2']?.tabs).toHaveLength(1))

    store.getState().forgetProject('project-1')
    bridge.emit({ type: 'exited', terminalId: 'term-1', exitCode: 0, signal: null })

    expect(store.getState().projects['project-1']).toBeUndefined()
    expect(store.getState().projects['project-2']?.tabs).toHaveLength(1)
  })
})
