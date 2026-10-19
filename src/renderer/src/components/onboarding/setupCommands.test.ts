import { describe, expect, it } from 'vitest'

import { SERVER_PROVIDER_KINDS, resolveProviderSetupCommand } from '@shared/contracts/provider'
import {
  resolveOnboardingProviderInstallCommand,
  resolveOnboardingProviderLoginCommand
} from '@renderer/onboarding/providerReadiness.logic'
import { toOnboardingPlatform } from '@renderer/onboarding/onboardingPlatform'

// The setup shell types what main resolves; it must stay what the wizard has
// always shown for the same machine.
describe('provider setup commands', () => {
  for (const provider of SERVER_PROVIDER_KINDS) {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      it(`match the wizard for ${provider} on ${platform}`, () => {
        const shown = toOnboardingPlatform(platform)
        expect(resolveProviderSetupCommand(provider, 'install', platform)).toBe(
          resolveOnboardingProviderInstallCommand(provider, shown)
        )
        expect(resolveProviderSetupCommand(provider, 'login', platform)).toBe(
          resolveOnboardingProviderLoginCommand(provider, shown)
        )
      })
    }
  }
})
