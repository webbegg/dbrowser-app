import { describe, expect, it, vi } from 'vitest'

import type { TerminalSnapshot } from '@shared/contracts/terminal'
import { openAgentTerminal } from './agentTerminal'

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

describe('openAgentTerminal', () => {
  it("opens Claude in the active workspace's agent session with the command main chose", async () => {
    const terminals = { openAgentSession: vi.fn(async () => SNAPSHOT) }

    const snapshot = await openAgentTerminal(
      { terminals, activeProjectId: async () => 'project-1' },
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

  it('refuses a workspace that is not the active one, starting nothing', async () => {
    const terminals = { openAgentSession: vi.fn(async () => SNAPSHOT) }

    for (const active of ['project-2', null]) {
      await expect(
        openAgentTerminal(
          { terminals, activeProjectId: async () => active },
          { projectId: 'project-1', cols: 80, rows: 24 }
        )
      ).rejects.toThrow('The agent runs in the active workspace only.')
    }
    expect(terminals.openAgentSession).not.toHaveBeenCalled()
  })
})
