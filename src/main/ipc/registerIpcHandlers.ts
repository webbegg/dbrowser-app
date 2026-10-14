import { app, ipcMain } from 'electron'
import { IPC_CHANNELS, type AppInfo } from '@shared/contracts'

export function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.getAppInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron
  }))
}
