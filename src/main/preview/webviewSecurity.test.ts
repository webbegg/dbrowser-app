import { EventEmitter } from 'node:events'
import type { Session, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { isPreviewPartition } from '@shared/contracts'
import {
  createPreviewPartitions,
  createWebviewSecurity,
  guestWindowOpenAction,
  hardenGuestWebPreferences,
  hostNavigationAction,
  isAllowedGuestNavigation,
  isAllowedPreviewPermission,
  isAllowedWebviewSrc,
  previewPartitionFor,
  shouldAttachWebview,
  type GuestWebPreferences
} from './webviewSecurity'

describe('previewPartitionFor', () => {
  it('is stable for a project', () => {
    expect(previewPartitionFor('project-1')).toBe(previewPartitionFor('project-1'))
  })

  it('differs between projects', () => {
    expect(previewPartitionFor('project-1')).not.toBe(previewPartitionFor('project-2'))
  })

  it('matches the shared shape check', () => {
    expect(isPreviewPartition(previewPartitionFor('project-1'))).toBe(true)
    expect(isPreviewPartition(previewPartitionFor(''))).toBe(true)
  })

  it('uses the first 16 hex characters of the sha256 of the project id', () => {
    // sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(previewPartitionFor('abc')).toBe('persist:dbrowser-preview-ba7816bf8f01cfea')
  })
})

describe('createPreviewPartitions', () => {
  it('knows the partitions of the synced projects only', () => {
    const partitions = createPreviewPartitions()
    partitions.sync(['a', 'b'])
    expect(partitions.has(previewPartitionFor('a'))).toBe(true)
    expect(partitions.projectIdFor(previewPartitionFor('b'))).toBe('b')
    expect(partitions.has(previewPartitionFor('c'))).toBe(false)
    expect(partitions.projectIdFor(previewPartitionFor('c'))).toBeNull()
  })

  it('forgets projects that are no longer listed', () => {
    const partitions = createPreviewPartitions()
    partitions.sync(['a', 'b'])
    partitions.sync(['b'])
    expect(partitions.has(previewPartitionFor('a'))).toBe(false)
    expect(partitions.has(previewPartitionFor('b'))).toBe(true)
  })
})

describe('isAllowedWebviewSrc', () => {
  it.each([undefined, '', 'about:blank', 'http://localhost:5173/', 'https://example.com/a?b#c'])(
    'allows %j',
    (src) => {
      expect(isAllowedWebviewSrc(src)).toBe(true)
    }
  )

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'about:srcdoc',
    'chrome://gpu',
    'devtools://devtools/bundled/inspector.html',
    'dbrowser://x',
    'not a url'
  ])('refuses %j', (src) => {
    expect(isAllowedWebviewSrc(src)).toBe(false)
  })
})

describe('shouldAttachWebview', () => {
  const known = previewPartitionFor('known')
  const isKnown = (partition: string): boolean => partition === known

  it('allows a known project partition with an http(s) or blank src', () => {
    expect(shouldAttachWebview({ partition: known, src: 'http://localhost:3000' }, isKnown)).toBe(
      true
    )
    expect(shouldAttachWebview({ partition: known, src: '' }, isKnown)).toBe(true)
    expect(shouldAttachWebview({ partition: known }, isKnown)).toBe(true)
  })

  it('refuses a missing partition (the default session)', () => {
    expect(shouldAttachWebview({ src: 'https://example.com' }, () => true)).toBe(false)
    expect(shouldAttachWebview({ partition: '', src: '' }, () => true)).toBe(false)
  })

  it('refuses a foreign partition even when the lookup says yes', () => {
    expect(shouldAttachWebview({ partition: 'persist:other', src: '' }, () => true)).toBe(false)
  })

  it('refuses a well-formed partition of an unknown project', () => {
    expect(shouldAttachWebview({ partition: previewPartitionFor('gone'), src: '' }, isKnown)).toBe(
      false
    )
  })

  it.each(['file:///tmp/x.html', 'javascript:alert(1)', 'data:text/html,x'])(
    'refuses the src %j',
    (src) => {
      expect(shouldAttachWebview({ partition: known, src }, isKnown)).toBe(false)
    }
  )
})

