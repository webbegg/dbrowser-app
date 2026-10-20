import { describe, expect, it } from 'vitest'

import { oklchToHex } from './oklch'
import {
  BUILT_IN_THEMES,
  BUILT_IN_THEME_IDS,
  DEFAULT_DARK_CANVAS_HEX,
  DEFAULT_THEME,
  DEFAULT_THEME_ID,
  THEME_COLOR_ROLES,
  getBuiltInTheme,
  getThemeColorsForAppearance
} from './themePalettes'

describe('built-in theme palettes', () => {
  it('defaults to the plum palette', () => {
    expect(DEFAULT_THEME_ID).toBe('plum')
    expect(DEFAULT_THEME.id).toBe(DEFAULT_THEME_ID)
    expect(DEFAULT_THEME.label).toBe('Plum')
  })

  it('lists every built-in id exactly once, in library order', () => {
    expect(BUILT_IN_THEMES.map((theme) => theme.id)).toEqual([...BUILT_IN_THEME_IDS])
  })

  it('renders every built-in in both appearances with every role', () => {
    for (const theme of BUILT_IN_THEMES) {
      for (const appearance of ['light', 'dark'] as const) {
        const colors = getThemeColorsForAppearance(theme, appearance)
        expect(colors, `${theme.id} ${appearance}`).not.toBeNull()
        expect(Object.keys(colors ?? {}).sort()).toEqual([...THEME_COLOR_ROLES].sort())
      }
    }
  })

  it('never presents a third-party product name as a theme label', () => {
    for (const theme of BUILT_IN_THEMES) {
      expect(theme.label).not.toMatch(/t3/i)
      expect(theme.id).not.toMatch(/t3/i)
    }
  })

  it('resolves known ids and rejects unknown ones', () => {
    expect(getBuiltInTheme('grove')?.label).toBe('Grove')
    expect(getBuiltInTheme('t3-chat')).toBeNull()
    expect(getBuiltInTheme('')).toBeNull()
  })

  it('keeps the native window background in sync with the default dark canvas', () => {
    const canvas = getThemeColorsForAppearance(DEFAULT_THEME, 'dark')?.canvas
    expect(canvas).toBe('oklch(0.22813 0.020366 307.469)')
    expect(oklchToHex(canvas ?? '')).toBe(DEFAULT_DARK_CANVAS_HEX)
    expect(DEFAULT_DARK_CANVAS_HEX).toBe('#1f1a24')
  })
})
