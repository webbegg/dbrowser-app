// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * IPC contract shared by the main process, the preload script and the renderer.
 *
 * Channel names use the `desktop:` prefix and kebab-case, following the naming
 * convention of the upstream desktop IPC channels.
 */

import type { ServerProvider } from './provider'
import type { ClientSettings } from './settings'

export const IPC_CHANNELS = {
  getAppInfo: 'desktop:get-app-info',
  setThemeSource: 'desktop:set-theme-source',
  getWindowFullscreenState: 'desktop:get-window-fullscreen-state',
  windowFullscreenStateChanged: 'desktop:window-fullscreen-state-changed',
  getClientSettings: 'desktop:get-client-settings',
  setOnboardingCompleted: 'desktop:set-onboarding-completed',
  getProviders: 'desktop:get-providers',
  refreshProviders: 'desktop:refresh-providers'
} as const

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]

export interface AppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  electronVersion: string
}

/** Values accepted by Electron's `nativeTheme.themeSource`. */
export type ThemeSource = 'system' | 'light' | 'dark'

export function isThemeSource(value: unknown): value is ThemeSource {
  return value === 'system' || value === 'light' || value === 'dark'
}

/**
 * API exposed to the renderer as `window.desktopBridge` by the preload script.
 */
export interface DesktopBridge {
  getAppInfo: () => Promise<AppInfo>
  /** Syncs native UI (menus, dialogs, scrollbars) with the renderer's appearance mode. */
  setThemeSource: (source: ThemeSource) => Promise<void>
  /** Whether the window is in native fullscreen (macOS hides the traffic lights there). */
  getWindowFullscreenState: () => boolean
  /** Subscribes to fullscreen changes; returns the unsubscribe function. */
  onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => () => void
  /** Settings persisted by the main process in `<userData>/settings.json`. */
  getClientSettings: () => Promise<ClientSettings>
  /** Marks onboarding finished (`true`, stamps the current time) or resets it (`false`). */
  setOnboardingCompleted: (completed: boolean) => Promise<ClientSettings>
  /** Last provider snapshots; probes the providers that have none or were not installed. */
  getProviders: () => Promise<ServerProvider[]>
  /** Re-probes every provider. */
  refreshProviders: () => Promise<ServerProvider[]>
}
