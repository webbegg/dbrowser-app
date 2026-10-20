// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The xterm theme for the active app palette. The palette's terminal roles
 * give the background, text, cursor, selection and scrollbar; the palettes
 * have no ANSI colors, so those come from a light and a dark set (upstream's
 * terminal palettes, the VS Code defaults).
 *
 * Every color is handed to xterm as `#rrggbb`: palettes use `oklch()`, which
 * xterm can only read through a canvas.
 *
 * dbrowser changes from upstream: the colors come from the palette data
 * instead of computed CSS variables, and the result is an xterm `ITheme`
 * instead of a libghostty theme.
 */
import type { ITheme } from '@xterm/xterm'

import { oklchToHex } from '@shared/theme/oklch'
import {
  getBuiltInTheme,
  getThemeColorsForAppearance,
  STANDARD_DARK_THEME_COLORS,
  STANDARD_LIGHT_THEME_COLORS,
  type ThemeAppearance,
  type ThemeColors
} from '@shared/theme/themePalettes'

const ANSI_NAMES = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite'
] as const

const ANSI_COLORS: Record<ThemeAppearance, ReadonlyArray<string>> = {
  light: [
    '#000000',
    '#cd3131',
    '#107c10',
    '#949800',
    '#0451a5',
    '#bc05bc',
    '#0598bc',
    '#555555',
    '#666666',
    '#cd3131',
    '#14ce14',
    '#b5ba00',
    '#0451a5',
    '#bc05bc',
    '#0598bc',
    '#a5a5a5'
  ],
  dark: [
    '#000000',
    '#cd3131',
    '#0dbc79',
    '#e5e510',
    '#2472c8',
    '#bc3fbc',
    '#11a8cd',
    '#e5e5e5',
    '#666666',
    '#f14c4c',
    '#23d18b',
    '#f5f543',
    '#3b8eea',
    '#d670d6',
    '#29b8db',
    '#e5e5e5'
  ]
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

/** A palette color as `#rrggbb`, or `fallback` when it is not hex or oklch. */
export function toTerminalColor(value: string, fallback: string): string {
  if (HEX_COLOR.test(value)) return value.toLowerCase()
  return oklchToHex(value) ?? fallback
}

/** The xterm theme for a palette's colors (`null`: the standard colors of the appearance). */
export function buildTerminalTheme(
  colors: ThemeColors | null,
  appearance: ThemeAppearance
): ITheme {
  const standard = appearance === 'dark' ? STANDARD_DARK_THEME_COLORS : STANDARD_LIGHT_THEME_COLORS
  const palette = colors ?? standard
  const color = (role: keyof ThemeColors): string =>
    toTerminalColor(palette[role], toTerminalColor(standard[role], '#808080'))
  const background = color('terminalBackground')
  const theme: Record<string, string> = {
    background,
    foreground: color('terminalForeground'),
    cursor: color('terminalCursor'),
    cursorAccent: background,
    selectionBackground: color('terminalSelection'),
    scrollbarSliderBackground: color('terminalScrollbar'),
    scrollbarSliderHoverBackground: color('terminalScrollbarHover'),
    scrollbarSliderActiveBackground: color('terminalScrollbarHover')
  }
  ANSI_NAMES.forEach((name, index) => {
    theme[name] = ANSI_COLORS[appearance][index] ?? '#808080'
  })
  return theme as ITheme
}

/** The xterm theme for a built-in palette id and the resolved appearance. */
export function resolveTerminalTheme(themeId: string, appearance: ThemeAppearance): ITheme {
  const theme = getBuiltInTheme(themeId)
  return buildTerminalTheme(
    theme ? getThemeColorsForAppearance(theme, appearance) : null,
    appearance
  )
}
