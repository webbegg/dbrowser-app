import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { createAppSenders, createTrustedIpc, isTrustedAppSender } from './trustedIpc'

const DEV_APP_URL = 'http://localhost:5173'
const FILE_APP_URL = 'file:///Applications/dbrowser.app/Contents/Resources/out/renderer/index.html'

interface FakeFrame {
  url: string
  processId: number
  routingId: number
}

interface FakeContents {
  readonly id: number
  type: string
  destroyed: boolean
  mainFrame: FakeFrame
  readonly destroyedListeners: Array<() => void>
  isDestroyed(): boolean
  getType(): string
  once(event: string, listener: () => void): void
}

let nextId = 1

function fakeContents(type = 'window', url = `${DEV_APP_URL}/#/projects`): FakeContents {
  const contents: FakeContents = {
    id: nextId++,
    type,
    destroyed: false,
    mainFrame: { url, processId: 7, routingId: 1 },
    destroyedListeners: [],
    isDestroyed: () => contents.destroyed,
    getType: () => contents.type,
    once: (event, listener) => {
      if (event === 'destroyed') contents.destroyedListeners.push(listener)
    }
  }
  return contents
}

function eventFrom(
  sender: FakeContents,
  frame: FakeFrame | null = sender.mainFrame
): IpcMainEvent & IpcMainInvokeEvent {
  return { sender, senderFrame: frame, returnValue: undefined } as unknown as IpcMainEvent &
    IpcMainInvokeEvent
}

function asContents(contents: FakeContents): WebContents {
  return contents as unknown as WebContents
}

describe('isTrustedAppSender', () => {
  it('accepts the main frame of a registered app window at the dev server origin', () => {
    const window = fakeContents()
    const appUrlFor = (contents: unknown): string | null =>
      contents === window ? DEV_APP_URL : null
    expect(isTrustedAppSender(eventFrom(window), appUrlFor)).toBe(true)
  })

  it('accepts the packaged renderer file with any hash route', () => {
    const window = fakeContents('window', `${FILE_APP_URL}#/settings`)
    expect(isTrustedAppSender(eventFrom(window), () => FILE_APP_URL)).toBe(true)
  })

  it('refuses a webContents that is not a registered app window', () => {
    const guest = fakeContents('webview', `${DEV_APP_URL}/`)
    expect(isTrustedAppSender(eventFrom(guest), () => null)).toBe(false)
  })

  it('refuses a registered webContents that is not a window (DevTools, guests)', () => {
    const devtools = fakeContents('remote')
    expect(isTrustedAppSender(eventFrom(devtools), () => DEV_APP_URL)).toBe(false)
  })

  it('refuses a subframe of an app window', () => {
    const window = fakeContents()
    const subframe = { url: `${DEV_APP_URL}/`, processId: 7, routingId: 2 }
    expect(isTrustedAppSender(eventFrom(window, subframe), () => DEV_APP_URL)).toBe(false)
  })

  it('refuses a frame that is gone or a destroyed sender', () => {
    const window = fakeContents()
    expect(isTrustedAppSender(eventFrom(window, null), () => DEV_APP_URL)).toBe(false)
    window.destroyed = true
    expect(isTrustedAppSender(eventFrom(window), () => DEV_APP_URL)).toBe(false)
  })

  it('refuses an app window whose main frame left the app origin', () => {
    const window = fakeContents('window', 'https://evil.example/')
    expect(isTrustedAppSender(eventFrom(window), () => DEV_APP_URL)).toBe(false)
    const otherFile = fakeContents('window', 'file:///tmp/evil.html')
    expect(isTrustedAppSender(eventFrom(otherFile), () => FILE_APP_URL)).toBe(false)
  })

  it('refuses when reading the sender frame throws', () => {
    const window = fakeContents()
    const event = {
      sender: window,
      get senderFrame(): never {
        throw new Error('disposed')
      }
    } as unknown as IpcMainEvent
    expect(isTrustedAppSender(event, () => DEV_APP_URL)).toBe(false)
  })
})

