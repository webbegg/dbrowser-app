// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  AgentTerminalOpenInput,
  TerminalEvent,
  TerminalSnapshot
} from '@shared/contracts/terminal'
import {
  AGENT_PANEL_WIDTH_STORAGE_KEY,
  DEFAULT_AGENT_PANEL_WIDTH,
  MIN_AGENT_PANEL_WIDTH,
  agentPromptInput,
  createAgentPanelStore,
  type AgentPanelBridge
} from './agentPanelStore'
import type { TerminalViewHandle } from './terminalStore'

const AGENT = 'agent-claude'

function snapshotFor(input: AgentTerminalOpenInput, history = ''): TerminalSnapshot {
  return {
    terminalId: AGENT,
    projectId: input.projectId,
    status: 'running',
    pid: 100,
    shell: '/bin/zsh',
    exitCode: null,
    signal: null,
    createdAt: '2026-10-31T12:00:00.000Z',
    history
  }
}

class FakeBridge implements AgentPanelBridge {
  listeners = new Set<(event: TerminalEvent) => void>()
  opens: Array<{
    input: AgentTerminalOpenInput
    resolve: (snapshot: TerminalSnapshot) => void
    reject: (cause: Error) => void
  }> = []
  writes: Array<[string, string]> = []

  openAgentTerminal = vi.fn(
    (input: AgentTerminalOpenInput) =>
      new Promise<TerminalSnapshot>((resolve, reject) =>
        this.opens.push({ input, resolve, reject })
      )
  )
  writeTerminal = vi.fn((input: { terminalId: string; data: string }) => {
    this.writes.push([input.terminalId, input.data])
  })
  resizeTerminal = vi.fn()
  closeTerminal = vi.fn(async () => true)
  onTerminalEvent = vi.fn((listener: (event: TerminalEvent) => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  })

