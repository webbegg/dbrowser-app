import { describe, expect, it } from 'vitest'

import { DEFAULT_CLIENT_SETTINGS, decodeClientSettings } from './settings'

describe('decodeClientSettings', () => {
  it('defaults to a fresh install in the dark appearance', () => {
    expect(DEFAULT_CLIENT_SETTINGS).toEqual({ onboardingCompletedAt: null, appearanceMode: 'dark' })
  })

  it.each([undefined, null, 'text', 42, []])('returns the defaults for %j', (raw) => {
    expect(decodeClientSettings(raw)).toEqual(DEFAULT_CLIENT_SETTINGS)
  })

  it('keeps valid fields', () => {
    expect(
      decodeClientSettings({
        onboardingCompletedAt: '2026-10-14T10:00:00.000Z',
        appearanceMode: 'system'
      })
    ).toEqual({ onboardingCompletedAt: '2026-10-14T10:00:00.000Z', appearanceMode: 'system' })
  })

  it('replaces invalid fields with their defaults', () => {
    expect(decodeClientSettings({ onboardingCompletedAt: '', appearanceMode: 'plum' })).toEqual(
      DEFAULT_CLIENT_SETTINGS
    )
  })
})
