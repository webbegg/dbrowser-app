/**
 * Real-window smoke for the agent automation tools (phase 4, T3). Runs as an
 * Electron main entry, bundled and launched by `run.mjs automation`
 * (`pnpm smoke:automation`), with the modules `src/main/index.ts` wires
 * (preview service, webview gate, debugger leases, CDP endpoint, automation
 * sessions, MCP server with the preview and automation tools):
 *
 * 1. serves a host page and a test page from a loopback HTTP server and
 *    registers the hidden window's `<webview>` with the real preview service;
 * 2. an `@modelcontextprotocol/sdk` client drives the page only through the
 *    MCP endpoint: status, navigate (and a refused file URL), snapshot with
 *    refs, click by ref, type, press, select, hover, scroll, evaluate and
 *    wait_for, checking each effect in the guest;
 * 3. the driving push reaches the window (through a test preload that echoes
 *    `desktop:mcp-driving-changed` back to main): on with the first call,
 *    off when DevTools end the lease, on again, and off after the idle close;
 * 4. keyboard input reaches the guest, never the app's own page, even with
 *    the window unfocused and an input of the app's page focused;
 * 5. keyboard commands are answered only after the guest handled them (a
 *    slow key handler delays the answer; reads right after each key see it);
 * 6. `preview_evaluate` works on a page whose CSP forbids `eval` (strict
 *    `script-src` and Trusted Types), where the page's own `eval` throws;
 * 7. DevTools open turn a call into a tool error; after they close, the next
 *    call reconnects on a fresh endpoint URL.
 *
 * Prints one `ok`/`FAIL` line per check and exits non-zero on a failure.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { BrowserWindow, app, ipcMain, session, webContents, type WebContents } from 'electron'

import { IPC_CHANNELS } from '../../src/shared/contracts/ipc'
import { decodeMcpDrivingSnapshot } from '../../src/shared/contracts/mcp'
import { PREVIEW_WEBVIEW_PREFERENCES } from '../../src/shared/contracts/preview'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '../../src/shared/keybindings'
import { createAutomationSessions } from '../../src/main/automation/automationSessions'
import { createCdpEndpoint } from '../../src/main/automation/cdpEndpoint'
import { createDebuggerLeases } from '../../src/main/automation/debuggerLease'
import { createPlaywrightConnector } from '../../src/main/automation/playwrightConnection'
import { DEFAULT_ACTION_TIMEOUT_MS } from '../../src/main/mcp/automationToolInputs'
import { registerAutomationTools } from '../../src/main/mcp/automationTools'
import { createMcpConfigStore, MCP_CONFIG_FILE_NAME } from '../../src/main/mcp/mcpConfigStore'
import { createMcpHttpServer } from '../../src/main/mcp/mcpHttpServer'
import { registerPreviewTools } from '../../src/main/mcp/previewTools'
import { createPreviewService } from '../../src/main/preview/previewService'
import { createWebviewSecurity, previewPartitionFor } from '../../src/main/preview/webviewSecurity'

const PROJECT_ID = 'smoke-project'
const ACTIVE_WORKSPACE = { projectId: PROJECT_ID, title: 'Smoke' }
const PARTITION = previewPartitionFor(PROJECT_ID)
const IDLE_MS = 1_500
const ECHO_CHANNEL = 'smoke:driving-echo'
const CSP = "default-src 'none'; script-src 'self'; require-trusted-types-for 'script'"

const TOOLS = [
  'preview_status',
  'preview_navigate',
  'preview_snapshot',
  'preview_click',
  'preview_type',
  'preview_press',
  'preview_hover',
  'preview_select',
  'preview_scroll',
  'preview_evaluate',
  'preview_wait_for'
]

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

const TEST_PAGE = `<!doctype html><title>Automation Smoke</title>
<style>body { height: 3000px; margin: 8px }</style>
<button id="go" onclick="document.getElementById('out').textContent = 'clicked'">Go</button>
<p id="out">idle</p>
<form onsubmit="event.preventDefault(); document.getElementById('submitted').textContent = 'yes'">
<label>Name <input id="name" onkeydown="document.getElementById('pressed').textContent = event.key"></label>
</form>
<p id="pressed">none</p>
<p id="submitted">no</p>
<label>Color <select id="color"><option value="red">Red</option><option value="blue">Blue</option></select></label>
<div id="hover" onmouseenter="this.textContent = 'hovered'" style="width:120px;height:40px">hover me</div>`

/** A host-window preload that echoes the driving push back to main. */
const ECHO_PRELOAD = `const { ipcRenderer } = require('electron')
ipcRenderer.on(${JSON.stringify(IPC_CHANNELS.mcpDrivingChanged)}, (_event, payload) => {
  ipcRenderer.send(${JSON.stringify(ECHO_CHANNEL)}, payload)
})`

