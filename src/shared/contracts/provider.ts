// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Provider (coding-agent harness) snapshot shared by the main process and the
 * renderer.
 *
 * Reduced from the upstream `ServerProvider` contract: one built-in instance
 * per driver, so there is no instance id or enabled flag, and models, slash
 * commands, skills, usage limits and advisories are not part of phase 1. The
 * auth block carries a display label only; account emails never leave the
 * main process.
 */

export const SERVER_PROVIDER_KINDS = ['claudeAgent', 'codex'] as const
export type ServerProviderKind = (typeof SERVER_PROVIDER_KINDS)[number]

export type ServerProviderState = 'ready' | 'warning' | 'error' | 'disabled'

export type ServerProviderAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown'

export interface ServerProviderAuth {
  readonly status: ServerProviderAuthStatus
  /** Display label such as a subscription plan; never an email or token. */
  readonly label?: string
}

export interface ServerProvider {
  readonly provider: ServerProviderKind
  readonly displayName: string
  readonly installed: boolean
  readonly version: string | null
  readonly status: ServerProviderState
  readonly auth: ServerProviderAuth
  readonly message: string | null
  /** ISO timestamp of the probe that produced this snapshot. */
  readonly checkedAt: string
}

/** Re-probes one provider (after its setup shell closed). */
export interface ProviderRefreshInput {
  readonly provider: ServerProviderKind
}

export function decodeProviderRefreshInput(value: unknown): ProviderRefreshInput | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { provider } = value as Record<string, unknown>
  return (SERVER_PROVIDER_KINDS as readonly unknown[]).includes(provider)
    ? { provider: provider as ServerProviderKind }
    : null
}

/**
 * The official standalone installers (neither needs Node or npm), the same
 * commands the onboarding wizard has always shown: PowerShell on Windows, a
 * shell script everywhere else.
 */
const PROVIDER_INSTALL_COMMANDS = {
  claudeAgent: {
    windows: 'irm https://claude.ai/install.ps1 | iex',
    posix: 'curl -fsSL https://claude.ai/install.sh | bash'
  },
  codex: {
    windows: 'irm https://chatgpt.com/codex/install.ps1 | iex',
    posix: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
  }
} as const satisfies Record<ServerProviderKind, { windows: string; posix: string }>

/** Sign-in with each CLI's default binary name. */
const PROVIDER_LOGIN_COMMANDS = {
  claudeAgent: 'claude auth login',
  codex: 'codex login'
} as const satisfies Record<ServerProviderKind, string>

/**
 * The command a setup shell types for `action`, keyed on the Node platform
 * of the machine that runs the CLI. Only main uses it to type into a shell;
 * nothing a renderer sends ends up in the command.
 */
export function resolveProviderSetupCommand(
  provider: ServerProviderKind,
  action: 'install' | 'login',
  /** `process.platform`, e.g. `darwin` or `win32`. */
  platform: string
): string {
  if (action === 'login') return PROVIDER_LOGIN_COMMANDS[provider]
  const commands = PROVIDER_INSTALL_COMMANDS[provider]
  return platform === 'win32' ? commands.windows : commands.posix
}
