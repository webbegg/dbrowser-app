import { describe, expect, it, vi } from 'vitest'

import type { TerminalSnapshot } from '@shared/contracts/terminal'
import { openAgentTerminal, type AgentTerminalDependencies } from './agentTerminal'

const SNAPSHOT: TerminalSnapshot = {
  terminalId: 'agent-claude',
  projectId: 'project-1',
  status: 'running',
  pid: 42,
  shell: '/bin/zsh',
  history: '',
  exitCode: null,
  signal: null,
  createdAt: '2026-10-31T12:00:00.000Z'
}

/** Runs the open only for `active`, like the active workspace service. */
function activeIs(active: string | null): AgentTerminalDependencies['whileActive'] {
  return async (projectId, run) => (projectId === active ? run() : null)
}

describe('openAgentTerminal', () => {
  it("opens Claude in the active workspace's agent session with the command main chose", async () => {
    const terminals = { openAgentSession: vi.fn(async () => SNAPSHOT) }

    const snapshot = await openAgentTerminal(
      { terminals, whileActive: activeIs('project-1') },
      { projectId: 'project-1', cols: 80, rows: 24 }
    )

    expect(snapshot).toBe(SNAPSHOT)
    expect(terminals.openAgentSession).toHaveBeenCalledWith({
      projectId: 'project-1',
      terminalId: 'agent-claude',
      command: 'claude\r',
      cols: 80,
      rows: 24
    })
  })

  it('opens the session inside the active workspace guard, with no switch meanwhile', async () => {
    const order: string[] = []
    const terminals = {
      openAgentSession: vi.fn(async () => {
        order.push('open')
        return SNAPSHOT
      })
    }
    const whileActive: AgentTerminalDependencies['whileActive'] = async (projectId, run) => {
      order.push(`guard:${projectId}`)
      const result = await run()
      order.push('guard released')
      return result
    }

    await openAgentTerminal(
      { terminals, whileActive },
      { projectId: 'project-1', cols: 80, rows: 24 }
    )

    expect(order).toEqual(['guard:project-1', 'open', 'guard released'])
  })

  it('refuses a workspace that is not the active one, starting nothing', async () => {
    const terminals = { openAgentSession: vi.fn(async () => SNAPSHOT) }

    for (const active of ['project-2', null]) {
      await expect(
        openAgentTerminal(
          { terminals, whileActive: activeIs(active) },
          { projectId: 'project-1', cols: 80, rows: 24 }
        )
      ).rejects.toThrow('The agent runs in the active workspace only.')
    }
    expect(terminals.openAgentSession).not.toHaveBeenCalled()
  })
})
