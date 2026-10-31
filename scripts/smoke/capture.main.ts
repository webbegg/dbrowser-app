/**
 * Real-window smoke for screenshots and console capture (phase 4, T4). Runs
 * as an Electron main entry, bundled and launched by `run.mjs capture`
 * (`pnpm smoke:capture`), with the modules `src/main/index.ts` wires
 * (preview service, webview gate, debugger leases, CDP endpoint, automation
 * sessions, guest console logs, the screenshot copier and the MCP server
 * with the preview, automation and capture tools):
 *
 * 1. "Copy screenshot" captures the guest with `capturePage` and writes a
 *    PNG to the system clipboard (its text, HTML and PNG content is saved
 *    first and restored at the end), without attaching the debugger, and
 *    again while DevTools are open;
 * 2. through the MCP endpoint only: `preview_screenshot` of the viewport,
 *    the full page and one element (valid PNGs with the expected size), a
 *    save inside the project folder, and refused escapes (`..`, an absolute
 *    path elsewhere, a symlinked folder that leads out, an existing file);
 * 3. `preview_console`: messages of every level and uncaught errors, a
 *    level filter, cursor paging, the dropped count once the 500-entry log
 *    overflows, `preview_console_clear` bounded by sequence and level, and
 *    a log emptied when the guest is replaced.
 *
 * Prints one `ok`/`FAIL` line per check and exits non-zero on a failure.
 */
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  BrowserWindow,
  ClipboardItem,
  app,
  clipboard,
  session,
  webContents,
  type WebContents
} from 'electron'

import { PREVIEW_WEBVIEW_PREFERENCES } from '../../src/shared/contracts/preview'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '../../src/shared/keybindings'
import { createAutomationSessions } from '../../src/main/automation/automationSessions'
import { createCdpEndpoint } from '../../src/main/automation/cdpEndpoint'
import { createDebuggerLeases } from '../../src/main/automation/debuggerLease'
import { createPlaywrightConnector } from '../../src/main/automation/playwrightConnection'
import { DEFAULT_ACTION_TIMEOUT_MS } from '../../src/main/mcp/automationToolInputs'
import { registerAutomationTools } from '../../src/main/mcp/automationTools'
import { registerCaptureTools } from '../../src/main/mcp/captureTools'
import { createMcpConfigStore, MCP_CONFIG_FILE_NAME } from '../../src/main/mcp/mcpConfigStore'
import { createMcpHttpServer } from '../../src/main/mcp/mcpHttpServer'
import { registerPreviewTools } from '../../src/main/mcp/previewTools'
import { pngSize } from '../../src/main/mcp/screenshots'
import { createGuestConsoles } from '../../src/main/preview/guestConsoles'
import { createScreenshotCopier } from '../../src/main/preview/guestScreenshot'
import { createPreviewService } from '../../src/main/preview/previewService'
import { createWebviewSecurity, previewPartitionFor } from '../../src/main/preview/webviewSecurity'
import { saveClipboard } from './clipboardSnapshot'

const PROJECT_ID = 'smoke-project'
const ACTIVE_WORKSPACE = { projectId: PROJECT_ID, title: 'Smoke' }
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

const TEST_PAGE = `<!doctype html><title>Capture Smoke</title>
<style>html, body { margin: 0 } body { height: 3000px; background: #f4f4f4 }
#box { position: absolute; top: 20px; left: 30px; width: 120px; height: 40px; background: #36c }</style>
<div id="box"></div>`

interface ToolResult {
  readonly isError: boolean
  readonly text: string
  readonly image: string | null
  readonly structured: Record<string, unknown> | undefined
}