interface ToolText {
  readonly isError: boolean
  readonly text: string
}

async function run(): Promise<void> {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const port = (server.address() as AddressInfo).port
    if (req.url === '/host') {
      res.end(`<!doctype html><title>Host</title>
<webview id="w" partition="${PARTITION}" webpreferences="${PREVIEW_WEBVIEW_PREFERENCES}"
  src="http://127.0.0.1:${port}/start" style="width:800px;height:600px"></webview>
<input id="hostInput">`)
      return
    }
    if (req.url === '/app') {
      res.end(TEST_PAGE)
      return
    }
    if (req.url === '/csp.js') {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(
        "try { eval('1'); document.title = 'eval allowed' } catch (e) { document.title = 'eval ' + e.name }"
      )
      return
    }
    if (req.url === '/csp') {
      res.setHeader('Content-Security-Policy', CSP)
      res.end(
        '<!doctype html><title>CSP</title><p id="strict">strict</p><script src="/csp.js"></script>'
      )
      return
    }
    res.end('<!doctype html><title>Start</title><p>start</p>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const pagePort = (server.address() as AddressInfo).port
  const hostUrl = `http://127.0.0.1:${pagePort}/host`
  const appUrl = `http://127.0.0.1:${pagePort}/app`
  const cspUrl = `http://127.0.0.1:${pagePort}/csp`

  const directory = await mkdtemp(join(tmpdir(), 'dbrowser-automation-smoke-'))
  const preloadPath = join(directory, 'echo-preload.js')
  await writeFile(preloadPath, ECHO_PRELOAD)

  // The wiring of `src/main/index.ts`, with a short idle period.
  const preview = createPreviewService({
    fromId: (id) => webContents.fromId(id) ?? null,
    sessionFor: (partition) => session.fromPartition(partition),
    isKnownProject: (projectId) => projectId === PROJECT_ID,
    emit: () => undefined,
    emitShortcut: () => undefined,
    platform: process.platform,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS
  })
  const endpoint = createCdpEndpoint({
    leases: createDebuggerLeases({ guestFor: (projectId) => preview.guestFor(projectId) })
  })
  preview.onGuestChange((projectId) => endpoint.guestChanged(projectId))
  const endpointUrls: string[] = []
  const sessions = createAutomationSessions({
    connect: createPlaywrightConnector({
      url: async (projectId) => {
        const url = await endpoint.url(projectId)
        endpointUrls.push(url)
        return url
      },
      actionTimeoutMs: DEFAULT_ACTION_TIMEOUT_MS
    }),
    idleMs: IDLE_MS,
    onDrivingChange: (projectIds) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed()) continue
        window.webContents.send(IPC_CHANNELS.mcpDrivingChanged, { projectIds })
      }
    }
  })
  const mcpServer = createMcpHttpServer({
    config: createMcpConfigStore({ filePath: join(directory, MCP_CONFIG_FILE_NAME) }),
    serverInfo: { name: 'dbrowser', version: app.getVersion() },
    registerTools: (mcp) => {
      registerPreviewTools(mcp, {
        guests: () => preview.openGuests(),
        activeWorkspace: async () => ACTIVE_WORKSPACE
      })
      registerAutomationTools(mcp, {
        openProjectIds: () => preview.openGuests().map((guest) => guest.projectId),
        activeWorkspace: async () => ACTIVE_WORKSPACE,
        sessions
      })
    }
  })

  // What the window received on the driving channel.
  const driving: Array<ReadonlyArray<string>> = []
  ipcMain.on(ECHO_CHANNEL, (_event, payload: unknown) => {
    const snapshot = decodeMcpDrivingSnapshot(payload)
    if (snapshot) driving.push(snapshot.projectIds)
  })
  const lastDriving = (): string => JSON.stringify(driving.at(-1) ?? null)

  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      webviewTag: true,
      preload: preloadPath
    }
  })
  createWebviewSecurity({
    isKnownPartition: (partition) => partition === PARTITION,
    guestPreload: null,
    openExternal: () => undefined,
    sessionFor: (partition) => session.fromPartition(partition)
  }).attach(window.webContents, hostUrl)
  const guestReady = new Promise<WebContents>((resolve) => {
    window.webContents.on('did-attach-webview', (_event, guest) => {
      guest.once('did-finish-load', () => resolve(guest))
    })
  })
  await window.loadURL(hostUrl)
  const guest = await guestReady
  await preview.register({ projectId: PROJECT_ID, webContentsId: guest.id }, window.webContents)
  check('guest registered', preview.guestFor(PROJECT_ID) === guest)
  const inGuest = <T>(code: string): Promise<T> => guest.executeJavaScript(code) as Promise<T>

  const client = new Client({ name: 'dbrowser-automation-smoke', version: '1.0.0' })
  try {
    const status = await mcpServer.start()
    const connection = mcpServer.connection()
    check('server running', status.state === 'running', status.error ?? '')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(connection?.url ?? ''), {
        requestInit: { headers: { Authorization: `Bearer ${connection?.token}` } }
      })
    )
    const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolText> => {
      const result = await client.callTool({ name, arguments: args })
      const content = result.content as Array<{ type: string; text?: string }>
      return {
        isError: result.isError === true,
        text: content.map((item) => item.text ?? '').join('\n')
      }
    }

    const { tools } = await client.listTools()
    const names = new Set(tools.map((tool) => tool.name))
    check(
      'every automation tool is listed',
      TOOLS.every((name) => names.has(name)),
      [...names].join(', ')
    )
    const readOnly = tools
      .filter((tool) => tool.annotations?.readOnlyHint === true)
      .map((tool) => tool.name)
      .sort()
    check(
      'read-only hints',
      JSON.stringify(readOnly) ===
        JSON.stringify(['preview_snapshot', 'preview_status', 'preview_wait_for']),
      readOnly.join(', ')
    )

    const statusResult = await call('preview_status')
    check('status lists the project', statusResult.text.includes(PROJECT_ID), statusResult.text)
    check('status does not attach the debugger', !guest.debugger.isAttached())

    // Navigation follows the preview's URL policy.
    const refused = await call('preview_navigate', { url: 'file:///etc/passwd' })
    check('file URL refused', refused.isError, refused.text)
    check('refused navigation never connects', driving.length === 0 && endpointUrls.length === 0)
    const navigated = await call('preview_navigate', { url: appUrl })
    check('navigate', !navigated.isError && guest.getURL() === appUrl, navigated.text)
    check(
      'driving push on',
      await until(() => lastDriving() === JSON.stringify([PROJECT_ID])),
      lastDriving()
    )
    check('debugger attached while driving', guest.debugger.isAttached())

    const snapshot = await call('preview_snapshot')
    const goRef = /button "Go" \[ref=(\w+)\]/.exec(snapshot.text)?.[1]
    check('snapshot has refs', !snapshot.isError && goRef !== undefined, snapshot.text)
    console.log(`info snapshot:\n${snapshot.text}`)

    const clicked = await call('preview_click', { ref: goRef })
    check('click by ref', !clicked.isError, clicked.text)
    check(
      'click changed the page',
      (await inGuest<string>("document.getElementById('out').textContent")) === 'clicked'
    )

    // The window is hidden and its own page has an input with focus, the
    // case where the debugger would send keyboard input to the app's page.
    await window.webContents.executeJavaScript("document.getElementById('hostInput').focus()")
    const hostInput = (): Promise<string> =>
      window.webContents.executeJavaScript("document.getElementById('hostInput').value")
    const typed = await call('preview_type', { selector: '#name', text: 'Ada' })
    check(
      'type',
      !typed.isError && (await inGuest<string>("document.getElementById('name').value")) === 'Ada',
      typed.text
    )

    const pressed = await call('preview_press', { selector: '#name', key: 'Enter' })
    check(
      'press',
      !pressed.isError &&
        (await inGuest<string>("document.getElementById('pressed').textContent")) === 'Enter' &&
        (await inGuest<string>("document.getElementById('submitted').textContent")) === 'yes',
      pressed.text
    )
    check('no keystroke reached the app page', (await hostInput()) === '', await hostInput())

    const selected = await call('preview_select', { selector: '#color', values: ['blue'] })
    check(
      'select',
      !selected.isError &&
        (await inGuest<string>("document.getElementById('color').value")) === 'blue',
      selected.text
    )

    const hovered = await call('preview_hover', { selector: '#hover' })
    check(
      'hover',
      !hovered.isError &&
        (await inGuest<string>("document.getElementById('hover').textContent")) === 'hovered',
      hovered.text
    )

    const scrolled = await call('preview_scroll', { deltaY: 500 })
    check(
      'scroll',
      !scrolled.isError && (await inGuest<number>('window.scrollY')) === 500,
      scrolled.text
    )

    const title = await call('preview_evaluate', { expression: '() => document.title' })
    check('evaluate a function', title.text === '"Automation Smoke"', title.text)
    const sum = await call('preview_evaluate', { expression: '1 + 1' })
    check('evaluate an expression', sum.text === '2', sum.text)
    const thrown = await call('preview_evaluate', {
      expression: '() => { throw new Error("boom") }'
    })
    check(
      'a page error is a tool error',
      thrown.isError && thrown.text.includes('boom'),
      thrown.text
    )

    await call('preview_evaluate', {
      expression:
        "() => { setTimeout(() => { const p = document.createElement('p'); p.id = 'late'; p.textContent = 'Arrived late'; document.body.append(p) }, 300) }"
    })
    const waited = await call('preview_wait_for', { selector: '#late', text: 'Arrived late' })
    check('wait_for', !waited.isError, waited.text)
    const timedOut = await call('preview_wait_for', { selector: '#never', timeoutMs: 300 })
    check('wait_for times out as a tool error', timedOut.isError, timedOut.text)

    // Keyboard commands are answered after the guest handled the input.
    const keyboard = await sessions.run(PROJECT_ID, async (page) => {
      await page.fill('#name', '')
      let mismatches = 0
      for (let count = 1; count <= 20; count++) {
        await page.keyboard.press('x')
        const length = await page.evaluate(
          () => (document.getElementById('name') as HTMLInputElement).value.length
        )
        if (length !== count) mismatches++
      }
      await page.evaluate(() =>
        document.getElementById('name')?.addEventListener('keydown', () => {
          const start = performance.now()
          while (performance.now() - start < 50) {
            // A slow handler.
          }
        })
      )
      const started = Date.now()
      await page.keyboard.down('y')
      const downMs = Date.now() - started
      await page.keyboard.up('y')
      return { mismatches, downMs }
    })
    check('reads after each key see it', keyboard.mismatches === 0, `${keyboard.mismatches} of 20`)
    check(
      'a key is answered after the guest handled it',
      keyboard.downMs >= 45,
      `${keyboard.downMs} ms for a 50 ms handler`
    )
    check(
      'no keystroke reached the app page (again)',
      (await hostInput()) === '',
      await hostInput()
    )

    // A strict CSP blocks the page's own eval, not the agent's evaluate.
    const csp = await call('preview_navigate', { url: cspUrl })
    check('navigate to a strict-CSP page', !csp.isError, csp.text)
    const cspTitle = await call('preview_evaluate', { expression: 'document.title' })
    check('the page itself cannot eval', cspTitle.text === '"eval EvalError"', cspTitle.text)
    const cspFunction = await call('preview_evaluate', {
      expression: '() => document.getElementById("strict").textContent'
    })
    check(
      'evaluate a function under a strict CSP',
      cspFunction.text === '"strict"',
      cspFunction.text
    )
    const cspNested = await call('preview_evaluate', {
      expression: '() => [1, 2].map((n) => n * 2)'
    })
    check(
      'evaluate an expression under a strict CSP',
      !cspNested.isError && cspNested.text.replace(/\s/g, '') === '[2,4]',
      cspNested.text
    )

    const twoTargets = await call('preview_click', { ref: goRef, selector: '#go' })
    check('ref and selector together refused', twoTargets.isError, twoTargets.text)
    const unknown = await call('preview_snapshot', { projectId: 'missing' })
    check('unknown project refused', unknown.isError, unknown.text)

    // DevTools end the lease: the session drops and calls fail clearly.
    const urlsBefore = endpointUrls.length
    guest.openDevTools({ mode: 'detach' })
    check(
      'driving push off when DevTools open',
      await until(() => lastDriving() === '[]'),
      lastDriving()
    )
    await until(() => guest.isDevToolsOpened())
    const blocked = await call('preview_snapshot')
    check(
      'DevTools open: tool error',
      blocked.isError && blocked.text.includes('Close DevTools'),
      blocked.text
    )

    guest.closeDevTools()
    await until(() => !guest.isDevToolsOpened())
    const again = await call('preview_snapshot')
    check('reconnects after DevTools close', !again.isError, again.text.slice(0, 200))
    const fresh = endpointUrls.at(-1)
    check(
      'reconnect uses a fresh endpoint URL',
      endpointUrls.length > urlsBefore && fresh !== endpointUrls[urlsBefore - 1],
      `${endpointUrls.length} URLs`
    )
    check(
      'driving push on again',
      await until(() => lastDriving() === JSON.stringify([PROJECT_ID])),
      lastDriving()
    )

    // The idle close detaches the debugger.
    check(
      'driving push off after the idle period',
      await until(() => lastDriving() === '[]', IDLE_MS + 5_000),
      lastDriving()
    )
    check('debugger detached after the idle close', await until(() => !guest.debugger.isAttached()))
    console.log(`info driving pushes: ${JSON.stringify(driving)}`)
  } finally {
    await client.close().catch(() => undefined)
    await sessions.closeAll()
    await endpoint.close()
    await mcpServer.close()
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
  }, 120_000).unref()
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
