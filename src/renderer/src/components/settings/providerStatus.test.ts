// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Ported from upstream `apps/web/src/components/settings/providerStatus.test.ts`.
 * The version-advisory cases are dropped with the advisory presentation.
 */
import { describe, expect, it } from 'vitest'

import type { ServerProvider } from '@shared/contracts/provider'
import { getProviderSummary, getProviderVersionLabel } from './providerStatus'

const provider: ServerProvider = {
  provider: 'codex',
  displayName: 'Codex',
  installed: true,
  version: '1.0.0',
  status: 'ready',
  auth: { status: 'authenticated', label: 'ChatGPT' },
  message: null,
  checkedAt: '2026-08-23T00:00:00.000Z'
}

describe('getProviderSummary', () => {
  it('waits for a snapshot before reporting a state', () => {
    expect(getProviderSummary(undefined).headline).toBe('Checking provider status')
  })

  it('reports ready providers with unknown authentication as available', () => {
    expect(getProviderSummary({ ...provider, auth: { status: 'unknown' } })).toEqual({
      headline: 'Available',
      detail: null
    })
  })

  it('reports an authenticated provider with its account label', () => {
    expect(getProviderSummary(provider)).toEqual({
      headline: 'Authenticated · ChatGPT',
      detail: null
    })
  })

  it('reports a missing CLI as not found on PATH', () => {
    expect(getProviderSummary({ ...provider, installed: false, status: 'error' })).toEqual({
      headline: 'Not found',
      detail: 'CLI not detected on PATH.'
    })
  })

  it('does not hide a provider error behind a previous authenticated state', () => {
    expect(
      getProviderSummary({
        ...provider,
        status: 'error',
        message: 'The provider process failed to start.'
      })
    ).toEqual({
      headline: 'Unavailable',
      detail: 'The provider process failed to start.'
    })
  })

  it('does not hide a provider warning behind an authenticated state', () => {
    expect(
      getProviderSummary({
        ...provider,
        status: 'warning',
        message: 'The provider version is unsupported.'
      })
    ).toEqual({
      headline: 'Needs attention',
      detail: 'The provider version is unsupported.'
    })
  })

  it('keeps authentication failures actionable when their provider status is error', () => {
    expect(
      getProviderSummary({
        ...provider,
        status: 'error',
        auth: { status: 'unauthenticated' },
        message: 'Run codex login.'
      })
    ).toEqual({
      headline: 'Not authenticated',
      detail: 'Run codex login.'
    })
  })

  it('treats a disabled provider status as disabled', () => {
    expect(getProviderSummary({ ...provider, status: 'disabled' }).headline).toBe('Disabled')
  })

  it('surfaces an authentication label on a sign-in failure', () => {
    expect(
      getProviderSummary({
        ...provider,
        status: 'error',
        auth: { status: 'unauthenticated', label: 'Company login' },
        message: 'Complete this authentication method.'
      })
    ).toEqual({
      headline: 'Not authenticated · Company login',
      detail: 'Complete this authentication method.'
    })
  })
})

describe('getProviderVersionLabel', () => {
  it('prefixes bare versions with v', () => {
    expect(getProviderVersionLabel('2.1.299')).toBe('v2.1.299')
  })

  it('keeps other tags as they are', () => {
    expect(getProviderVersionLabel('nightly')).toBe('nightly')
  })

  it('returns null without a version', () => {
    expect(getProviderVersionLabel(null)).toBeNull()
  })
})
