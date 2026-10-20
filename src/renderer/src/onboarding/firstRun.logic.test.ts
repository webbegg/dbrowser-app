import { describe, expect, it } from 'vitest'

import { resolveFirstRunDecision, shouldRedirectToWelcome } from './firstRun.logic'

describe('resolveFirstRunDecision', () => {
  it('waits while settings are loading', () => {
    expect(resolveFirstRunDecision({ status: 'pending', onboardingCompletedAt: null })).toBe(
      'pending'
    )
  })

  it('reports a settings read failure', () => {
    expect(resolveFirstRunDecision({ status: 'failed', onboardingCompletedAt: null })).toBe(
      'failed'
    )
  })

  it('opens the wizard when onboarding was never completed', () => {
    expect(resolveFirstRunDecision({ status: 'ready', onboardingCompletedAt: null })).toBe('wizard')
  })

  it('opens the app once onboarding is complete', () => {
    expect(
      resolveFirstRunDecision({
        status: 'ready',
        onboardingCompletedAt: '2026-10-14T10:00:00.000Z'
      })
    ).toBe('app')
  })
})

describe('shouldRedirectToWelcome', () => {
  it('redirects the wizard decision away from other routes', () => {
    expect(shouldRedirectToWelcome('wizard', '/')).toBe(true)
    expect(shouldRedirectToWelcome('wizard', '/settings')).toBe(true)
  })

  it('stays put on the welcome route or outside the wizard decision', () => {
    expect(shouldRedirectToWelcome('wizard', '/welcome')).toBe(false)
    expect(shouldRedirectToWelcome('app', '/')).toBe(false)
    expect(shouldRedirectToWelcome('pending', '/')).toBe(false)
  })
})
