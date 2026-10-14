import { describe, expect, it } from 'vitest'

import { oklchToHex } from '@shared/theme/oklch'
import { DEFAULT_DARK_CANVAS_HEX, PLUM_THEME } from '@shared/theme/themePalettes'

import {
  getMainWindowChromeOptions,
  getWindowAppearance,
  getWindowBackgroundColor,
  getWindowTitleBarOptions,
  MACOS_WORKSPACE_TOPBAR_HEIGHT,
  TITLEBAR_HEIGHT
} from './windowChrome'

const plumDark = PLUM_THEME.variants?.dark
const lightCanvasHex = oklchToHex(PLUM_THEME.colors.canvas)
const lightTextHex = oklchToHex(PLUM_THEME.colors.text)
const darkTextHex = oklchToHex(plumDark?.text ?? '')

describe('getWindowBackgroundColor', () => {
  it('paints the plum canvas for the native appearance', () => {
    expect(getWindowBackgroundColor(true)).toBe(DEFAULT_DARK_CANVAS_HEX)
    expect(getWindowBackgroundColor(false)).toBe(lightCanvasHex)
    expect(lightCanvasHex).toMatch(/^#[0-9a-f]{6}$/)
    expect(lightCanvasHex).not.toBe(DEFAULT_DARK_CANVAS_HEX)
  })
})

describe('getWindowTitleBarOptions', () => {
  it('centers the macOS traffic lights in the 52px workspace topbar', () => {
    expect(MACOS_WORKSPACE_TOPBAR_HEIGHT).toBe(52)
    expect(getWindowTitleBarOptions(true, 'darwin')).toEqual({
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 19 }
    })
  })

  it('draws a 40px overlay with palette symbol colors on Windows and Linux', () => {
    expect(TITLEBAR_HEIGHT).toBe(40)
    for (const platform of ['win32', 'linux'] as const) {
      expect(getWindowTitleBarOptions(true, platform)).toEqual({
        titleBarStyle: 'hidden',
        titleBarOverlay: { color: '#01000000', height: 40, symbolColor: darkTextHex }
      })
      expect(getWindowTitleBarOptions(false, platform)).toEqual({
        titleBarStyle: 'hidden',
        titleBarOverlay: { color: '#01000000', height: 40, symbolColor: lightTextHex }
      })
    }
  })
})

describe('getWindowAppearance', () => {
  it('returns the background and overlay to apply when the native theme changes', () => {
    expect(getWindowAppearance(false, 'win32')).toEqual({
      backgroundColor: lightCanvasHex,
      titleBarOverlay: { color: '#01000000', height: 40, symbolColor: lightTextHex }
    })
    expect(getWindowAppearance(true, 'darwin')).toEqual({
      backgroundColor: DEFAULT_DARK_CANVAS_HEX,
      titleBarOverlay: null
    })
  })
})

describe('getMainWindowChromeOptions', () => {
  it('sizes, titles and colors the main window', () => {
    expect(getMainWindowChromeOptions(true, 'darwin')).toEqual({
      width: 1100,
      height: 780,
      minWidth: 840,
      minHeight: 620,
      show: false,
      autoHideMenuBar: true,
      title: 'dbrowser',
      backgroundColor: DEFAULT_DARK_CANVAS_HEX,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 19 }
    })
  })
})