describe('createAppSenders', () => {
  it('trusts only the registered windows and forgets destroyed ones', () => {
    const senders = createAppSenders()
    const window = fakeContents()
    const other = fakeContents()
    senders.register(asContents(window), DEV_APP_URL)
    expect(senders.isTrusted(eventFrom(window))).toBe(true)
    expect(senders.isTrusted(eventFrom(other))).toBe(false)
    for (const listener of window.destroyedListeners) listener()
    expect(senders.isTrusted(eventFrom(window))).toBe(false)
  })
})

function fakeIpcMain(): {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'on'>
  readonly handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
  readonly listeners: Map<string, (event: unknown, ...args: unknown[]) => void>
} {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const listeners = new Map<string, (event: unknown, ...args: unknown[]) => void>()
  const ipcMain = {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
    on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      listeners.set(channel, listener)
    }
  } as unknown as Pick<IpcMain, 'handle' | 'on'>
  return { ipcMain, handlers, listeners }
}

describe('createTrustedIpc', () => {
  const app = fakeContents()
  const guest = fakeContents('webview', 'http://127.0.0.1:3000/')
  const isTrusted = (event: Pick<IpcMainEvent, 'sender'>): boolean =>
    (event.sender as unknown) === app

  it('runs a handler for an app window and refuses a guest with a generic error', async () => {
    const fake = fakeIpcMain()
    const handler = vi.fn((_event: unknown, input: unknown) => ({ echoed: input }))
    createTrustedIpc({ ipcMain: fake.ipcMain, isTrusted, warn: () => undefined }).handle(
      'desktop:terminal-list',
      handler
    )
    const registered = fake.handlers.get('desktop:terminal-list')!
    expect(await registered(eventFrom(app), 'x')).toEqual({ echoed: 'x' })
    expect(() => registered(eventFrom(guest), 'x')).toThrow('Not allowed.')
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('ignores a send from a guest and runs it for an app window', () => {
    const fake = fakeIpcMain()
    const listener = vi.fn()
    createTrustedIpc({ ipcMain: fake.ipcMain, isTrusted, warn: () => undefined }).on(
      'desktop:terminal-write',
      listener
    )
    const registered = fake.listeners.get('desktop:terminal-write')!
    registered(eventFrom(guest), { data: 'rm -rf ~\n' })
    expect(listener).not.toHaveBeenCalled()
    registered(eventFrom(app), { data: 'ls\n' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('answers a refused sync send with the safe value', () => {
    const fake = fakeIpcMain()
    const listener = vi.fn((event: IpcMainEvent) => {
      event.returnValue = true
    })
    createTrustedIpc({ ipcMain: fake.ipcMain, isTrusted, warn: () => undefined }).onSync(
      'desktop:get-window-fullscreen-state',
      listener,
      false
    )
    const registered = fake.listeners.get('desktop:get-window-fullscreen-state')!
    const refused = eventFrom(guest)
    registered(refused)
    expect(refused.returnValue).toBe(false)
    expect(listener).not.toHaveBeenCalled()
    const accepted = eventFrom(app)
    registered(accepted)
    expect(accepted.returnValue).toBe(true)
  })

  it('warns once per refused sender', () => {
    const fake = fakeIpcMain()
    const warn = vi.fn()
    const ipc = createTrustedIpc({ ipcMain: fake.ipcMain, isTrusted, warn })
    ipc.on('desktop:terminal-write', () => undefined)
    ipc.handle('desktop:terminal-list', () => [])
    const write = fake.listeners.get('desktop:terminal-write')!
    const list = fake.handlers.get('desktop:terminal-list')!
    write(eventFrom(guest))
    write(eventFrom(guest))
    expect(() => list(eventFrom(guest))).toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    write(eventFrom(fakeContents('webview')))
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

/** Every non-test source file under `dir`. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

describe('IPC registrations', () => {
  it('go through createTrustedIpc everywhere in main', () => {
    const mainDir = resolve(__dirname, '..')
    const direct =
      /\bipcMain\s*\.\s*(handle|handleOnce|on|once|addListener|prependListener|prependOnceListener)\s*\(/
    const offenders = sourceFiles(mainDir)
      .map((path) => relative(mainDir, path))
      .filter((path) => path !== join('ipc', 'trustedIpc.ts'))
      .filter((path) => direct.test(readFileSync(join(mainDir, path), 'utf8')))
    expect(offenders).toEqual([])
  })
})
