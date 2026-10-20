import { describe, expect, it, vi } from 'vitest'

import type { TerminalSnapshot } from '@shared/contracts/terminal'
import { openProviderSetupTerminal } from './providerSetupTerminal'

const SNAPSHOT: TerminalSnapshot = {
  terminalId: 'setup-claudeAgent',
  projectId: '',
  status: 'running',
  pid: 42,
  shell: '/bin/zsh',
  history: '',
  exitCode: null,
  signal: null,
  createdAt: '2026-10-19T12:00:00.000Z'
}

describe('openProviderSetupTerminal', () => {
  it("opens the provider's setup session with the command main resolved", async () => {
    const terminals = { openSetupSession: vi.fn(async () => SNAPSHOT) }

    const snapshot = await openProviderSetupTerminal(
      terminals,
      { provider: 'claudeAgent', action: 'install', cols: 80, rows: 12 },
      'darwin'
    )
    await openProviderSetupTerminal(
      terminals,
      { provider: 'codex', action: 'login', cols: 90, rows: 14 },
      'win32'
    )

    expect(snapshot).toBe(SNAPSHOT)
    expect(terminals.openSetupSession.mock.calls).toEqual([
      [
        {
          terminalId: 'setup-claudeAgent',
          command: 'curl -fsSL https://claude.ai/install.sh | bash',
          cols: 80,
          rows: 12
        }
      ],
      [{ terminalId: 'setup-codex', command: 'codex login', cols: 90, rows: 14 }]
    ])
  })
})
