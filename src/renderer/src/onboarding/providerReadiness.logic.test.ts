// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Ported from upstream `apps/web/src/onboarding/providerReadiness.logic.test.ts`.
 * Fixtures use the reduced `ServerProvider` snapshot (no instance id, enabled
 * flag, models or skills). The install and sign-in commands moved to the
 * shared contract (`resolveProviderSetupCommand`), tested there.
 */
import { describe, expect, it } from 'vitest'

import type { ServerProvider } from '@shared/contracts/provider'
import {
  getOnboardingProviderState,
  selectOnboardingProvidersByDriver
} from './providerReadiness.logic'

const readyCodex: ServerProvider = {
  provider: 'codex',
  displayName: 'Codex',
  installed: true,
  version: '1.0.0',
  status: 'ready',
  auth: { status: 'unknown' },
  message: null,
  checkedAt: '2026-08-23T00:00:00.000Z'
}

describe('getOnboardingProviderState', () => {
  it('treats an enabled Codex provider with ready status and unknown authentication as ready', () => {
    expect(getOnboardingProviderState(readyCodex)).toBe('ready')
  })

  it('treats authenticated providers as ready only when their provider status is ready', () => {
    expect(getOnboardingProviderState({ ...readyCodex, auth: { status: 'authenticated' } })).toBe(
      'ready'
    )
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        auth: { status: 'authenticated' },
        status: 'error'
      })
    ).toBe('attention')
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        auth: { status: 'authenticated' },
        status: 'warning'
      })
    ).toBe('attention')
  })

  it('offers sign-in only when the provider reports an authentication failure', () => {
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        status: 'error',
        auth: { status: 'unauthenticated' }
      })
    ).toBe('signIn')
    expect(getOnboardingProviderState({ ...readyCodex, status: 'error' })).toBe('attention')
    expect(getOnboardingProviderState({ ...readyCodex, status: 'warning' })).toBe('attention')
  })

  it('does not offer installation or sign-in for disabled providers', () => {
    expect(
      getOnboardingProviderState({ ...readyCodex, status: 'disabled', installed: false })
    ).toBe('disabled')
    expect(getOnboardingProviderState({ ...readyCodex, status: 'disabled' })).toBe('disabled')
  })

  it('offers installation only when an enabled provider is missing', () => {
    expect(getOnboardingProviderState({ ...readyCodex, installed: false, status: 'error' })).toBe(
      'install'
    )
  })

  it('keeps checking while a missing provider has only a pending warning', () => {
    expect(
      getOnboardingProviderState({
        ...readyCodex,
        installed: false,
        status: 'warning',
        auth: { status: 'unknown' }
      })
    ).toBe('checking')
  })

  it('waits for a provider snapshot before offering an action', () => {
    expect(getOnboardingProviderState(undefined)).toBe('checking')
  })
})

describe('selectOnboardingProvidersByDriver', () => {
  it('prefers a ready snapshot with unknown authentication to an unauthenticated one', () => {
    const signedOutCodex: ServerProvider = {
      ...readyCodex,
      status: 'error',
      auth: { status: 'unauthenticated' }
    }

    expect(selectOnboardingProvidersByDriver([signedOutCodex, readyCodex]).get('codex')).toBe(
      readyCodex
    )
  })

  it('prefers a provider with an actionable sign-in over a failed provider', () => {
    const failedCodex: ServerProvider = { ...readyCodex, status: 'error' }
    const signedOutCodex: ServerProvider = {
      ...readyCodex,
      status: 'error',
      auth: { status: 'unauthenticated' }
    }

    expect(selectOnboardingProvidersByDriver([failedCodex, signedOutCodex]).get('codex')).toBe(
      signedOutCodex
    )
  })

  it('prefers installed providers over missing or disabled snapshots', () => {
    const disabledCodex: ServerProvider = { ...readyCodex, status: 'disabled' }
    const missingCodex: ServerProvider = { ...readyCodex, installed: false, status: 'error' }

    expect(
      selectOnboardingProvidersByDriver([disabledCodex, missingCodex, readyCodex]).get('codex')
    ).toBe(readyCodex)
  })

  it('handles provider snapshots that have not arrived', () => {
    expect(selectOnboardingProvidersByDriver(undefined).size).toBe(0)
  })

  it('keys snapshots by provider kind', () => {
    const claude: ServerProvider = { ...readyCodex, provider: 'claudeAgent' }
    const byDriver = selectOnboardingProvidersByDriver([readyCodex, claude])
    expect(byDriver.get('codex')).toBe(readyCodex)
    expect(byDriver.get('claudeAgent')).toBe(claude)
  })
})