describe('hardenGuestWebPreferences', () => {
  it('forces the sandboxed, Node-free, preload-free preferences', () => {
    const webPreferences: GuestWebPreferences = {
      sandbox: false,
      nodeIntegration: true,
      nodeIntegrationInSubFrames: true,
      nodeIntegrationInWorker: true,
      contextIsolation: false,
      webSecurity: false,
      allowRunningInsecureContent: true,
      disableHtmlFullscreenWindowResize: false,
      preload: '/evil/preload.js',
      preloadURL: 'file:///evil/preload.js',
      zoomFactor: 1.5
    }
    hardenGuestWebPreferences(webPreferences)
    expect(webPreferences).toEqual({
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      contextIsolation: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      disableHtmlFullscreenWindowResize: true,
      zoomFactor: 1.5
    })
    expect('preload' in webPreferences).toBe(false)
    expect('preloadURL' in webPreferences).toBe(false)
  })

  it("replaces any renderer-supplied preload with main's guest preload", () => {
    const webPreferences: GuestWebPreferences = {
      contextIsolation: false,
      sandbox: false,
      preload: '/evil/preload.js',
      preloadURL: 'file:///evil/preload.js'
    }
    hardenGuestWebPreferences(webPreferences, '/app/out/preload/guest.js')
    expect(webPreferences.preload).toBe('/app/out/preload/guest.js')
    expect('preloadURL' in webPreferences).toBe(false)
    expect(webPreferences.sandbox).toBe(true)
    expect(webPreferences.contextIsolation).toBe(true)
  })
})

describe('guestWindowOpenAction', () => {
  it.each(['http://localhost:3000/a', 'https://accounts.example.com/oauth'])(
    'opens %j in the system browser',
    (url) => {
      expect(guestWindowOpenAction(url)).toBe('open-external')
    }
  )

  it.each(['', 'about:blank', 'file:///etc/hosts', 'javascript:x', 'mailto:a@b.c', 'zoommtg://x'])(
    'denies %j',
    (url) => {
      expect(guestWindowOpenAction(url)).toBe('deny')
    }
  )
})

describe('isAllowedGuestNavigation', () => {
  it.each(['http://localhost:5173/', 'https://example.com/path'])('allows %j', (url) => {
    expect(isAllowedGuestNavigation(url)).toBe(true)
  })

  it.each([
    'file:///Users/me/.ssh/id_rsa',
    'javascript:alert(1)',
    'data:text/html,x',
    'vscode://file/x',
    'chrome://settings',
    'about:blank',
    ''
  ])('blocks %j', (url) => {
    expect(isAllowedGuestNavigation(url)).toBe(false)
  })
})

describe('isAllowedPreviewPermission', () => {
  it.each(['clipboard-sanitized-write', 'fullscreen'])('grants %s', (permission) => {
    expect(isAllowedPreviewPermission(permission)).toBe(true)
  })

  it.each([
    'clipboard-read',
    'media',
    'geolocation',
    'notifications',
    'openExternal',
    'local-fonts',
    'unknown'
  ])('denies %s', (permission) => {
    expect(isAllowedPreviewPermission(permission)).toBe(false)
  })
})

