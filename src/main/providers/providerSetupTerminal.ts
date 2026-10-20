/**
 * Onboarding's install and sign-in shells. The renderer names a provider and
 * an action; main resolves the vendor command for this machine and opens the
 * provider's one setup session with it typed at the prompt (not run).
 */
import { resolveProviderSetupCommand } from '@shared/contracts/provider'
import {
  setupTerminalId,
  type SetupTerminalOpenInput,
  type TerminalSnapshot
} from '@shared/contracts/terminal'
import type { TerminalService } from '../terminal/terminalService'

export function openProviderSetupTerminal(
  terminals: Pick<TerminalService, 'openSetupSession'>,
  input: SetupTerminalOpenInput,
  platform: NodeJS.Platform = process.platform
): Promise<TerminalSnapshot> {
  return terminals.openSetupSession({
    terminalId: setupTerminalId(input.provider),
    command: resolveProviderSetupCommand(input.provider, input.action, platform),
    cols: input.cols,
    rows: input.rows
  })
}
