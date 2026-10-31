/**
 * Real-window smoke for element pick and the IPC sender check (phase 4,
 * T5). Runs as an Electron main entry, bundled with the guest preload and
 * launched by `run.mjs pick` (`pnpm smoke:pick`), with the modules
 * `src/main/index.ts` wires: the trusted IPC wrapper and the real
 * `registerIpcHandlers`, the webview gate with main's guest preload, the
 * preview service, element picks and the MCP server with the pick tool.
 *
 * The host window plays the app window (registered as a trusted sender);
 * the guest loads a page with a strict CSP and a fake React fiber on its
 * button. The smoke checks that:
 *
 * 1. the guest attached sandboxed, isolated, without Node, with main's
 *    preload, and the page sees no Node or preload globals;
 * 2. a pick started through the real IPC path shows the picker, a real
 *    click (`sendInputEvent`) picks the button without the page's own
 *    handlers firing, and the payload's selector resolves to it, with the
 *    React component chain and source; the description reaches the
 *    clipboard (its text, HTML and PNG content restored afterwards);
 * 3. a forged `postMessage` from the page is ignored, Escape and the
 *    toolbar's cancel end a pick and remove the picker;
 * 4. `preview_picked_element` over the MCP HTTP endpoint returns the pick;
 * 5. a guest with IPC access (a session preload added by this smoke only)
 *    is refused by every app channel: an invoke rejects, a sync send gets
 *    the safe value, a send is dropped; the app window is accepted.
 *
 * Prints one `ok`/`FAIL` line per check and exits non-zero on a failure.
 */
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  BrowserWindow,
  app,
  clipboard,
  ipcMain,
  session,
  webContents,
  type WebContents,
  type WebPreferences
} from 'electron'

import { IPC_CHANNELS } from '../../src/shared/contracts/ipc'
import type { PickedElement, PreviewPickEvent } from '../../src/shared/contracts/pick'
import { PREVIEW_WEBVIEW_PREFERENCES } from '../../src/shared/contracts/preview'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '../../src/shared/keybindings'
import {
  registerIpcHandlers,
  type IpcHandlerDependencies
} from '../../src/main/ipc/registerIpcHandlers'
import { createAppSenders, createTrustedIpc } from '../../src/main/ipc/trustedIpc'
import { createMcpConfigStore, MCP_CONFIG_FILE_NAME } from '../../src/main/mcp/mcpConfigStore'
import { createMcpHttpServer } from '../../src/main/mcp/mcpHttpServer'
import { registerPickTools } from '../../src/main/mcp/pickTools'
import { createElementPicks } from '../../src/main/preview/elementPick'
import { resolveGuestPreload } from '../../src/main/preview/guestPreload'
import { createPreviewService } from '../../src/main/preview/previewService'
import { createWebviewSecurity, previewPartitionFor } from '../../src/main/preview/webviewSecurity'
import { saveClipboard } from './clipboardSnapshot'

const PROJECT_ID = 'smoke-project'
const ACTIVE_WORKSPACE = { projectId: PROJECT_ID, title: 'Smoke' }
const PARTITION = previewPartitionFor(PROJECT_ID)
const ROGUE_CHANNEL = 'smoke:rogue-guest'
const CSP = "default-src 'none'; script-src 'nonce-smoke'; style-src 'self'"

let failures = 0
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === '' ? '' : ` — ${String(detail)}`}`)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
async function until(condition: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) return false
    await sleep(25)
  }
  return true
}

/** The page: two buttons without ids, page handlers that count, a fake React fiber. */
const TEST_PAGE = `<!doctype html><title>Pick Smoke</title>
<main id="app"><ul><li><button>Cancel</button></li><li><button>Save changes</button></li></ul></main>
<script nonce="smoke">
  window.pageEvents = { click: 0, mousedown: 0, escape: 0, moves: 0 }
  window.addEventListener('mousemove', () => window.pageEvents.moves++, true)
  const button = document.querySelectorAll('button')[1]
  button.addEventListener('click', () => window.pageEvents.click++)
  button.addEventListener('mousedown', () => window.pageEvents.mousedown++)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.pageEvents.escape++
  })
  function SaveButton() {}
  function App() {}
  const Toolbar = { $$typeof: Symbol.for('react.memo'), type: { displayName: 'Toolbar' } }
  button['__reactFiber$smoke'] = {
    type: 'button',
    _debugSource: { fileName: 'src/SaveButton.tsx', lineNumber: 7, columnNumber: 5 },
    return: { type: SaveButton, return: { type: 'li', return: { type: Toolbar, return: { type: App, return: null } } } }
  }
