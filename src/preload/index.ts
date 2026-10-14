import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type DesktopBridge } from '@shared/contracts'

const bridge: DesktopBridge = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
  setThemeSource: (source) => ipcRenderer.invoke(IPC_CHANNELS.setThemeSource, source)
}

contextBridge.exposeInMainWorld('desktopBridge', bridge)