describe('hostNavigationAction', () => {
  describe('in development (the Vite dev server)', () => {
    const appUrl = 'http://localhost:5173/'

    it('allows navigation within the app origin', () => {
      expect(hostNavigationAction('http://localhost:5173/#/projects/1', appUrl)).toBe('allow')
      expect(hostNavigationAction('http://localhost:5173/index.html?x=1', appUrl)).toBe('allow')
    })

    it('opens other http(s) pages in the system browser', () => {
      expect(hostNavigationAction('https://github.com/', appUrl)).toBe('open-external')
      expect(hostNavigationAction('http://localhost:3000/', appUrl)).toBe('open-external')
    })

    it('denies other schemes', () => {
      expect(hostNavigationAction('file:///etc/passwd', appUrl)).toBe('deny')
      expect(hostNavigationAction('javascript:alert(1)', appUrl)).toBe('deny')
      expect(hostNavigationAction('not a url', appUrl)).toBe('deny')
    })
  })

  describe('in production (the bundled file)', () => {
    const appUrl = 'file:///Applications/dbrowser.app/out/renderer/index.html'

    it('allows the same file, with any hash or query', () => {
      expect(hostNavigationAction(`${appUrl}#/settings`, appUrl)).toBe('allow')
      expect(hostNavigationAction(`${appUrl}?reload=1`, appUrl)).toBe('allow')
    })

    it('denies another local file', () => {
      expect(
        hostNavigationAction('file:///Applications/dbrowser.app/out/renderer/other.html', appUrl)
      ).toBe('deny')
    })

    it('opens http(s) pages in the system browser', () => {
      expect(hostNavigationAction('https://example.com/', appUrl)).toBe('open-external')
    })
  })
})

// Fakes standing in for the Electron objects the wiring touches.

class FakeEvent {
  defaultPrevented = false
  constructor(readonly url = '') {}
  preventDefault(): void {
    this.defaultPrevented = true
  }
}

type WindowOpenHandler = (details: { url: string }) => { action: string }

class FakeWebContents extends EventEmitter {
  windowOpenHandler: WindowOpenHandler | null = null
  setWindowOpenHandler(handler: WindowOpenHandler): void {
    this.windowOpenHandler = handler
  }
}

function fakeSession(): {
  session: Session
  requestHandler: () => unknown
  checkHandler: () => unknown
  clearStorageData: ReturnType<typeof vi.fn>
  clearCache: ReturnType<typeof vi.fn>
} {
  let requestHandler: unknown = null
  let checkHandler: unknown = null
  const clearStorageData = vi.fn(async () => undefined)
  const clearCache = vi.fn(async () => undefined)
  const session = {
    setPermissionRequestHandler: (handler: unknown) => (requestHandler = handler),
    setPermissionCheckHandler: (handler: unknown) => (checkHandler = handler),
    clearStorageData,
    clearCache
  } as unknown as Session
  return {
    session,
    requestHandler: () => requestHandler,
    checkHandler: () => checkHandler,
    clearStorageData,
    clearCache
  }
}

function setup(): {
  host: FakeWebContents
  openExternal: ReturnType<typeof vi.fn>
  sessions: Map<string, ReturnType<typeof fakeSession>>
  sessionFor: ReturnType<typeof vi.fn>
  warn: ReturnType<typeof vi.fn>
  security: ReturnType<typeof createWebviewSecurity>
} {
  const partitions = createPreviewPartitions()
  partitions.sync(['known'])
  const sessions = new Map<string, ReturnType<typeof fakeSession>>()
  const sessionFor = vi.fn((partition: string) => {
    let entry = sessions.get(partition)
    if (!entry) {
      entry = fakeSession()
      sessions.set(partition, entry)
    }
    return entry.session
  })
  const openExternal = vi.fn()
  const warn = vi.fn()
  const security = createWebviewSecurity({
    isKnownPartition: (partition) => partitions.has(partition),
    guestPreload: '/app/out/preload/guest.js',
    openExternal,
    sessionFor,
    warn
  })
  const host = new FakeWebContents()
  security.attach(host as unknown as WebContents, 'http://localhost:5173/')
  return { host, openExternal, sessions, sessionFor, warn, security }
}