</script>`

/** The app window's stand-in bridge: raw IPC to exercise the trusted handlers. */
const HOST_PRELOAD = `const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('smokeIpc', {
  invoke: (channel, input) => ipcRenderer.invoke(channel, input)
})`

/** A guest with IPC access, as a compromised guest renderer would have. */
const ROGUE_PRELOAD = `const { ipcRenderer } = require('electron')
const report = (result) => ipcRenderer.send(${JSON.stringify(ROGUE_CHANNEL)}, result)
report({ kind: 'process', sandboxed: process.sandboxed, contextIsolated: process.contextIsolated })
report({ kind: 'sync', value: ipcRenderer.sendSync(${JSON.stringify(IPC_CHANNELS.getWindowFullscreenState)}) })
ipcRenderer.send(${JSON.stringify(IPC_CHANNELS.terminalWrite)}, { terminalId: 'term-1', data: 'echo pwned\\n' })
ipcRenderer.invoke(${JSON.stringify(IPC_CHANNELS.terminalList)}, { projectId: ${JSON.stringify(PROJECT_ID)} }).then(
  (value) => report({ kind: 'invoke', ok: true, value }),
  (error) => report({ kind: 'invoke', ok: false, message: String(error && error.message) })
)
ipcRenderer.invoke(${JSON.stringify(IPC_CHANNELS.previewPickStart)}, { projectId: ${JSON.stringify(PROJECT_ID)} }).then(
  () => report({ kind: 'pick', ok: true }),
  (error) => report({ kind: 'pick', ok: false, message: String(error && error.message) })
)`

/** Any dependency the smoke does not use: callable, chainable, never a thenable. */
function unused(): unknown {
  const target = (): unknown => proxy
  const proxy: unknown = new Proxy(target, {
    get: (_target, key) => (key === 'then' ? undefined : proxy),
    apply: () => []
  })
  return proxy
}

/** `known`, with every other member of `T` an unused stand-in. */
function withUnused<T extends object>(known: Partial<T>): T {
  return new Proxy(known, {
    get: (target, key) => (key in target ? target[key as keyof T] : unused())
  }) as T
}

interface RogueReport {
  readonly kind: string
  readonly [key: string]: unknown
}

async function run(): Promise<void> {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const port = (server.address() as AddressInfo).port
    if (req.url === '/host') {
      res.end(`<!doctype html><title>Host</title><body style="margin:0">
