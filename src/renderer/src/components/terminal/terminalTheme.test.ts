import { describe, expect, it } from 'vitest'

import {
  getBuiltInTheme,
  getThemeColorsForAppearance,
  STANDARD_DARK_THEME_COLORS,
  STANDARD_LIGHT_THEME_COLORS
} from '@shared/theme/themePalettes'
import { buildTerminalTheme, resolveTerminalTheme, toTerminalColor } from './terminalTheme'

const HEX = /^#[0-9a-f]{6}$/

describe('toTerminalColor', () => {
  it('passes hex colors through', () => {
    expect(toTerminalColor('#0a0a0a', '#ffffff')).toBe('#0a0a0a')
  })

  it('converts oklch colors to hex, which xterm parses without a canvas', () => {
    expect(toTerminalColor('oklch(0 0 0)', '#ffffff')).toBe('#000000')
    expect(toTerminalColor('oklch(1 0 0)', '#000000')).toBe('#ffffff')
  })

  it('falls back for a color it cannot read', () => {
    expect(toTerminalColor('var(--nope)', '#123456')).toBe('#123456')
  })
})

describe('buildTerminalTheme', () => {
  it("maps the palette's terminal roles", () => {
    const theme = buildTerminalTheme(STANDARD_DARK_THEME_COLORS, 'dark')

    expect(theme).toMatchObject({
      background: '#0a0a0a',
      foreground: '#f5f5f5',
      cursor: '#b4cbff',
      cursorAccent: '#0a0a0a',
      selectionBackground: '#343a47',
      scrollbarSliderBackground: '#222222',
      scrollbarSliderHoverBackground: '#363636',
      scrollbarSliderActiveBackground: '#363636'
    })
  })

  it('uses ANSI colors that suit the appearance', () => {
    const dark = buildTerminalTheme(STANDARD_DARK_THEME_COLORS, 'dark')
    const light = buildTerminalTheme(STANDARD_LIGHT_THEME_COLORS, 'light')

    expect(dark.green).toBe('#0dbc79')
    expect(light.green).toBe('#107c10')
    expect(dark.brightWhite).not.toBe(light.brightWhite)
  })

  it('falls back to defaults for the appearance without a palette', () => {
    expect(buildTerminalTheme(null, 'dark')).toMatchObject({
      background: STANDARD_DARK_THEME_COLORS.terminalBackground,
      foreground: STANDARD_DARK_THEME_COLORS.terminalForeground
    })
  })
})

describe('resolveTerminalTheme', () => {
  it('gives hex colors for every built-in palette and appearance', () => {
    for (const id of ['plum', 'grove', 'ocean', 'ember', 'iris']) {
      for (const appearance of ['light', 'dark'] as const) {
        const theme = resolveTerminalTheme(id, appearance)
        const palette = getBuiltInTheme(id)

        expect(palette && getThemeColorsForAppearance(palette, appearance)).not.toBeNull()
        for (const value of Object.values(theme)) expect(value).toMatch(HEX)
      }
    }
  })

  it('uses the standard colors for an unknown palette id', () => {
    expect(resolveTerminalTheme('missing', 'light').background).toBe(
      STANDARD_LIGHT_THEME_COLORS.terminalBackground
    )
  })
})
