// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Main window chrome: size, title bar and native background colors.
 *
 * macOS hides the title bar and centers the traffic lights in the renderer's
 * 52px workspace topbar; Windows and Linux draw a 40px window-controls overlay
 * over the page. Colors come from the default Plum palette, picked by the
 * native light/dark appearance, so the window never flashes a foreign color
 * before the renderer paints.
 */
import type { BrowserWindowConstructorOptions, TitleBarOverlayOptions } from 'electron'

import { oklchToHex } from '@shared/theme/oklch'
import {
  DEFAULT_DARK_CANVAS_HEX,
  DEFAULT_THEME,
  getThemeColorsForAppearance
} from '@shared/theme/themePalettes'

export const TITLEBAR_HEIGHT = 40
// Matches --workspace-topbar-height in the renderer's index.css. Native macOS
// buttons are 14 points tall.
export const MACOS_WORKSPACE_TOPBAR_HEIGHT = 52
const MACOS_WINDOW_BUTTON_RADIUS = 7
// A fully transparent overlay (#00000000) does not paint correctly on Linux.
const TITLEBAR_OVERLAY_COLOR = '#01000000'
const FALLBACK_LIGHT_CANVAS_HEX = '#ffffff'
const FALLBACK_LIGHT_SYMBOL_COLOR = '#1f2937'
const FALLBACK_DARK_SYMBOL_COLOR = '#f8fafc'

const MAIN_WINDOW_SIZE = { width: 1100, height: 780 } as const
const MAIN_WINDOW_MIN_SIZE = { minWidth: 840, minHeight: 620 } as const

export type WindowTitleBarOptions = Pick<
  BrowserWindowConstructorOptions,
  'titleBarStyle' | 'trafficLightPosition' | 'titleBarOverlay'
>

function paletteHex(
  shouldUseDarkColors: boolean,
  role: 'canvas' | 'text',
  fallback: string
): string {
  const colors = getThemeColorsForAppearance(DEFAULT_THEME, shouldUseDarkColors ? 'dark' : 'light')
  return (colors ? oklchToHex(colors[role]) : null) ?? fallback
}

export function getWindowBackgroundColor(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors
    ? DEFAULT_DARK_CANVAS_HEX
    : paletteHex(false, 'canvas', FALLBACK_LIGHT_CANVAS_HEX)
}

function getTitleBarOverlay(shouldUseDarkColors: boolean): TitleBarOverlayOptions {
  return {
    color: TITLEBAR_OVERLAY_COLOR,
    height: TITLEBAR_HEIGHT,
    symbolColor: paletteHex(
      shouldUseDarkColors,
      'text',
      shouldUseDarkColors ? FALLBACK_DARK_SYMBOL_COLOR : FALLBACK_LIGHT_SYMBOL_COLOR
    )
  }
}

export function getWindowTitleBarOptions(
  shouldUseDarkColors: boolean,
  platform: NodeJS.Platform
): WindowTitleBarOptions {
  if (platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: {
        x: 16,
        y: MACOS_WORKSPACE_TOPBAR_HEIGHT / 2 - MACOS_WINDOW_BUTTON_RADIUS
      }
    }
  }

  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: getTitleBarOverlay(shouldUseDarkColors)
  }
}

/** What to re-apply to an existing window when the native appearance changes. */
export function getWindowAppearance(
  shouldUseDarkColors: boolean,
  platform: NodeJS.Platform
): { backgroundColor: string; titleBarOverlay: TitleBarOverlayOptions | null } {
  return {
    backgroundColor: getWindowBackgroundColor(shouldUseDarkColors),
    titleBarOverlay: platform === 'darwin' ? null : getTitleBarOverlay(shouldUseDarkColors)
  }
}

export function getMainWindowChromeOptions(
  shouldUseDarkColors: boolean,
  platform: NodeJS.Platform
): BrowserWindowConstructorOptions {
  return {
    ...MAIN_WINDOW_SIZE,
    ...MAIN_WINDOW_MIN_SIZE,
    show: false,
    autoHideMenuBar: true,
    title: 'dbrowser',
    backgroundColor: getWindowBackgroundColor(shouldUseDarkColors),
    ...getWindowTitleBarOptions(shouldUseDarkColors, platform)
  }
}