<webview id="w" partition="${PARTITION}" webpreferences="${PREVIEW_WEBVIEW_PREFERENCES}"
  src="http://127.0.0.1:${port}/app" style="display:flex;width:800px;height:600px"></webview>`)
      return
    }
    res.setHeader('Content-Security-Policy', CSP)
    res.end(TEST_PAGE)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const pagePort = (server.address() as AddressInfo).port
  const hostUrl = `http://127.0.0.1:${pagePort}/host`

  const directory = await mkdtemp(join(tmpdir(), 'dbrowser-pick-smoke-'))
  const hostPreload = join(directory, 'host-preload.js')
  const roguePreload = join(directory, 'rogue-preload.js')
  await writeFile(hostPreload, HOST_PRELOAD)
  await writeFile(roguePreload, ROGUE_PRELOAD)
  const savedClipboard = await saveClipboard()

  // The wiring of `src/main/index.ts`.
  const guestPreload = resolveGuestPreload(__dirname, existsSync)
  check('the guest preload was built', guestPreload !== null, guestPreload ?? 'missing')
  const preview = createPreviewService({
    fromId: (id) => webContents.fromId(id) ?? null,
    sessionFor: (partition) => session.fromPartition(partition),
    isKnownProject: (projectId) => projectId === PROJECT_ID,
    emit: () => undefined,
    emitShortcut: () => undefined,
    platform: process.platform,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS
  })
  const events: PreviewPickEvent[] = []
  const picks = createElementPicks({
    guestFor: (projectId) => preview.guestFor(projectId),
    available: guestPreload !== null,
    copyText: (text) => clipboard.writeText(text),
    emit: (event) => events.push(event),
    newActivationId: () => randomBytes(16).toString('hex')
  })
  preview.onGuestChange((projectId) => picks.guestChanged(projectId))

  const appSenders = createAppSenders()
  const refusals: string[] = []
  const terminalCalls: string[] = []
  registerIpcHandlers(
    withUnused<IpcHandlerDependencies>({
      ipc: createTrustedIpc({
        ipcMain,
        isTrusted: (event) => appSenders.isTrusted(event),
        warn: (message) => refusals.push(message)
      }),
      previewPick: picks,
      terminals: withUnused<IpcHandlerDependencies['terminals']>({
        list: () => {
          terminalCalls.push('list')
          return []
        },
        write: () => {
          terminalCalls.push('write')
          return true
        }
      })
    })
  )

  const rogue: RogueReport[] = []
  ipcMain.on(ROGUE_CHANNEL, (_event, report: RogueReport) => rogue.push(report))
  session.fromPartition(PARTITION).registerPreloadScript({ type: 'frame', filePath: roguePreload })

  const mcpServer = createMcpHttpServer({
    config: createMcpConfigStore({ filePath: join(directory, MCP_CONFIG_FILE_NAME) }),
    serverInfo: { name: 'dbrowser', version: app.getVersion() },
    registerTools: (mcp) =>
      registerPickTools(mcp, {
        latest: (projectId) => picks.latest(projectId),
        activeWorkspace: async () => ACTIVE_WORKSPACE
      })
  })
  const client = new Client({ name: 'dbrowser-pick-smoke', version: '1.0.0' })

  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      webviewTag: true,
      preload: hostPreload
    }
  })
  createWebviewSecurity({
    isKnownPartition: (partition) => partition === PARTITION,
    guestPreload,
    openExternal: () => undefined,
    sessionFor: (partition) => session.fromPartition(partition)
  }).attach(window.webContents, hostUrl)
  appSenders.register(window.webContents, hostUrl)
  // Registered after the gate, so it sees the hardened preferences.
  let attachedPreferences: WebPreferences | null = null
  window.webContents.on('will-attach-webview', (_event, webPreferences) => {
    attachedPreferences = { ...webPreferences }
  })
  const guestReady = new Promise<WebContents>((resolve) => {
    window.webContents.once('did-attach-webview', (_event, guest) => {
      guest.once('did-finish-load', () => resolve(guest))
    })
  })

  try {
    await window.loadURL(hostUrl)
    const guest = await guestReady
    await preview.register({ projectId: PROJECT_ID, webContentsId: guest.id }, window.webContents)
    const inGuest = <T>(code: string): Promise<T> => guest.executeJavaScript(code) as Promise<T>
    const fromHost = <T>(channel: string, input: unknown): Promise<T> =>
      window.webContents.executeJavaScript(
        `window.smokeIpc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(input)})`
      ) as Promise<T>
    const pickerShown = (): Promise<boolean> =>
      inGuest('document.querySelector("dbrowser-element-picker") !== null')
    // A fresh guest drops its first input events: move until the page sees
    // the pointer (its window capture listener runs before the picker's).
    const hover = async (x: number, y: number): Promise<boolean> => {
      const before = (await inGuest<{ moves: number }>('window.pageEvents')).moves
      for (let attempt = 0; attempt < 40; attempt++) {
        guest.sendInputEvent({ type: 'mouseMove', x: x + (attempt % 2), y })
        await sleep(50)
        if ((await inGuest<{ moves: number }>('window.pageEvents')).moves > before) {
          guest.sendInputEvent({ type: 'mouseMove', x, y })
          await sleep(50)
          return true
        }
      }
      return false
    }
    // 1. Isolation.
    const prefs = attachedPreferences as WebPreferences | null
    check(
      'the guest attached sandboxed, isolated, without Node, with main preload',
      prefs?.sandbox === true &&
        prefs.contextIsolation === true &&
        prefs.nodeIntegration === false &&
        prefs.preload === guestPreload,
      JSON.stringify(prefs)
    )
    check(
      'the page sees no Node, preload or ipc globals',
      (await inGuest<string>(
        '[typeof require, typeof process, typeof ipcRenderer, typeof window.electron].join()'
      )) === 'undefined,undefined,undefined,undefined'
    )

    // 2. Pick through the real IPC path.
    await fromHost(IPC_CHANNELS.previewPickStart, { projectId: PROJECT_ID })
    check('pick start resolves for the app window', true)
    check('the picker is shown under the page CSP', await pickerShown())
    check('picking is reported', events.at(-1)?.status === 'picking', JSON.stringify(events))

    // A forged message from the page is ignored.
    await inGuest(`window.postMessage({ source: 'dbrowser-picker', nonce: 'guess', kind: 'picked',
      element: { selector: '#forged', tag: 'div', role: null, name: null, text: '', components: [],
      source: null, box: { x: 0, y: 0, width: 1, height: 1 } } }, '*')`)
    await sleep(200)
    check('a forged pick message is ignored', picks.latest(PROJECT_ID) === null)

    const point = await inGuest<{ x: number; y: number }>(`(() => {
      const r = document.querySelectorAll('button')[1].getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })()`)
    check('the pointer reaches the page', await hover(point.x, point.y))
    guest.sendInputEvent({
      type: 'mouseDown',
      x: point.x,
      y: point.y,
      button: 'left',
      clickCount: 1
    })
    guest.sendInputEvent({ type: 'mouseUp', x: point.x, y: point.y, button: 'left', clickCount: 1 })
    await until(() => picks.latest(PROJECT_ID) !== null && events.at(-1)?.status === 'picked')
    const pick = picks.latest(PROJECT_ID) as PickedElement | null
    check('a click picks the element', pick !== null, JSON.stringify(events.at(-1)))
    check(
      'the selector resolves to the clicked node',
      pick !== null &&
        (await inGuest<boolean>(
          `document.querySelectorAll(${JSON.stringify(pick.selector)}).length === 1 &&
            document.querySelector(${JSON.stringify(pick.selector)}) === document.querySelectorAll('button')[1]`
        )),
      pick?.selector
    )
    check(
      'tag, role, name, text and box are read',
      pick?.tag === 'button' &&
        pick.role === 'button' &&
        pick.name === 'Save changes' &&
        pick.text === 'Save changes' &&
        pick.box.width > 0 &&
        pick.box.height > 0,
      JSON.stringify(pick)
    )
    check(
      'the React component chain and source are present',
      JSON.stringify(pick?.components.map((component) => component.name)) ===
        '["SaveButton","Toolbar","App"]' &&
        pick?.source?.file === 'src/SaveButton.tsx' &&
        pick.source.line === 7,
      JSON.stringify(pick?.components)
    )
    check('the URL comes from the guest', pick?.url === guest.getURL(), pick?.url)
    const pageEvents = await inGuest<{ click: number; mousedown: number }>('window.pageEvents')
    check(
      "the page's own handlers did not fire",
      pageEvents.click === 0 && pageEvents.mousedown === 0,
      JSON.stringify(pageEvents)
    )
    check('the picker cleaned up after the pick', !(await pickerShown()))
    const picked = events.at(-1)
    check(
      'the pick is reported as copied',
      picked?.status === 'picked' && picked.copied,
      JSON.stringify(picked)
    )
    const copiedText = await clipboard.readText()
    check(
      'the clipboard holds the description',
      pick !== null && copiedText.includes(pick.selector) && copiedText.includes('SaveButton'),
      copiedText.slice(0, 200)
    )

    // 3. Escape and the toolbar's cancel.
    await fromHost(IPC_CHANNELS.previewPickStart, { projectId: PROJECT_ID })
    check('a second pick starts', await pickerShown())
    // Like the pointer, a dropped first key is sent again; once the picker
    // has it, it is gone and nothing more is sent.
    guest.focus()
    for (let attempt = 0; attempt < 5 && events.at(-1)?.status !== 'cancelled'; attempt++) {
      guest.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      guest.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      await until(() => events.at(-1)?.status === 'cancelled', 500)
    }
    check('Escape cancels', events.at(-1)?.status === 'cancelled', JSON.stringify(events.at(-1)))
    check('Escape removes the picker', !(await pickerShown()))
    check(
      "Escape never reaches the page's listeners",
      (await inGuest<{ escape: number }>('window.pageEvents')).escape === 0
    )
    await fromHost(IPC_CHANNELS.previewPickStart, { projectId: PROJECT_ID })
    const cancelled = await fromHost<boolean>(IPC_CHANNELS.previewPickCancel, {
      projectId: PROJECT_ID
    })
    await sleep(150)
    check('the toolbar cancel ends the pick', cancelled && !picks.isPicking(PROJECT_ID))
    check('the toolbar cancel removes the picker', !(await pickerShown()))
    check('the earlier pick is kept', picks.latest(PROJECT_ID)?.selector === pick?.selector)

    // 4. The MCP tool.
    const status = await mcpServer.start()
    const connection = mcpServer.connection()
    check('server running', status.state === 'running', status.error ?? '')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(connection?.url ?? ''), {
        requestInit: { headers: { Authorization: `Bearer ${connection?.token}` } }
      })
    )
    const { tools } = await client.listTools()
    const tool = tools.find((candidate) => candidate.name === 'preview_picked_element')
    check('preview_picked_element is listed, read-only', tool?.annotations?.readOnlyHint === true)
    const result = await client.callTool({ name: 'preview_picked_element', arguments: {} })
    const structured = result.structuredContent as { picked?: PickedElement | null } | undefined
    check(
      'preview_picked_element returns the pick',
      result.isError !== true && structured?.picked?.selector === pick?.selector,
      JSON.stringify(result).slice(0, 300)
    )

    // 5. A guest with IPC access is refused; the app window is accepted.
    await until(() => rogue.filter((report) => report.kind !== 'process').length >= 3)
    const process = rogue.find((report) => report.kind === 'process')
    check(
      'the guest renderer runs sandboxed and context-isolated',
      process?.sandboxed === true && process.contextIsolated === true,
      JSON.stringify(process)
    )
    const invoke = rogue.find((report) => report.kind === 'invoke')
    check(
      'a guest invoke of desktop:terminal-list is refused',
      invoke?.ok === false && String(invoke.message).includes('Not allowed.'),
      JSON.stringify(invoke)
    )
    const pickFromGuest = rogue.find((report) => report.kind === 'pick')
    check('a guest cannot start a pick', pickFromGuest?.ok === false, JSON.stringify(pickFromGuest))
    const sync = rogue.find((report) => report.kind === 'sync')
    check('a guest sync send gets the safe value', sync?.value === false, JSON.stringify(sync))
    check('no guest call reached the terminals', terminalCalls.length === 0, terminalCalls.join())
    check('main warned about the refused guest', refusals.length > 0, refusals[0] ?? '')
    const listed = await fromHost<unknown[]>(IPC_CHANNELS.terminalList, { projectId: PROJECT_ID })
    check(
      'the app window reaches desktop:terminal-list',
      Array.isArray(listed) && terminalCalls.join() === 'list'
    )
  } finally {
    await client.close().catch(() => undefined)
    await mcpServer.close()
    await savedClipboard.restore()
    if (savedClipboard.text !== null) {
      check('the clipboard was restored', (await clipboard.readText()) === savedClipboard.text)
    }
    await rm(directory, { recursive: true, force: true })
    window.destroy()
    server.close()
  }
}

// Closing the window must not quit before the summary.
app.on('window-all-closed', () => undefined)

app.whenReady().then(async () => {
  setTimeout(() => {
    console.log('FAIL smoke timed out')
    app.exit(1)
  }, 60_000).unref()
  try {
    await run()
  } catch (cause) {
    failures++
    console.log(
      'FAIL smoke threw —',
      cause instanceof Error ? (cause.stack ?? cause.message) : cause
    )
  }
  console.log(failures === 0 ? 'SMOKE PASSED' : `SMOKE FAILED (${failures})`)
  app.exit(failures === 0 ? 0 : 1)
})
