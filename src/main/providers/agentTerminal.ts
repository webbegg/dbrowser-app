/**
 * The agent panel's shell. The renderer names a workspace and a size; main
 * checks it is the active workspace and opens its one agent session there,
 * with the Claude CLI started at the prompt. The CLI is found by name on the
 * shell's PATH, like the user would type it. The check and the open run with
 * no workspace switch in between, so a switch's teardown always ends it.
 */
import {
  CLAUDE_AGENT_TERMINAL_ID,
  type AgentTerminalOpenInput,
  type TerminalSnapshot
} from '@shared/contracts/terminal'
import type { TerminalService } from '../terminal/terminalService'

const CLAUDE_COMMAND = 'claude\r'

export interface AgentTerminalDependencies {
  readonly terminals: Pick<TerminalService, 'openAgentSession'>
  /** The active workspace service's guard: runs the open only for the active workspace. */
  readonly whileActive: <T>(projectId: string, run: () => Promise<T>) => Promise<T | null>
}

export async function openAgentTerminal(
  deps: AgentTerminalDependencies,
  input: AgentTerminalOpenInput
): Promise<TerminalSnapshot> {
  const snapshot = await deps.whileActive(input.projectId, () =>
    deps.terminals.openAgentSession({
      projectId: input.projectId,
      terminalId: CLAUDE_AGENT_TERMINAL_ID,
      command: CLAUDE_COMMAND,
      cols: input.cols,
      rows: input.rows
    })
  )
  if (snapshot === null) throw new Error('The agent runs in the active workspace only.')
  return snapshot
}
