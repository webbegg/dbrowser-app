import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC_CHANNELS, type DesktopBridge } from '@shared/contracts'

const bridge: DesktopBridge = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
  setThemeSource: (source) => ipcRenderer.invoke(IPC_CHANNELS.setThemeSource, source),
  getWindowFullscreenState: () =>
    ipcRenderer.sendSync(IPC_CHANNELS.getWindowFullscreenState) === true,
  onWindowFullscreenStateChange: (listener) => {
    const handler = (_event: IpcRendererEvent, fullscreen: unknown): void => {
      listener(fullscreen === true)
    }
    ipcRenderer.on(IPC_CHANNELS.windowFullscreenStateChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.windowFullscreenStateChanged, handler)
    }
  }
}

// Use `contextBridge` APIs to expose the bridge to the renderer only if context
// isolation is enabled; otherwise attach it to the global object directly.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('desktopBridge', bridge)
  } catch (error) {
    console.error('Failed to expose the desktop bridge.', error)
  }
} else {
  // The preload build has no DOM types; `window` is the global object here.
  ;(globalThis as typeof globalThis & { desktopBridge: DesktopBridge }).desktopBridge = bridge
}
