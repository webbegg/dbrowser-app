import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { IPC_CHANNELS, isThemeSource, type AppInfo } from '@shared/contracts'

export function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.getAppInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron
  }))

  ipcMain.handle(IPC_CHANNELS.setThemeSource, (_event, source: unknown): void => {
    if (!isThemeSource(source)) {
      throw new TypeError('Invalid theme source')
    }
    nativeTheme.themeSource = source
  })

  // Synchronous so the renderer can read the initial layout before first paint.
  ipcMain.on(IPC_CHANNELS.getWindowFullscreenState, (event) => {
    event.returnValue = BrowserWindow.fromWebContents(event.sender)?.isFullScreen() === true
  })
}
