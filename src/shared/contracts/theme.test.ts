import { describe, expect, it } from 'vitest'

import { IPC_CHANNELS, isThemeSource } from './ipc'

describe('theme source contract', () => {
  it('exposes the native theme channel', () => {
    expect(IPC_CHANNELS.setThemeSource).toBe('desktop:set-theme-source')
  })

  it('accepts only the native theme sources', () => {
    expect(isThemeSource('system')).toBe(true)
    expect(isThemeSource('light')).toBe(true)
    expect(isThemeSource('dark')).toBe(true)
    expect(isThemeSource('plum')).toBe(false)
    expect(isThemeSource(undefined)).toBe(false)
  })
})
