/**
 * Real-window smoke for dbrowser's MCP server (phase 4, T2). Runs as an
 * Electron main entry, bundled and launched by `run.mjs mcp`
 * (`pnpm smoke:mcp`), with the modules `src/main/index.ts` wires (preview
 * service, webview gate, config store, MCP server, preview tools):
 *
 * 1. serves a host page and a guest page from a loopback HTTP server, and
 *    registers the hidden window's `<webview>` with the real preview service;
 * 2. starts the MCP server with its file in a temporary directory and checks
 *    the file mode;
 * 3. an `@modelcontextprotocol/sdk` client with the token lists the tools and
 *    calls `preview_status`, which reports the guest's URL and title without
 *    attaching the debugger;
 * 4. a request without the token gets 401, a foreign `Host` gets 403;
 * 5. a restart reuses the port.
 *
 * Prints one `ok`/`FAIL` line per check and exits non-zero on a failure.
 */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { BrowserWindow, app, session, webContents, type WebContents } from 'electron'

import { PREVIEW_WEBVIEW_PREFERENCES } from '../../src/shared/contracts/preview'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '../../src/shared/keybindings'
import { MCP_CONFIG_FILE_NAME, createMcpConfigStore } from '../../src/main/mcp/mcpConfigStore'
import { createMcpHttpServer, type McpHttpServer } from '../../src/main/mcp/mcpHttpServer'
import { registerPreviewTools } from '../../src/main/mcp/previewTools'
import { createPreviewService } from '../../src/main/preview/previewService'
import { createWebviewSecurity, previewPartitionFor } from '../../src/main/preview/webviewSecurity'

const PROJECT_ID = 'smoke-project'
const PARTITION = previewPartitionFor(PROJECT_ID)

let failures = 0
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === '' ? '' : ` — ${String(detail)}`}`)
}

/** A raw POST so the smoke controls every header (fetch forbids `Host`). */
function post(port: number, headers: Record<string, string>): Promise<number | string> {
  return new Promise((resolve) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...headers
        }
      },
      (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      }
    )
    req.on('error', (cause) => resolve(cause.message))
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
  })
}

async function run(): Promise<void> {
  const guestPage = '<!doctype html><title>Smoke Page</title><p>MCP smoke</p>'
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
  const pagePort = (server.address() as AddressInfo).port
  const hostUrl = `http://127.0.0.1:${pagePort}/host`
  const guestUrl = `http://127.0.0.1:${pagePort}/page`

  const preview = createPreviewService({
    fromId: (id) => webContents.fromId(id) ?? null,
    sessionFor: (partition) => session.fromPartition(partition),
    isKnownProject: (projectId) => projectId === PROJECT_ID,
    emit: () => undefined,
    emitShortcut: () => undefined,
    platform: process.platform,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS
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
  const guestReady = new Promise<WebContents>((resolve) => {
    window.webContents.on('did-attach-webview', (_event, guest) => {
      guest.once('did-finish-load', () => resolve(guest))
    })
  })
  await window.loadURL(hostUrl)
  const guest = await guestReady
  await preview.register({ projectId: PROJECT_ID, webContentsId: guest.id }, window.webContents)
  check('guest registered', preview.guestFor(PROJECT_ID) === guest)

  // The server, as `src/main/index.ts` wires it, with its file in a temp dir.
  const directory = await mkdtemp(join(tmpdir(), 'dbrowser-mcp-smoke-'))
  const filePath = join(directory, MCP_CONFIG_FILE_NAME)
  const activeWorkspace = { projectId: PROJECT_ID, title: 'Smoke' }
  const createServerUnderTest = (): McpHttpServer =>
    createMcpHttpServer({
      config: createMcpConfigStore({ filePath }),
      serverInfo: { name: 'dbrowser', version: app.getVersion() },
      registerTools: (mcp) =>
        registerPreviewTools(mcp, {
          guests: () => preview.openGuests(),
          activeWorkspace: async () => activeWorkspace
        })
    })
  let mcpServer = createServerUnderTest()
  try {
    const status = await mcpServer.start()
    check('server running', status.state === 'running', JSON.stringify(status))
    const port = status.port ?? 0
    check(
      'loopback /mcp URL',
      status.url === `http://127.0.0.1:${port}/mcp`,
      status.url ?? status.error
    )
    if (process.platform !== 'win32') {
      const mode = (await stat(filePath)).mode & 0o777
      check('server file mode 0600', mode === 0o600, mode.toString(8))
    }

    const connection = mcpServer.connection()
    check('token is 43 base64url characters', /^[A-Za-z0-9_-]{43}$/.test(connection?.token ?? ''))
    const client = new Client({ name: 'dbrowser-smoke', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(connection?.url ?? ''), {
        requestInit: { headers: { Authorization: `Bearer ${connection?.token}` } }
      })
    )
    const { tools } = await client.listTools()
    check(
      'SDK client lists preview_status',
      tools.some((tool) => tool.name === 'preview_status'),
      tools.map((tool) => tool.name).join(', ')
    )
    const result = await client.callTool({ name: 'preview_status', arguments: {} })
    const content = result.structuredContent as
      | {
          activeProjectId: string | null
          projects: Array<{ projectId: string; url: string; title: string; active: boolean }>
        }
      | undefined
    const project = content?.projects[0]
    console.log(`info preview_status: ${JSON.stringify(content)}`)
    check('preview_status reports the guest URL', project?.url === guestUrl, project?.url)
    check('preview_status reports the guest title', project?.title === 'Smoke Page', project?.title)
    check(
      'preview_status marks the active project',
      content?.activeProjectId === PROJECT_ID && project?.active === true
    )
    const unknown = await client.callTool({
      name: 'preview_status',
      arguments: { projectId: 'missing' }
    })
    check('another project is refused', unknown.isError === true)
    check('debugger never attached', !guest.debugger.isAttached())
    await client.close()

    check('no token: 401', (await post(port, {})) === 401)
    check(
      'wrong token: 401',
      (await post(port, { Authorization: `Bearer ${'x'.repeat(43)}` })) === 401
    )
    const foreignHost = await post(port, {
      Host: `attacker.example:${port}`,
      Authorization: `Bearer ${connection?.token}`
    })
    check('foreign Host: 403', foreignHost === 403, foreignHost)
    const foreignOrigin = await post(port, {
      Origin: 'https://attacker.example',
      Authorization: `Bearer ${connection?.token}`
    })
    check('foreign Origin: 403', foreignOrigin === 403, foreignOrigin)

    await mcpServer.close()
    mcpServer = createServerUnderTest()
    const restarted = await mcpServer.start()
    check('restart reuses the port', restarted.port === port, `${restarted.port} vs ${port}`)
    check('restart keeps the token', mcpServer.connection()?.token === connection?.token)
  } finally {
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