describe('createWebviewSecurity', () => {
  it('lets a known project webview attach, hardened, with its permissions installed once', () => {
    const { host, sessions } = setup()
    const partition = previewPartitionFor('known')
    for (let i = 0; i < 2; i += 1) {
      const event = new FakeEvent()
      const webPreferences: GuestWebPreferences = { nodeIntegration: true, preload: '/x.js' }
      host.emit('will-attach-webview', event, webPreferences, { partition, src: '' })
      expect(event.defaultPrevented).toBe(false)
      expect(webPreferences.nodeIntegration).toBe(false)
      expect(webPreferences.sandbox).toBe(true)
      expect(webPreferences.preload).toBe('/app/out/preload/guest.js')
    }
    const session = sessions.get(partition)
    expect(sessions.size).toBe(1)
    const request = session?.requestHandler() as (
      wc: unknown,
      permission: string,
      callback: (granted: boolean) => void
    ) => void
    const check = session?.checkHandler() as (wc: unknown, permission: string) => boolean
    const granted: boolean[] = []
    request(null, 'media', (value) => granted.push(value))
    request(null, 'fullscreen', (value) => granted.push(value))
    expect(granted).toEqual([false, true])
    expect(check(null, 'clipboard-sanitized-write')).toBe(true)
    expect(check(null, 'geolocation')).toBe(false)
  })

  it('refuses a foreign partition without touching its session', () => {
    const { host, sessionFor } = setup()
    const event = new FakeEvent()
    host.emit('will-attach-webview', event, {}, { partition: 'persist:foreign', src: '' })
    expect(event.defaultPrevented).toBe(true)
    expect(sessionFor).not.toHaveBeenCalled()
  })

  it('locks the host window to the app and opens web links externally', () => {
    const { host, openExternal } = setup()
    const inApp = new FakeEvent('http://localhost:5173/#/settings')
    host.emit('will-navigate', inApp)
    expect(inApp.defaultPrevented).toBe(false)

    const external = new FakeEvent('https://example.com/')
    host.emit('will-navigate', external)
    expect(external.defaultPrevented).toBe(true)
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')

    const file = new FakeEvent('file:///etc/passwd')
    host.emit('will-navigate', file)
    expect(file.defaultPrevented).toBe(true)
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('hardens attached guests: popups go to the system browser, non-web navigation is blocked', () => {
    const { host, openExternal } = setup()
    const guest = new FakeWebContents()
    host.emit('did-attach-webview', new FakeEvent(), guest)

    expect(guest.windowOpenHandler?.({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')
    expect(guest.windowOpenHandler?.({ url: 'file:///etc/hosts' })).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledTimes(1)

    for (const eventName of ['will-navigate', 'will-redirect']) {
      const web = new FakeEvent('http://localhost:3000/next')
      guest.emit(eventName, web)
      expect(web.defaultPrevented).toBe(false)
      const local = new FakeEvent('file:///etc/passwd')
      guest.emit(eventName, local)
      expect(local.defaultPrevented).toBe(true)
    }
  })

  it('clears a removed project partition, logging failures instead of throwing', async () => {
    const { security, sessions, warn } = setup()
    await security.clearProject('known')
    const entry = sessions.get(previewPartitionFor('known'))
    expect(entry?.clearStorageData).toHaveBeenCalledTimes(1)
    expect(entry?.clearCache).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()

    entry?.clearStorageData.mockRejectedValueOnce(new Error('disk'))
    await expect(security.clearProject('known')).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('still clears the cache when clearing the storage fails', async () => {
    const { security, sessions, warn } = setup()
    await security.clearProject('known')
    const entry = sessions.get(previewPartitionFor('known'))
    entry?.clearStorageData.mockRejectedValueOnce(new Error('storage'))
    await security.clearProject('known')
    expect(entry?.clearCache).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('still clears the storage when clearing the cache fails', async () => {
    const { security, sessions, warn } = setup()
    await security.clearProject('known')
    const entry = sessions.get(previewPartitionFor('known'))
    entry?.clearCache.mockRejectedValueOnce(new Error('cache'))
    entry?.clearStorageData.mockClear()
    await security.clearProject('known')
    expect(entry?.clearStorageData).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('warns once per failed clear', async () => {
    const { security, sessions, warn } = setup()
    await security.clearProject('known')
    const entry = sessions.get(previewPartitionFor('known'))
    entry?.clearStorageData.mockRejectedValueOnce(new Error('storage'))
    entry?.clearCache.mockRejectedValueOnce(new Error('cache'))
    await expect(security.clearProject('known')).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
