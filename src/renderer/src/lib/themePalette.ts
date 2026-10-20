// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Theme runtime for the renderer: preference parsing and applying a built-in
 * palette as `--app-theme-*` custom properties plus `html[data-theme-id]`
 * (index.css maps those onto the semantic tokens).
 *
 * Reduced from the upstream themePalette.ts: custom/imported/published themes,
 * light/dark "halves", previews, seed-color generation and legacy aliases are
 * not ported. Keep the storage keys in sync with the pre-paint script in
 * `src/renderer/index.html`.
 */
import {
  DEFAULT_THEME_ID,
  getBuiltInTheme,
  getThemeColorsForAppearance,
  isBuiltInThemeId,
  type BuiltInThemeId,
  type ThemeAppearance,
  type ThemeColorRole
} from '@shared/theme/themePalettes'

export const THEME_STORAGE_KEY = 'dbrowser:theme'
export const THEME_APPEARANCE_MODE_STORAGE_KEY = 'dbrowser:theme-appearance-mode'

export type ThemePreferenceMode = ThemeAppearance | 'system'

export const DEFAULT_APPEARANCE_MODE: ThemePreferenceMode = 'dark'

export function parseThemePreference(raw: string | null): BuiltInThemeId {
  return isBuiltInThemeId(raw) ? raw : DEFAULT_THEME_ID
}

export function isThemePreferenceMode(value: unknown): value is ThemePreferenceMode {
  return value === 'light' || value === 'dark' || value === 'system'
}

export function parseAppearanceMode(raw: string | null): ThemePreferenceMode {
  return isThemePreferenceMode(raw) ? raw : DEFAULT_APPEARANCE_MODE
}

export function resolveThemeAppearance(
  mode: ThemePreferenceMode,
  systemDark: boolean
): ThemeAppearance {
  if (mode === 'system') return systemDark ? 'dark' : 'light'
  return mode
}

const APP_THEME_VARIABLES: Readonly<Record<ThemeColorRole, string>> = {
  canvas: '--app-theme-canvas',
  chrome: '--app-theme-chrome',
  toolbar: '--app-theme-toolbar',
  toolbarForeground: '--app-theme-toolbar-foreground',
  toolbarBorder: '--app-theme-toolbar-border',
  toolbarControl: '--app-theme-toolbar-control',
  toolbarControlForeground: '--app-theme-toolbar-control-foreground',
  toolbarControlHover: '--app-theme-toolbar-control-hover',
  surface: '--app-theme-surface',
  surfaceRaised: '--app-theme-surface-raised',
  surfaceOverlay: '--app-theme-surface-overlay',
  text: '--app-theme-text',
  textMuted: '--app-theme-text-muted',
  border: '--app-theme-border',
  input: '--app-theme-input',
  focus: '--app-theme-focus',
  accent: '--app-theme-accent',
  accentForeground: '--app-theme-accent-foreground',
  secondary: '--app-theme-secondary',
  secondaryForeground: '--app-theme-secondary-foreground',
  muted: '--app-theme-muted',
  mutedForeground: '--app-theme-muted-foreground',
  placeholder: '--app-theme-placeholder',
  secondaryLabel: '--app-theme-secondary-label',
  iconMuted: '--app-theme-icon-muted',
  error: '--app-theme-error',
  errorForeground: '--app-theme-error-foreground',
  errorSurface: '--app-theme-error-surface',
  warning: '--app-theme-warning',
  warningForeground: '--app-theme-warning-foreground',
  warningSurface: '--app-theme-warning-surface',
  update: '--app-theme-update',
  updateForeground: '--app-theme-update-foreground',
  updateSurface: '--app-theme-update-surface',
  accentSurface: '--app-theme-accent-surface',
  accentSurfaceForeground: '--app-theme-accent-surface-foreground',
  messageSurface: '--app-theme-message-surface',
  messageForeground: '--app-theme-message-foreground',
  messageAction: '--app-theme-message-action',
  messageActionForeground: '--app-theme-message-action-foreground',
  messageActionHover: '--app-theme-message-action-hover',
  codeBackground: '--app-theme-code-background',
  codeForeground: '--app-theme-code-foreground',
  searchMatchBackground: '--app-theme-search-match-background',
  searchMatchForeground: '--app-theme-search-match-foreground',
  searchMatchActiveBackground: '--app-theme-search-match-active-background',
  searchMatchActiveForeground: '--app-theme-search-match-active-foreground',
  sidebar: '--app-theme-sidebar',
  sidebarForeground: '--app-theme-sidebar-foreground',
  sidebarMutedForeground: '--app-theme-sidebar-muted-foreground',
  sidebarControlSurface: '--app-theme-sidebar-control-surface',
  sidebarRowHover: '--app-theme-sidebar-row-hover',
  sidebarRowActive: '--app-theme-sidebar-row-active',
  sidebarRowSelected: '--app-theme-sidebar-row-selected',
  sidebarBorder: '--app-theme-sidebar-border',
  terminalBackground: '--app-theme-terminal-background',
  terminalForeground: '--app-theme-terminal-foreground',
  terminalCursor: '--app-theme-terminal-cursor',
  terminalSelection: '--app-theme-terminal-selection-background',
  terminalScrollbar: '--app-theme-terminal-scrollbar',
  terminalScrollbarHover: '--app-theme-terminal-scrollbar-hover'
}

export function getThemeColorVariable(role: ThemeColorRole): string {
  return APP_THEME_VARIABLES[role]
}

export function applyThemePalette(
  themeId: BuiltInThemeId,
  appearance: ThemeAppearance,
  root: HTMLElement | undefined = typeof document === 'undefined'
    ? undefined
    : document.documentElement
): void {
  if (!root?.style) return

  const palette = getBuiltInTheme(themeId)
  const colors = palette
    ? (getThemeColorsForAppearance(palette, appearance) ?? palette.colors)
    : null

  if (!palette || !colors) {
    delete root.dataset.themeId
    for (const variable of Object.values(APP_THEME_VARIABLES)) {
      root.style.removeProperty(variable)
    }
    return
  }

  root.dataset.themeId = palette.id
  for (const [role, value] of Object.entries(colors) as Array<[ThemeColorRole, string]>) {
    root.style.setProperty(APP_THEME_VARIABLES[role], value)
  }
}
