/**
 * Real-window smoke for the agent CDP endpoint (phase 4, T1). Runs as an
 * Electron main entry, bundled and launched by `run.mjs cdp-relay`
 * (`pnpm smoke:cdp`):
 *
 * 1. serves a host page and a guest page from a loopback HTTP server;
 * 2. opens a hidden window whose `<webview>` attaches on a dbrowser preview
 *    partition through the real `webviewSecurity` gate, and registers the
 *    guest with the real preview service;
 * 3. connects `playwright-core` over the CDP endpoint, reads the title,
 *    evaluates, clicks a button and reads the DOM change;
 * 4. disconnects and checks the debugger detached and the path rotated;
 * 5. checks DevTools: an open DevTools refuses a new lease, and DevTools
 *    opening during a lease ends it.
 *
 * Prints one `ok`/`FAIL` line per check and exits non-zero on a failure.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { BrowserWindow, app, session, webContents, type WebContents } from 'electron'
import { chromium } from 'playwright-core'
import WebSocket from 'ws'

import { PREVIEW_WEBVIEW_PREFERENCES } from '../../src/shared/contracts/preview'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '../../src/shared/keybindings'
import { createCdpEndpoint } from '../../src/main/automation/cdpEndpoint'
import { createDebuggerLeases } from '../../src/main/automation/debuggerLease'
import { createPreviewService } from '../../src/main/preview/previewService'
import { createWebviewSecurity, previewPartitionFor } from '../../src/main/preview/webviewSecurity'

const PROJECT_ID = 'smoke-project'
const PARTITION = previewPartitionFor(PROJECT_ID)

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

async function run(): Promise<void> {
  const guestPage = `<!doctype html><title>Smoke Page</title>
<button id="go" onclick="document.getElementById('out').textContent = 'clicked'">Go</button>
<p id="out">idle</p>`
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (req.url === '/host') {
      res.end(`<!doctype html><title>Host</title>
<webview id="w" partition="${PARTITION}" webpreferences="${PREVIEW_WEBVIEW_PREFERENCES}"
  src="http://127.0.0.1:${(server.address() as AddressInfo).port}/page"
  style="width:800px;height:600px"></webview>`)
      return
    }
    res.end(guestPage)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const hostUrl = `http://127.0.0.1:${port}/host`

  const preview = createPreviewService({
    fromId: (id) => webContents.fromId(id) ?? null,
    sessionFor: (partition) => session.fromPartition(partition),
    isKnownProject: (projectId) => projectId === PROJECT_ID,
    emit: () => undefined,
    emitShortcut: () => undefined,
    platform: process.platform,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS
  })
  const leases = createDebuggerLeases({ guestFor: (projectId) => preview.guestFor(projectId) })
  const endpoint = createCdpEndpoint({ leases })
  preview.onGuestChange((projectId) => endpoint.guestChanged(projectId))

  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: { sandbox: true, contextIsolation: true, webviewTag: true }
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
  window.webContents.on('did-fail-load', (_e, code, description) =>
    console.log(`info host failed to load: ${code} ${description}`)
  )
  await window.loadURL(hostUrl)
  console.log('info host page loaded')
  const guest = await guestReady
  console.log('info guest page loaded')
  await preview.register({ projectId: PROJECT_ID, webContentsId: guest.id }, window.webContents)
  check('guest registered', preview.guestFor(PROJECT_ID) === guest)
  check('debugger idle before any client', !guest.debugger.isAttached())

  // Connect, drive, disconnect.
  const url = await endpoint.url(PROJECT_ID)
  check('endpoint url', /^ws:\/\/127\.0\.0\.1:\d+\/cdp\/[A-Za-z0-9_-]{43}$/.test(url), url)
  const browser = await chromium.connectOverCDP(url, { timeout: 15_000 })
  check('debugger attached while connected', guest.debugger.isAttached())
  const page = browser.contexts()[0]?.pages()[0]
  check('one page in the default context', page !== undefined)
  if (page) {
    check('page.title()', (await page.title()) === 'Smoke Page', await page.title())
    check('page.evaluate(1+1)', (await page.evaluate(() => 1 + 1)) === 2)
    await page.click('#go')
    const text = await page.textContent('#out')
    check('click changes the DOM', text === 'clicked', text)
  }
  const started = Date.now()
  await Promise.race([browser.close(), sleep(5000)])
  check('browser.close() returns', Date.now() - started < 5000, `${Date.now() - started} ms`)
  check(
    'debugger detached after disconnect',
    await until(() => !guest.debugger.isAttached() && leases.clientCount(PROJECT_ID) === 0)
  )
  const rotated = await endpoint.url(PROJECT_ID)
  check('path rotated after the lease ended', rotated !== url)

  // A foreign Host is refused before any lease.
  const status = await new Promise<number | string>((resolve) => {
    const socket = new WebSocket(rotated, { headers: { Host: 'attacker.example' } })
    socket.once('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0))
    socket.once('open', () => resolve('open'))
    socket.once('error', (cause) => resolve(cause.message))
  })
  check('foreign Host refused', status === 403, status)
  check('no lease from the refused upgrade', !guest.debugger.isAttached())

  // DevTools during a lease end it.
  const second = await chromium.connectOverCDP(await endpoint.url(PROJECT_ID), { timeout: 15_000 })
  const disconnected = new Promise<void>((resolve) => second.once('disconnected', () => resolve()))
  guest.openDevTools({ mode: 'detach' })
  check(
    'opening DevTools disconnects the client',
    await Promise.race([disconnected.then(() => true), sleep(5000).then(() => false)])
  )
  check('debugger released for DevTools', await until(() => !guest.debugger.isAttached()))
  await until(() => guest.isDevToolsOpened())

  // DevTools open refuse a new lease.
  const refused = await endpoint.url(PROJECT_ID).then(
    () => 'accepted',
    (cause: { code?: string }) => cause.code ?? String(cause)
  )
  check('DevTools open: url() refuses', refused === 'DEVTOOLS_OPEN', refused)
  let rawAttach = 'attached'
  try {
    guest.debugger.attach('1.3')
    guest.debugger.detach()
  } catch (cause) {
    rawAttach = cause instanceof Error ? cause.message : String(cause)
  }
  console.log(`info Electron debugger.attach with DevTools open: ${rawAttach}`)

  // DevTools closed: a new lease attaches again.
  guest.closeDevTools()
  await until(() => !guest.isDevToolsOpened())
  const third = await chromium.connectOverCDP(await endpoint.url(PROJECT_ID), { timeout: 15_000 })
  check(
    'reconnects after DevTools close',
    (await third.contexts()[0]?.pages()[0]?.title()) === 'Smoke Page'
  )

  // Destroying the guest ends the lease.
  const gone = new Promise<void>((resolve) => third.once('disconnected', () => resolve()))
  await window.webContents.executeJavaScript("document.getElementById('w').remove()")
  check(
    'removing the webview disconnects the client',
    await Promise.race([gone.then(() => true), sleep(5000).then(() => false)])
  )

  check('guest forgotten', await until(() => preview.guestFor(PROJECT_ID) === null))
  window.destroy()
  await endpoint.close()
  server.close()
}

// Closing the window must not quit before the summary.
app.on('window-all-closed', () => undefined)

app.whenReady().then(async () => {
  console.log('info app ready')
  setTimeout(() => {
    console.log('FAIL smoke timed out')
    app.exit(1)
  }, 90_000).unref()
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
