import type { OnboardingPlatform } from './providerReadiness.logic'

/** Maps the Node platform reported by the main process to the install/login shell family. */
export function toOnboardingPlatform(platform: string | undefined): OnboardingPlatform {
  if (platform === 'darwin' || platform === 'linux') return platform
  if (platform === 'win32') return 'windows'
  return 'unknown'
}
