/**
 * The only module that registers `ipcMain` handlers. Every `invoke` handler
 * and `send` listener of the app goes through `createTrustedIpc`, which runs
 * it only for one of dbrowser's own windows:
 *
 * - the sender is a `BrowserWindow` webContents main registered when it
 *   created the window (`AppSenders.register`), so `<webview>` guests,
 *   DevTools and any other webContents are refused;
 * - the message comes from that window's main frame, not a subframe;
 * - the frame is still on the app's renderer: the dev server origin in
 *   development, the bundled `index.html` in production (`isAppUrl`, the
 *   same rule as the window's navigation lock).
 *
 * A refused `invoke` rejects with a generic error, a refused `send` is
 * dropped (a `sendSync` gets a safe value, so the sender never hangs), and
 * main warns once per refused sender. A test checks that no other module in
 * `src/main` calls `ipcMain.handle`/`ipcMain.on` directly.
 *
 * The browser guests' only message to main, the element pick result, does
 * not use `ipcMain` at all: it is read from the guest's own `webContents.ipc`
 * (see `preview/elementPick.ts`).
 */
import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'

import { isAppUrl } from '../preview/webviewSecurity'

/** The parts of an IPC event the sender check reads. */
export type IpcSenderEvent = Pick<IpcMainEvent, 'sender' | 'senderFrame'>

/**
 * Whether `event` comes from the main frame of an app window still on the
 * app's renderer. `appUrlFor` answers the URL main loaded in a registered
 * app window, or `null` for any other webContents.
 */
export function isTrustedAppSender(
  event: IpcSenderEvent,
  appUrlFor: (contents: WebContents) => string | null
): boolean {
  try {
    const sender = event.sender
    if (!sender || sender.isDestroyed() || sender.getType() !== 'window') return false
    const appUrl = appUrlFor(sender)
    if (appUrl === null) return false
    const frame = event.senderFrame
    const main = sender.mainFrame
    if (!frame || !main) return false
    if (frame.processId !== main.processId || frame.routingId !== main.routingId) return false
    return isAppUrl(frame.url, appUrl)
  } catch {
    // A disposed frame or webContents can throw on access.
    return false
  }
}

export interface AppSenders {
  /** Trusts `contents` (an app window) while it lives; `appUrl` is the URL it loads. */
  register(contents: WebContents, appUrl: string): void
  isTrusted(event: IpcSenderEvent): boolean
}

export function createAppSenders(): AppSenders {
  const appUrls = new Map<WebContents, string>()
  return {
    register: (contents, appUrl) => {
      if (appUrls.has(contents)) {
        appUrls.set(contents, appUrl)
        return
      }
      appUrls.set(contents, appUrl)
      contents.once('destroyed', () => appUrls.delete(contents))
    },
    isTrusted: (event) => isTrustedAppSender(event, (contents) => appUrls.get(contents) ?? null)
  }
}

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
type SendListener = (event: IpcMainEvent, ...args: unknown[]) => void

export interface TrustedIpc {
  /** `ipcMain.handle` for app windows only; others get a generic rejection. */
  handle(channel: string, handler: InvokeHandler): void
  /** `ipcMain.on` for app windows only; others are ignored. */
  on(channel: string, listener: SendListener): void
  /** `ipcMain.on` for a `sendSync` channel: a refused sender gets `refusedValue`. */
  onSync(channel: string, listener: SendListener, refusedValue: unknown): void
}

/** What a refused `invoke` rejects with; it says nothing about the check. */
const REFUSED_MESSAGE = 'Not allowed.'

export function createTrustedIpc(options: {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'on'>
  readonly isTrusted: (event: IpcSenderEvent) => boolean
  readonly warn?: (message: string) => void
}): TrustedIpc {
  const warn = options.warn ?? ((message) => console.warn(message))
  const warned = new Set<number>()

  const allowed = (event: IpcSenderEvent, channel: string): boolean => {
    if (options.isTrusted(event)) return true
    const id = event.sender?.id ?? -1
    if (!warned.has(id)) {
      warned.add(id)
      warn(`Refused IPC on ${channel} from webContents ${id}: not a dbrowser window.`)
    }
    return false
  }

  return {
    handle: (channel, handler) => {
      options.ipcMain.handle(channel, (event, ...args) => {
        if (!allowed(event, channel)) throw new Error(REFUSED_MESSAGE)
        return handler(event, ...args)
      })
    },
    on: (channel, listener) => {
      options.ipcMain.on(channel, (event, ...args) => {
        if (allowed(event, channel)) listener(event, ...args)
      })
    },
    onSync: (channel, listener, refusedValue) => {
      options.ipcMain.on(channel, (event, ...args) => {
        if (!allowed(event, channel)) {
          event.returnValue = refusedValue
          return
        }
        listener(event, ...args)
      })
    }
  }
}
