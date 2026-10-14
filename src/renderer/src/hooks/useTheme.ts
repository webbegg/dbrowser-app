// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Theme runtime hook: appearance mode (system / light / dark) plus a built-in
 * palette id, persisted in localStorage under `dbrowser:` keys and synced to
 * Electron's `nativeTheme.themeSource`.
 *
 * Reduced from the upstream hook: VS Code / OpenVSX theme import, custom and
 * published themes, per-appearance theme "halves", previews and seed-color
 * generation are not ported. The pre-paint script in `src/renderer/index.html`
 * mirrors the defaults and storage keys used here.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

import type { ThemeSource } from '@shared/contracts'
import {
  BUILT_IN_THEMES,
  DEFAULT_THEME_ID,
  getBuiltInTheme,
  getThemeColorsForAppearance,
  type BuiltInThemeId,
  type ThemeAppearance,
  type ThemeDefinition
} from '@shared/theme/themePalettes'
import {
  applyThemePalette,
  DEFAULT_APPEARANCE_MODE,
  parseAppearanceMode,
  parseThemePreference,
  resolveThemeAppearance,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  type ThemePreferenceMode
} from '@renderer/lib/themePalette'

type ThemeSnapshot = {
  theme: BuiltInThemeId
  appearanceMode: ThemePreferenceMode
  resolvedTheme: ThemeAppearance
  systemDark: boolean
}

const MEDIA_QUERY = '(prefers-color-scheme: dark)'
const DEFAULT_THEME_SNAPSHOT: ThemeSnapshot = {
  theme: DEFAULT_THEME_ID,
  appearanceMode: DEFAULT_APPEARANCE_MODE,
  resolvedTheme: resolveThemeAppearance(DEFAULT_APPEARANCE_MODE, false),
  systemDark: false
}

let listeners: Array<() => void> = []
let lastSnapshot: ThemeSnapshot | null = null
let snapshotStale = true
let lastDesktopTheme: ThemeSource | null = null
let lastAppliedTheme: Pick<ThemeSnapshot, 'theme' | 'resolvedTheme'> | null = null

function emitChange(): void {
  snapshotStale = true
  for (const listener of listeners) listener()
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    // Storage can be unavailable (privacy modes, quota); fall back to defaults.
    return null
  }
}

function writeStorage(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value)
    return true
  } catch (cause) {
    console.error(`Failed to write theme preference for ${key}.`, cause)
    return false
  }
}

function getSystemDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(MEDIA_QUERY).matches
  )
}

function readSnapshot(): ThemeSnapshot {
  const theme = parseThemePreference(readStorage(THEME_STORAGE_KEY))
  const appearanceMode = parseAppearanceMode(readStorage(THEME_APPEARANCE_MODE_STORAGE_KEY))
  const systemDark = appearanceMode === 'system' ? getSystemDark() : false
  return {
    theme,
    appearanceMode,
    resolvedTheme: resolveThemeAppearance(appearanceMode, systemDark),
    systemDark
  }
}

function syncDesktopTheme(appearanceMode: ThemePreferenceMode): void {
  const bridge = (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
  if (!bridge || typeof bridge.setThemeSource !== 'function') return
  if (lastDesktopTheme === appearanceMode) return

  lastDesktopTheme = appearanceMode
  void bridge.setThemeSource(appearanceMode).catch((cause: unknown) => {
    console.error(`Failed to sync the ${appearanceMode} theme to the desktop shell.`, cause)
    // Retry on the next application of the same mode.
    if (lastDesktopTheme === appearanceMode) lastDesktopTheme = null
  })
}

function applyTheme(snapshot: ThemeSnapshot, { suppressTransitions = false } = {}): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  const { theme, resolvedTheme, appearanceMode } = snapshot
  if (lastAppliedTheme?.theme === theme && lastAppliedTheme.resolvedTheme === resolvedTheme) {
    syncDesktopTheme(appearanceMode)
    return
  }

  const root = document.documentElement
  if (suppressTransitions) root.classList.add('no-transitions')
  applyThemePalette(theme, resolvedTheme, root)
  root.classList.toggle('dark', resolvedTheme === 'dark')
  // The pre-paint script set an inline background and text color; keep both on the active palette.
  const palette = getBuiltInTheme(theme)
  const colors = palette ? getThemeColorsForAppearance(palette, resolvedTheme) : null
  if (colors?.chrome) root.style.backgroundColor = colors.chrome
  root.style.removeProperty('color')
  if (colors?.text) root.style.color = colors.text
  lastAppliedTheme = { theme, resolvedTheme }
  syncDesktopTheme(appearanceMode)

  if (suppressTransitions) {
    // Force a reflow so the no-transitions class takes effect before removal.
    void root.offsetHeight
    requestAnimationFrame(() => {
      root.classList.remove('no-transitions')
    })
  }
}

