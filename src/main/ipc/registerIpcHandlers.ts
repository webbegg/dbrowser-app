import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { IPC_CHANNELS, isThemeSource, type AppInfo, type ClientSettings } from '@shared/contracts'
import type { ServerProvider } from '@shared/contracts/provider'

import type { ProviderRegistry } from '../providers/providerRegistry'
import type { SettingsStore } from '../settings/settingsStore'

export interface IpcHandlerDependencies {
  readonly settingsStore: SettingsStore
  readonly providerRegistry: ProviderRegistry
  readonly now?: () => Date
}

export function registerIpcHandlers(deps: IpcHandlerDependencies): void {
  const now = deps.now ?? (() => new Date())

  ipcMain.handle(IPC_CHANNELS.getAppInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron
  }))

  ipcMain.handle(IPC_CHANNELS.setThemeSource, async (_event, source: unknown): Promise<void> => {
    if (!isThemeSource(source)) {
      throw new TypeError('Invalid theme source')
    }
    nativeTheme.themeSource = source
    // Persisted so the next launch applies it before the window paints. The
    // renderer re-sends its mode on every launch; skip the write when unchanged.
    if (deps.settingsStore.get().appearanceMode === source) return
    try {
      await deps.settingsStore.update({ appearanceMode: source })
    } catch (cause) {
      console.error('Failed to persist the appearance mode.', cause)
    }
  })

  // Synchronous so the renderer can read the initial layout before first paint.
  ipcMain.on(IPC_CHANNELS.getWindowFullscreenState, (event) => {
    event.returnValue = BrowserWindow.fromWebContents(event.sender)?.isFullScreen() === true
  })

  ipcMain.handle(IPC_CHANNELS.getClientSettings, (): Promise<ClientSettings> =>
    deps.settingsStore.load()
  )

  ipcMain.handle(
    IPC_CHANNELS.setOnboardingCompleted,
    (_event, completed: unknown): Promise<ClientSettings> => {
      if (typeof completed !== 'boolean') {
        throw new TypeError('Invalid onboarding state')
      }
      return deps.settingsStore.update({
        onboardingCompletedAt: completed ? now().toISOString() : null
      })
    }
  )

  ipcMain.handle(IPC_CHANNELS.getProviders, (): Promise<ServerProvider[]> =>
    deps.providerRegistry.getProviders()
  )

  ipcMain.handle(IPC_CHANNELS.refreshProviders, (): Promise<ServerProvider[]> =>
    deps.providerRegistry.refreshProviders()
  )
}
