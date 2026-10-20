/**
 * First-run decision. dbrowser is greenfield, so unlike upstream there is no
 * fresh-workspace heuristic: once settings load, a `null`
 * `onboardingCompletedAt` means the welcome wizard.
 */
export type FirstRunDecision = 'pending' | 'failed' | 'wizard' | 'app'

export type SettingsHydrationStatus = 'pending' | 'ready' | 'failed'

export const WELCOME_PATH = '/welcome'

export function resolveFirstRunDecision(input: {
  readonly status: SettingsHydrationStatus
  readonly onboardingCompletedAt: string | null | undefined
}): FirstRunDecision {
  if (input.status === 'pending') return 'pending'
  if (input.status === 'failed') return 'failed'
  return input.onboardingCompletedAt ? 'app' : 'wizard'
}

/** Visiting `/welcome` with onboarding complete stays there, so setup can be re-run. */
export function shouldRedirectToWelcome(decision: FirstRunDecision, pathname: string): boolean {
  return decision === 'wizard' && pathname !== WELCOME_PATH
}