// Apply immediately on module load so the full palette lands before React renders.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  applyTheme(readSnapshot())
}

function getSnapshot(): ThemeSnapshot {
  if (typeof window === 'undefined') return DEFAULT_THEME_SNAPSHOT
  // Reading the preference hits localStorage, so only recompute after a change.
  if (!snapshotStale && lastSnapshot) return lastSnapshot
  snapshotStale = false
  const next = readSnapshot()
  if (
    lastSnapshot &&
    lastSnapshot.theme === next.theme &&
    lastSnapshot.appearanceMode === next.appearanceMode &&
    lastSnapshot.resolvedTheme === next.resolvedTheme &&
    lastSnapshot.systemDark === next.systemDark
  ) {
    return lastSnapshot
  }
  lastSnapshot = next
  return lastSnapshot
}

function getServerSnapshot(): ThemeSnapshot {
  return DEFAULT_THEME_SNAPSHOT
}

function handleSystemAppearanceChange(): void {
  const snapshot = readSnapshot()
  if (snapshot.appearanceMode === 'system') {
    applyTheme(snapshot, { suppressTransitions: true })
  }
  emitChange()
}

function handleStorageChange(event: StorageEvent): void {
  if (
    event.key === THEME_STORAGE_KEY ||
    event.key === THEME_APPEARANCE_MODE_STORAGE_KEY ||
    event.key === null
  ) {
    applyTheme(readSnapshot(), { suppressTransitions: true })
    emitChange()
  }
}

let removeWindowListeners: (() => void) | null = null

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  listeners.push(listener)

  // The system-preference and cross-window listeners are shared by all subscribers.
  if (!removeWindowListeners) {
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia(MEDIA_QUERY) : null
    mq?.addEventListener('change', handleSystemAppearanceChange)
    window.addEventListener('storage', handleStorageChange)
    removeWindowListeners = () => {
      mq?.removeEventListener('change', handleSystemAppearanceChange)
      window.removeEventListener('storage', handleStorageChange)
    }
  }

  return () => {
    listeners = listeners.filter((l) => l !== listener)
    if (listeners.length === 0) {
      removeWindowListeners?.()
      removeWindowListeners = null
    }
  }
}

export function useTheme(): {
  readonly theme: BuiltInThemeId
  readonly setTheme: (next: BuiltInThemeId) => boolean
  readonly appearanceMode: ThemePreferenceMode
  readonly setAppearanceMode: (next: ThemePreferenceMode) => boolean
  readonly followSystem: boolean
  readonly resolvedTheme: ThemeAppearance
  readonly themes: ReadonlyArray<ThemeDefinition>
} {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  const setTheme = useCallback((next: BuiltInThemeId): boolean => {
    if (typeof window === 'undefined') return false
    if (!writeStorage(THEME_STORAGE_KEY, next)) return false
    applyTheme(readSnapshot(), { suppressTransitions: true })
    emitChange()
    return true
  }, [])

  const setAppearanceMode = useCallback((next: ThemePreferenceMode): boolean => {
    if (typeof window === 'undefined') return false
    if (!writeStorage(THEME_APPEARANCE_MODE_STORAGE_KEY, next)) return false
    applyTheme(readSnapshot(), { suppressTransitions: true })
    emitChange()
    return true
  }, [])

  // Keep the DOM in sync on mount and on change.
  useEffect(() => {
    applyTheme(snapshot)
  }, [snapshot])

  return {
    theme: snapshot.theme,
    setTheme,
    appearanceMode: snapshot.appearanceMode,
    setAppearanceMode,
    followSystem: snapshot.appearanceMode === 'system',
    resolvedTheme: snapshot.resolvedTheme,
    themes: BUILT_IN_THEMES
  } as const
}
