// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Maps provider snapshots to onboarding card states.
 *
 * Reduced from upstream: snapshots have no enabled flag (a disabled provider
 * reports `status: "disabled"`). The install and sign-in commands live in
 * the shared contract (`resolveProviderSetupCommand`), where main resolves
 * them for the setup terminal.
 */
import type { ServerProvider, ServerProviderKind } from '@shared/contracts/provider'

export type OnboardingProviderState =
  'checking' | 'disabled' | 'install' | 'signIn' | 'ready' | 'attention'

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
