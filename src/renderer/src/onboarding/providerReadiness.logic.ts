// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Maps provider snapshots to onboarding card states and the vendor commands
 * shown for install and sign-in.
 *
 * Reduced from upstream: snapshots have no enabled flag (a disabled provider
 * reports `status: "disabled"`), and the login command takes an optional
 * binary path instead of reading provider instance settings.
 */
import type { ServerProvider, ServerProviderKind } from '@shared/contracts/provider'

/** The OS of the machine that runs the agent CLIs. */
export type OnboardingPlatform = 'darwin' | 'linux' | 'windows' | 'unknown'

export type OnboardingProviderState =
  'checking' | 'disabled' | 'install' | 'signIn' | 'ready' | 'attention'

const SAFE_SHELL_BINARY_PATTERN = /^[A-Za-z0-9_./:\\-]+$/

const DEFAULT_BINARIES: Record<ServerProviderKind, string> = {
  claudeAgent: 'claude',
  codex: 'codex'
}

function quoteProviderBinary(
  binaryPath: string,
  fallback: string,
  platform: OnboardingPlatform
): string {
  if (
    SAFE_SHELL_BINARY_PATTERN.test(binaryPath) &&
    (platform === 'windows' || !binaryPath.includes('\\'))
  ) {
    return binaryPath
  }
  if (platform === 'windows') return `& '${binaryPath.replaceAll("'", "''")}'`
  if (platform === 'darwin' || platform === 'linux') {
    if (binaryPath.startsWith('~/') || binaryPath.startsWith('~\\')) {
      return `~/'${binaryPath.slice(2).replaceAll("'", `'"'"'`)}'`
    }
    return `'${binaryPath.replaceAll("'", `'"'"'`)}'`
  }
  return fallback
}

export function getOnboardingProviderState(
  provider: ServerProvider | undefined
): OnboardingProviderState {
  if (provider === undefined) return 'checking'
  if (provider.status === 'disabled') return 'disabled'
  if (!provider.installed && provider.status === 'warning' && provider.auth.status === 'unknown')
    return 'checking'
  if (!provider.installed) return 'install'
  if (provider.auth.status === 'unauthenticated') return 'signIn'
  if (provider.status === 'ready') return 'ready'
  return 'attention'
}

const PROVIDER_STATE_PRIORITY = {
  checking: 0,
  disabled: 1,
  install: 2,
  attention: 3,
  signIn: 4,
  ready: 5
} as const satisfies Record<OnboardingProviderState, number>

/** Select the most usable snapshot for each provider kind. */
export function selectOnboardingProvidersByDriver(
  providers: ReadonlyArray<ServerProvider> | null | undefined
): Map<ServerProviderKind, ServerProvider> {
  const providersByDriver = new Map<ServerProviderKind, ServerProvider>()

  for (const provider of providers ?? []) {
    const existing = providersByDriver.get(provider.provider)
    if (
      existing === undefined ||
      PROVIDER_STATE_PRIORITY[getOnboardingProviderState(provider)] >
        PROVIDER_STATE_PRIORITY[getOnboardingProviderState(existing)]
    ) {
      providersByDriver.set(provider.provider, provider)
    }
  }

  return providersByDriver
}

/**
 * Official standalone installers. Neither needs Node or npm.
 */
const NATIVE_INSTALL_COMMANDS = {
  claudeAgent: {
    windows: 'irm https://claude.ai/install.ps1 | iex',
    posix: 'curl -fsSL https://claude.ai/install.sh | bash'
  },
  codex: {
    windows: 'irm https://chatgpt.com/codex/install.ps1 | iex',
    posix: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
  }
} as const satisfies Record<ServerProviderKind, { windows: string; posix: string }>

/**
 * Install command keyed on the platform that runs the CLI. Unknown platforms
 * get the shell script, since the terminal there is a POSIX shell in practice.
 */
export function resolveOnboardingProviderInstallCommand(
  driver: ServerProviderKind,
  platform: OnboardingPlatform
): string {
  const commands = NATIVE_INSTALL_COMMANDS[driver]
  return platform === 'windows' ? commands.windows : commands.posix
}

/** Login command for the provider's binary, quoted for the platform's shell. */
export function resolveOnboardingProviderLoginCommand(
  driver: ServerProviderKind,
  platform: OnboardingPlatform,
  binaryPath: string = DEFAULT_BINARIES[driver]
): string {
  const binary = quoteProviderBinary(binaryPath, DEFAULT_BINARIES[driver], platform)
  return driver === 'claudeAgent' ? `${binary} auth login` : `${binary} login`
}
