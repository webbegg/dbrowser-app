import { app, shell, BrowserWindow, nativeTheme } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { IPC_CHANNELS } from '@shared/contracts'
import { registerIpcHandlers } from './ipc/registerIpcHandlers'
import { getMainWindowChromeOptions, getWindowAppearance } from './window/windowChrome'

// Keeps the native background and the Windows/Linux controls overlay in step
// with the system appearance (and with the renderer's theme source, which
// drives nativeTheme.shouldUseDarkColors).
function syncWindowAppearance(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  const { backgroundColor, titleBarOverlay } = getWindowAppearance(
    nativeTheme.shouldUseDarkColors,
    process.platform
  )
  window.setBackgroundColor(backgroundColor)
  if (titleBarOverlay) {
    window.setTitleBarOverlay(titleBarOverlay)
  }
}

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    ...getMainWindowChromeOptions(nativeTheme.shouldUseDarkColors, process.platform),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  const sendFullscreenState = (fullscreen: boolean): void => {
    if (mainWindow.isDestroyed()) return
    mainWindow.webContents.send(IPC_CHANNELS.windowFullscreenStateChanged, fullscreen)
  }
  mainWindow.on('enter-full-screen', () => sendFullscreenState(true))
  mainWindow.on('leave-full-screen', () => sendFullscreenState(false))

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpcHandlers()

  nativeTheme.on('updated', () => {
    for (const window of BrowserWindow.getAllWindows()) {
      syncWindowAppearance(window)
    }
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