  emit(event: TerminalEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}

function fakeView(): TerminalViewHandle & { written: string[]; snapshots: TerminalSnapshot[] } {
  const written: string[] = []
  const snapshots: TerminalSnapshot[] = []
  return {
    written,
    snapshots,
    write: (data) => written.push(data),
    onSnapshot: (snapshot) => snapshots.push(snapshot)
  }
}

let bridge: FakeBridge

beforeEach(() => {
  bridge = new FakeBridge()
  localStorage.clear()
})

describe('agentPanelStore', () => {
  it('starts hidden, and showing it starts nothing until its view attaches', () => {
    const store = createAgentPanelStore(() => bridge)

    expect(store.getState().openFor).toBeNull()
    store.getState().toggle('project-1')

    expect(store.getState().openFor).toBe('project-1')
    expect(store.getState().session).toMatchObject({ projectId: 'project-1', status: 'starting' })
    expect(bridge.openAgentTerminal).not.toHaveBeenCalled()

    store.getState().toggle('project-1')
    expect(store.getState().openFor).toBeNull()
  })

  it("opens the workspace's agent at the view's size, then streams its output", async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')
    const view = fakeView()

    store.getState().attach({ projectId: 'project-1', cols: 90, rows: 30 }, view)
    // Already part of the snapshot's history: dropped.
    bridge.emit({ type: 'output', terminalId: AGENT, data: 'early' })
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input, 'early'))
    await Promise.resolve()
    bridge.emit({ type: 'output', terminalId: AGENT, data: 'live' })
    bridge.emit({ type: 'output', terminalId: 'term-1', data: 'other' })

    expect(bridge.openAgentTerminal).toHaveBeenCalledWith({
      projectId: 'project-1',
      cols: 90,
      rows: 30
    })
    expect(view.snapshots).toHaveLength(1)
    expect(view.written).toEqual(['live'])
    expect(store.getState().session?.status).toBe('running')
  })

  it('keeps the session running while hidden, and re-attaches to it when shown again', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')
    const detach = store
      .getState()
      .attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()

    store.getState().toggle('project-1')
    detach()
    store.getState().toggle('project-1')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())

    expect(bridge.closeTerminal).not.toHaveBeenCalled()
    expect(bridge.openAgentTerminal).toHaveBeenCalledTimes(2)
    expect(store.getState().session?.generation).toBe(1)
  })

  it('types and resizes into the agent session', () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')

    store.getState().write('hi\r')
    store.getState().resize(100, 40)

    expect(bridge.writes).toEqual([[AGENT, 'hi\r']])
    expect(bridge.resizeTerminal).toHaveBeenCalledWith({ terminalId: AGENT, cols: 100, rows: 40 })
  })

  it('shows an exit, and a restart re-attaches to a fresh session', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input, 'prompt'))
    await Promise.resolve()

    bridge.emit({ type: 'exited', terminalId: AGENT, exitCode: 0, signal: null })
    expect(store.getState().session).toMatchObject({ status: 'exited', exitCode: 0 })

    store.getState().restart()
    expect(store.getState().session).toMatchObject({
      status: 'starting',
      exitCode: null,
      generation: 2
    })
  })

  it('shows why the agent could not start', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())

    bridge.opens[0]?.reject(new Error('The agent runs in the active workspace only.'))
    await Promise.resolve()
    await Promise.resolve()

    expect(store.getState().session).toMatchObject({
      status: 'exited',
      error: 'The agent runs in the active workspace only.'
    })
  })

  it("starts over for another workspace, since main replaced the last one's agent", () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')

    store.getState().toggle('project-2')

    expect(store.getState().openFor).toBe('project-2')
    expect(store.getState().session).toMatchObject({
      projectId: 'project-2',
      status: 'starting',
      generation: 2
    })
  })

  it('starts over when shown again after its session ended (a workspace switch ends it)', () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().toggle('project-1')
    store.getState().toggle('project-1')

    bridge.emit({ type: 'exited', terminalId: AGENT, exitCode: null, signal: 1 })
    store.getState().toggle('project-1')

    expect(store.getState().session).toMatchObject({ status: 'starting', generation: 2 })
  })

  it('shows the panel without ever hiding it, keeping the running session', () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().show('project-1')
    store.getState().show('project-1')

    expect(store.getState().openFor).toBe('project-1')
    expect(store.getState().session).toMatchObject({ projectId: 'project-1', generation: 1 })
  })

  it('opens the panel for a prompt and types it, submitted, only once the session attached', async () => {
    const store = createAgentPanelStore(() => bridge)

    store.getState().sendPrompt('project-1', 'Review my changes')
    expect(store.getState().openFor).toBe('project-1')
    expect(store.getState().session?.attached).toBe(false)
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    expect(bridge.writes).toEqual([])

    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()

    expect(store.getState().session?.attached).toBe(true)
    expect(bridge.writes).toEqual([[AGENT, 'Review my changes\r']])
  })

  it('never sends a duplicate or partial prompt when asked twice before the session attaches', async () => {
    const store = createAgentPanelStore(() => bridge)

    store.getState().sendPrompt('project-1', 'Review my changes')
    store.getState().sendPrompt('project-1', 'Review my changes')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()

    expect(store.getState().openFor).toBe('project-1')
    expect(bridge.writes).toEqual([[AGENT, 'Review my changes\r']])
  })

  it('submits a prompt on one line, since a line break would submit only its first part', () => {
    expect(agentPromptInput('Review\n\nmy changes \r\n against main\n')).toBe(
      'Review my changes against main\r'
    )
  })

  it('sends at once to a session that is already attached', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().show('project-1')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()

    store.getState().sendPrompt('project-1', 'Create a pull request')

    expect(bridge.writes).toEqual([[AGENT, 'Create a pull request\r']])
  })

  it('waits again for a hidden panel to re-attach before sending', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().show('project-1')
    const detach = store
      .getState()
      .attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()
    store.getState().hide()
    detach()
    expect(store.getState().session?.attached).toBe(false)

    store.getState().sendPrompt('project-1', 'Review my changes')
    expect(bridge.writes).toEqual([])
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[1]?.resolve(snapshotFor(bridge.opens[1].input))
    await Promise.resolve()

    expect(bridge.writes).toEqual([[AGENT, 'Review my changes\r']])
  })

  it('drops a waiting prompt when the panel is hidden or the agent cannot start', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().sendPrompt('project-1', 'Review my changes')
    store.getState().hide()
    store.getState().show('project-1')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()
    expect(bridge.writes).toEqual([])

    store.getState().hide()
    store.getState().restart()
    store.getState().sendPrompt('project-1', 'Review my changes')
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[1]?.reject(new Error('The agent runs in the active workspace only.'))
    await Promise.resolve()
    await Promise.resolve()
    store.getState().restart()
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[2]?.resolve(snapshotFor(bridge.opens[2].input))
    await Promise.resolve()

    expect(bridge.writes).toEqual([])
  })

  it('starts a fresh agent for a prompt when the shown one has exited', async () => {
    const store = createAgentPanelStore(() => bridge)
    store.getState().show('project-1')
    bridge.emit({ type: 'exited', terminalId: AGENT, exitCode: 0, signal: null })
    expect(store.getState().session?.status).toBe('exited')

    store.getState().sendPrompt('project-1', 'Review my changes')
    expect(store.getState().session).toMatchObject({ status: 'starting', generation: 2 })
    store.getState().attach({ projectId: 'project-1', cols: 80, rows: 24 }, fakeView())
    bridge.opens[0]?.resolve(snapshotFor(bridge.opens[0].input))
    await Promise.resolve()

    expect(bridge.writes).toEqual([[AGENT, 'Review my changes\r']])
  })

  it('remembers its width across launches, within bounds, but never that it was shown', () => {
    const first = createAgentPanelStore(() => bridge)
    expect(first.getState().width).toBe(DEFAULT_AGENT_PANEL_WIDTH)
    first.getState().toggle('project-1')
    first.getState().setWidth(520)
    first.getState().setWidth(10)

    expect(localStorage.getItem(AGENT_PANEL_WIDTH_STORAGE_KEY)).toBe(String(MIN_AGENT_PANEL_WIDTH))
    first.getState().setWidth(520)
    const relaunched = createAgentPanelStore(() => bridge)
    expect(relaunched.getState()).toMatchObject({ width: 520, openFor: null, session: null })
  })
})