interface ConsoleEntry {
  readonly seq: number
  readonly level: string
  readonly text: string
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

async function clipboardPngBytes(): Promise<number> {
  const items = await clipboard.read()
  const item = items.find((candidate) => candidate.types.includes('image/png'))
  if (!item) return 0
  const blob = (await item.getType('image/png')) as Blob
  return blob.size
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
    res.end(TEST_PAGE)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const pagePort = (server.address() as AddressInfo).port
  const hostUrl = `http://127.0.0.1:${pagePort}/host`

  const directory = await realpath(await mkdtemp(join(tmpdir(), 'dbrowser-capture-smoke-')))
  const projectRoot = join(directory, 'project')
  const outside = join(directory, 'outside')
  await mkdir(projectRoot)
  await mkdir(outside)
  await symlink(outside, join(projectRoot, 'link-out'))

  // The wiring of `src/main/index.ts`.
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
  const consoles = createGuestConsoles({ guestFor: (projectId) => preview.guestFor(projectId) })
  preview.onGuestChange((projectId) => consoles.guestChanged(projectId))
  const copyScreenshot = createScreenshotCopier({
    guestFor: (projectId) => preview.guestFor(projectId),
    writeImage: (image) =>
      clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())]) })
      ])
  })
  const sessions = createAutomationSessions({
    connect: createPlaywrightConnector({
      url: (projectId) => endpoint.url(projectId),
      actionTimeoutMs: DEFAULT_ACTION_TIMEOUT_MS
    })
  })
  const mcpServer = createMcpHttpServer({
    config: createMcpConfigStore({ filePath: join(directory, MCP_CONFIG_FILE_NAME) }),
    serverInfo: { name: 'dbrowser', version: app.getVersion() },
    registerTools: (mcp) => {
      const openProjectIds = (): string[] => preview.openGuests().map((guest) => guest.projectId)
      registerPreviewTools(mcp, {
        guests: () => preview.openGuests(),
        activeWorkspace: async () => ACTIVE_WORKSPACE
      })
      registerAutomationTools(mcp, {
        openProjectIds,
        activeWorkspace: async () => ACTIVE_WORKSPACE,
        sessions
      })
      registerCaptureTools(mcp, {
        openProjectIds,
        activeWorkspace: async () => ACTIVE_WORKSPACE,
        sessions,
        projectRoot: async (projectId) => (projectId === PROJECT_ID ? projectRoot : null),
        consoles
      })
    }
  })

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
  const nextGuest = (): Promise<WebContents> =>
    new Promise((resolve) => {
      window.webContents.once('did-attach-webview', (_event, guest) => {
        guest.once('did-finish-load', () => resolve(guest))
      })
    })
  const firstGuest = nextGuest()
  await window.loadURL(hostUrl)
  const guest = await firstGuest
  await preview.register({ projectId: PROJECT_ID, webContentsId: guest.id }, window.webContents)
  check('guest registered', preview.guestFor(PROJECT_ID) === guest)

  const savedClipboard = await saveClipboard()
  const client = new Client({ name: 'dbrowser-capture-smoke', version: '1.0.0' })
  try {
    // 1. Copy screenshot, without the debugger.
    clipboard.clear()
    const copied = await copyScreenshot(PROJECT_ID)
    check('copy screenshot', copied.ok, JSON.stringify(copied))
    const clipboardBytes = await clipboardPngBytes()
    check('the clipboard holds a PNG', clipboardBytes > 0, `${clipboardBytes} bytes`)
    check('copying did not attach the debugger', !guest.debugger.isAttached())

    guest.openDevTools({ mode: 'detach' })
    await until(() => guest.isDevToolsOpened())
    clipboard.clear()
    const copiedWithDevTools = await copyScreenshot(PROJECT_ID)
    check(
      'copy screenshot with DevTools open',
      copiedWithDevTools.ok,
      JSON.stringify(copiedWithDevTools)
    )
    check('the clipboard holds a PNG again', (await clipboardPngBytes()) > 0)
    guest.closeDevTools()
    await until(() => !guest.isDevToolsOpened())

    // 2. Screenshots through the MCP endpoint.
    const status = await mcpServer.start()
    const connection = mcpServer.connection()
    check('server running', status.state === 'running', status.error ?? '')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(connection?.url ?? ''), {
        requestInit: { headers: { Authorization: `Bearer ${connection?.token}` } }
      })
    )
    const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
      const result = await client.callTool({ name, arguments: args })
      const content = result.content as Array<{ type: string; text?: string; data?: string }>
      return {
        isError: result.isError === true,
        text: content.map((item) => item.text ?? '').join('\n'),
        image: content.find((item) => item.type === 'image')?.data ?? null,
        structured: result.structuredContent as Record<string, unknown> | undefined
      }
    }
    const { tools } = await client.listTools()
    const names = new Set(tools.map((tool) => tool.name))
    check(
      'capture tools are listed',
      names.has('preview_screenshot') &&
        names.has('preview_console') &&
        names.has('preview_console_clear')
    )
    check(
      'preview_console_clear is marked destructive',
      tools.find((tool) => tool.name === 'preview_console_clear')?.annotations?.destructiveHint ===
        true
    )
    check(
      'preview_console is read-only',
      tools.find((tool) => tool.name === 'preview_console')?.annotations?.readOnlyHint === true
    )

    const sizeOf = (result: ToolResult): string => {
      if (result.image === null) return 'no image'
      const bytes = Buffer.from(result.image, 'base64')
      if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'not a PNG'
      const size = pngSize(bytes)
      return size ? `${size.width}x${size.height}` : 'no size'
    }
    const viewport = await call('preview_screenshot')
    check(
      'viewport screenshot is an 800x600 PNG',
      sizeOf(viewport) === '800x600',
      `${sizeOf(viewport)} ${viewport.text}`
    )
    check('the result reports the size', viewport.text.includes('800×600'), viewport.text)

    const fullPage = await call('preview_screenshot', { fullPage: true })
    // The width is the viewport's less a vertical scrollbar, if the platform shows one.
    check(
      'full-page screenshot is 3000 px tall',
      /^(7[6-9]\d|800)x3000$/.test(sizeOf(fullPage)),
      `${sizeOf(fullPage)} ${fullPage.text}`
    )

    const element = await call('preview_screenshot', { selector: '#box' })
    check(
      'element screenshot is 120x40',
      sizeOf(element) === '120x40',
      `${sizeOf(element)} ${element.text}`
    )

    const saved = await call('preview_screenshot', { savePath: 'shots/viewport.png' })
    const savedFile = await readFile(join(projectRoot, 'shots/viewport.png')).catch(() => null)
    check(
      'savePath writes inside the project',
      !saved.isError && savedFile !== null && savedFile.subarray(0, 8).equals(PNG_SIGNATURE),
      saved.text
    )
    const again = await call('preview_screenshot', { savePath: 'shots/viewport.png' })
    check('an existing file is not overwritten', again.isError, again.text)
    const escapes = ['../escape.png', join(outside, 'absolute.png'), 'link-out/deep/escape.png']
    for (const savePath of escapes) {
      const refused = await call('preview_screenshot', { savePath })
      check(`savePath ${savePath} refused`, refused.isError, refused.text)
    }
    const leaked = await lstat(join(outside, 'deep')).then(
      () => true,
      () => false
    )
    check('nothing was created outside the project', !leaked)

    // 3. Console capture.
    await call('preview_evaluate', {
      expression: `() => {
        console.debug('debug message'); console.log('log message'); console.info('info message');
        console.warn('warn message'); console.error('error message');
        setTimeout(() => { throw new Error('uncaught boom') });
        Promise.reject(new Error('rejected boom'));
      }`
    })
    const levels = async (): Promise<ConsoleEntry[]> =>
      ((await call('preview_console', { limit: 500 })).structured?.['entries'] ??
        []) as ConsoleEntry[]
    await until(() => false, 300)
    const entries = await levels()
    const textsAt = (level: string): string[] =>
      entries.filter((entry) => entry.level === level).map((entry) => entry.text)
    check('debug captured', textsAt('debug').includes('debug message'), JSON.stringify(entries))
    check(
      'log and info captured as info',
      ['log message', 'info message'].every((text) => textsAt('info').includes(text))
    )
    check('warn captured as warning', textsAt('warning').includes('warn message'))
    check('error captured', textsAt('error').includes('error message'))
    check(
      'uncaught error captured',
      textsAt('error').some((text) => text.includes('uncaught boom')),
      textsAt('error').join(' | ')
    )
    check(
      'unhandled rejection captured',
      textsAt('error').some((text) => text.includes('rejected boom'))
    )

    const errorsOnly = await call('preview_console', { level: 'error' })
    const errorEntries = (errorsOnly.structured?.['entries'] ?? []) as ConsoleEntry[]
    check(
      'level filter',
      errorEntries.length >= 3 && errorEntries.every((entry) => entry.level === 'error')
    )

    const page1 = await call('preview_console', { limit: 2 })
    const cursor1 = page1.structured?.['cursor'] as number
    const page2 = await call('preview_console', { limit: 2, since: cursor1 })
    const seqs = [
      ...((page1.structured?.['entries'] ?? []) as ConsoleEntry[]),
      ...((page2.structured?.['entries'] ?? []) as ConsoleEntry[])
    ].map((entry) => entry.seq)
    check(
      'cursor paging',
      page1.structured?.['more'] === true && JSON.stringify(seqs) === JSON.stringify([1, 2, 3, 4]),
      JSON.stringify(seqs)
    )

    const before = (await call('preview_console')).structured?.['cursor'] as number
    await call('preview_evaluate', {
      expression: '() => { for (let i = 0; i < 600; i++) console.log(`flood ${i}`) }'
    })
    await until(() => false, 300)
    const flood = await call('preview_console', { since: before, limit: 1 })
    check(
      'overflow reports dropped entries',
      (flood.structured?.['dropped'] as number) >= 100,
      flood.text.split('\n')[0]
    )
    check(
      'the oldest kept entry is after the dropped ones',
      ((flood.structured?.['entries'] ?? []) as ConsoleEntry[])[0]?.text === 'flood 100',
      flood.text.split('\n')[1]
    )

    const firstPage = await call('preview_console', { limit: 1 })
    const firstCursor = firstPage.structured?.['cursor'] as number
    const partial = await call('preview_console_clear', { through: firstCursor })
    const afterPartial = (await call('preview_console')).structured?.['entries'] as ConsoleEntry[]
    check(
      'clear forgets only what was read',
      !partial.isError &&
        partial.structured?.['cleared'] === 1 &&
        afterPartial.length > 0 &&
        afterPartial.every((entry) => entry.seq > firstCursor),
      partial.text
    )
    // Empty the log, then clear only the errors a level-filtered read returned.
    const everything = await call('preview_console', { limit: 500 })
    await call('preview_console_clear', { through: everything.structured?.['cursor'] as number })
    await call('preview_evaluate', {
      expression: "() => { console.warn('skipped warning'); console.error('handled error') }"
    })
    await until(() => false, 200)
    const errorsRead = await call('preview_console', { level: 'error' })
    await call('preview_console_clear', {
      through: errorsRead.structured?.['cursor'] as number,
      level: 'error'
    })
    const afterLevelClear = await call('preview_console')
    const leftTexts = ((afterLevelClear.structured?.['entries'] ?? []) as ConsoleEntry[]).map(
      (entry) => entry.text
    )
    check(
      'a level-filtered clear keeps the messages the read skipped',
      JSON.stringify(leftTexts) === JSON.stringify(['skipped warning']),
      leftTexts.join(' | ')
    )
    const newest = afterLevelClear.structured?.['cursor'] as number
    const refused = await call('preview_console_clear', { through: newest + 10 })
    await call('preview_console_clear', { through: newest })
    const afterClear = await call('preview_console')
    check(
      'clear through the cursor empties the log; past the newest is refused',
      refused.isError === true &&
        ((afterClear.structured?.['entries'] ?? []) as ConsoleEntry[]).length === 0,
      afterClear.text
    )

    await call('preview_evaluate', { expression: "() => console.log('before replacement')" })
    await until(() => false, 200)
    const cursorBefore = (await call('preview_console')).structured?.['cursor'] as number
    // Replace the guest: a new <webview> registers for the project.
    const replacement = nextGuest()
    await window.webContents.executeJavaScript(`(() => {
      const old = document.getElementById('w'); const next = old.cloneNode(); next.id = 'w2'; old.remove(); document.body.append(next)
    })()`)
    const newGuest = await replacement
    await preview.register(
      { projectId: PROJECT_ID, webContentsId: newGuest.id },
      window.webContents
    )
    // The new page may log on its own (Electron's development warning).
    const replaced = await call('preview_console')
    const kept = (replaced.structured?.['entries'] ?? []) as ConsoleEntry[]
    check(
      'the log is cleared when the guest is replaced',
      kept.every((entry) => entry.seq > cursorBefore && entry.text !== 'before replacement') &&
        (replaced.structured?.['cursor'] as number) >= cursorBefore,
      replaced.text.slice(0, 300)
    )
    await call('preview_evaluate', { expression: "() => console.log('on the new guest')" })
    await until(() => false, 200)
    const fresh = (await call('preview_console', { since: cursorBefore })).structured?.[
      'entries'
    ] as ConsoleEntry[]
    check(
      'the new guest is logged',
      fresh?.some((entry) => entry.text === 'on the new guest') === true,
      JSON.stringify(fresh)
    )
  } finally {
    await client.close().catch(() => undefined)
    await sessions.closeAll()
    await endpoint.close()
    await mcpServer.close()
    consoles.dispose()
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
