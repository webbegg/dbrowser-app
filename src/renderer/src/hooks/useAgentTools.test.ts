import { describe, expect, it, vi, type Mock } from 'vitest'

import type { DesktopBridge } from '@shared/contracts'

import type { McpAgentRegistration, McpServerStatus } from '@shared/contracts/mcp'
import { createAgentToolsStore } from './useAgentTools'

const RUNNING: McpServerStatus = { state: 'running', url: 'http://127.0.0.1:1/mcp', port: 1 }
const AGENTS: McpAgentRegistration[] = [
  { agent: 'claude', state: 'not-registered' },
  { agent: 'codex', state: 'not-detected' }
]

type FakeBridge = {
  readonly [
    K in
      | 'getMcpServerStatus'
      | 'getMcpAgentRegistrations'
      | 'regenerateMcpToken'
      | 'applyMcpAgentAction'
  ]: Mock<DesktopBridge[K]>
}

function bridge(): FakeBridge {
  return {
    getMcpServerStatus: vi.fn(async () => RUNNING),
    getMcpAgentRegistrations: vi.fn(async () => AGENTS),
    regenerateMcpToken: vi.fn(async () => RUNNING),
    applyMcpAgentAction: vi.fn(async () => ({
      ok: true,
      registration: { agent: 'claude', state: 'registered' as const }
    }))
  }
}

describe('createAgentToolsStore', () => {
  it('reads the server status and the registrations', async () => {
    const fake = bridge()
    const store = createAgentToolsStore(() => fake)
    await store.getState().refresh()
    expect(store.getState()).toMatchObject({ server: RUNNING, agents: AGENTS, checking: false })
  })

  it('applies an action and keeps the returned registration', async () => {
    const fake = bridge()
    const store = createAgentToolsStore(() => fake)
    await store.getState().refresh()
    const result = await store.getState().apply('claude', 'register')
    expect(fake.applyMcpAgentAction).toHaveBeenCalledWith({ agent: 'claude', action: 'register' })
    expect(result.ok).toBe(true)
    expect(store.getState().agents?.[0]).toEqual({ agent: 'claude', state: 'registered' })
    expect(store.getState().busy).toBeNull()
  })

  it('regenerates the token and reads the registrations again', async () => {
    const fake = bridge()
    const store = createAgentToolsStore(() => fake)
    await store.getState().regenerateToken()
    expect(fake.regenerateMcpToken).toHaveBeenCalledTimes(1)
    expect(fake.getMcpAgentRegistrations).toHaveBeenCalledTimes(1)
  })

  it('reports an error outside the desktop app', async () => {
    const store = createAgentToolsStore(() => undefined)
    await store.getState().refresh()
    expect(store.getState().error).toMatch(/desktop app/)
    await expect(store.getState().apply('codex', 'remove')).rejects.toThrow(/desktop app/)
  })
})
