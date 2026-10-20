// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

import { BUILT_IN_THEMES, THEME_COLOR_ROLES } from '@shared/theme/themePalettes'

import {
  DEFAULT_APPEARANCE_MODE,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  applyThemePalette,
  getThemeColorVariable,
  parseAppearanceMode,
  parseThemePreference,
  resolveThemeAppearance
} from './themePalette'

describe('theme preference parsing', () => {
  it('stores preferences under dbrowser-owned keys', () => {
    expect(THEME_STORAGE_KEY).toBe('dbrowser:theme')
    expect(THEME_APPEARANCE_MODE_STORAGE_KEY).toBe('dbrowser:theme-appearance-mode')
  })

  it('falls back to the plum theme for missing or unknown ids', () => {
    expect(parseThemePreference(null)).toBe('plum')
    expect(parseThemePreference('t3-chat')).toBe('plum')
    expect(parseThemePreference('grove')).toBe('grove')
  })

  it('defaults to dark and accepts only system, light or dark', () => {
    expect(DEFAULT_APPEARANCE_MODE).toBe('dark')
    expect(parseAppearanceMode(null)).toBe('dark')
    expect(parseAppearanceMode('sepia')).toBe('dark')
    expect(parseAppearanceMode('system')).toBe('system')
    expect(parseAppearanceMode('light')).toBe('light')
  })

  it('resolves system mode from the OS preference', () => {
    expect(resolveThemeAppearance('system', true)).toBe('dark')
    expect(resolveThemeAppearance('system', false)).toBe('light')
    expect(resolveThemeAppearance('light', true)).toBe('light')
    expect(resolveThemeAppearance('dark', false)).toBe('dark')
  })
})

describe('applyThemePalette', () => {
  it('marks the document with the theme id and writes every role variable', () => {
    const root = document.createElement('html')
    applyThemePalette('iris', 'dark', root)

    const iris = BUILT_IN_THEMES.find((theme) => theme.id === 'iris')
    expect(root.dataset.themeId).toBe('iris')
    for (const role of THEME_COLOR_ROLES) {
      expect(root.style.getPropertyValue(getThemeColorVariable(role))).toBe(
        iris?.variants?.dark?.[role]
      )
    }
  })

  it('maps role names onto app-theme custom properties', () => {
    expect(getThemeColorVariable('canvas')).toBe('--app-theme-canvas')
    expect(getThemeColorVariable('terminalSelection')).toBe(
      '--app-theme-terminal-selection-background'
    )
  })
})
