import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type DesktopBridge } from '@shared/contracts'

const bridge: DesktopBridge = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo)
}

contextBridge.exposeInMainWorld('desktopBridge', bridge)
