import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpActiveWorkspace } from './automationToolInputs'
import { MCP_CONFIG_FILE_NAME, createMcpConfigStore, type McpConfigStore } from './mcpConfigStore'
import { createMcpHttpServer, type McpHttpServer } from './mcpHttpServer'
import { registerPreviewTools, type McpGuestStatus } from './previewTools'

let directory: string
let filePath: string
let server: McpHttpServer | null = null
const clients: Client[] = []
let guests: McpGuestStatus[]
let activeWorkspace: McpActiveWorkspace | null

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dbrowser-mcp-server-'))
  filePath = join(directory, MCP_CONFIG_FILE_NAME)
  guests = [
    { projectId: 'project-1', url: 'http://localhost:5173/', title: 'App' },
    { projectId: 'project-2', url: 'http://localhost:3000/docs', title: 'Docs' }
  ]
  activeWorkspace = { projectId: 'project-2', title: 'docs' }
})

afterEach(async () => {
  for (const client of clients) await client.close().catch(() => undefined)
  clients.length = 0
  await server?.close()
  server = null
  await rm(directory, { recursive: true, force: true })
})

function setup(
  options: { store?: McpConfigStore; warn?: (message: string, cause?: unknown) => void } = {}
): McpHttpServer {
  server = createMcpHttpServer({
    config: options.store ?? createMcpConfigStore({ filePath }),
    serverInfo: { name: 'dbrowser-test', version: '0.0.0' },
    registerTools: (mcp) =>
      registerPreviewTools(mcp, {
        guests: () => guests,
        activeWorkspace: async () => activeWorkspace
      }),
    warn: options.warn ?? vi.fn()
  })
  return server
}

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

/** Starts the server and answers its port. */
async function startedPort(mcp: McpHttpServer): Promise<number> {
  const { port } = await mcp.start()
  if (port === undefined) throw new Error('The MCP server did not start.')
  return port
}

async function connectClient(url: string, token: string): Promise<Client> {
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  clients.push(client)
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } }
    })
  )
  return client
}

/** A raw POST, so tests control every header (fetch forbids `Host`). */
function post(
  port: number,
  headers: Record<string, string>,
  path = '/mcp',
  method = 'POST'
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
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
    req.on('error', reject)
    if (method === 'POST') {
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
    } else {
      req.end()
    }
  })
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const [first] = result.content as Array<{ type: string; text?: string }>
  return first?.text ?? ''
}

describe('createMcpHttpServer', () => {
  it('reports starting, then running on a loopback /mcp URL', async () => {
    const mcp = setup()
    expect(mcp.status()).toEqual({ state: 'starting' })
    const status = await mcp.start()
    expect(status.state).toBe('running')
    expect(status.url).toBe(`http://127.0.0.1:${status.port}/mcp`)
    expect(mcp.status()).toEqual(status)
    expect(JSON.stringify(status)).not.toContain(mcp.connection()?.token)
  })

  it('persists the port and reuses it on the next start', async () => {
    const first = await setup().start()
    const saved = JSON.parse(await readFile(filePath, 'utf8'))
    expect(saved.port).toBe(first.port)
    await server?.close()

    const second = await setup().start()
    expect(second.port).toBe(first.port)
  })

  it('starts on a persisted port that is free', async () => {
    const port = await freePort()
    await createMcpConfigStore({ filePath }).save({ port, token: 't'.repeat(43) })
    expect((await setup().start()).port).toBe(port)
  })

  it('falls back to a free port when the persisted one is taken, and persists it', async () => {
    const blocker = createServer()
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve))
    const taken = (blocker.address() as AddressInfo).port
    await createMcpConfigStore({ filePath }).save({ port: taken, token: 't'.repeat(43) })
    const warn = vi.fn()
    try {
      const status = await setup({ warn }).start()
      expect(status.state).toBe('running')
      expect(status.port).not.toBe(taken)
      expect(JSON.parse(await readFile(filePath, 'utf8')).port).toBe(status.port)
      expect(warn).toHaveBeenCalled()
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()))
    }
  })

  it('reports a failed start without throwing', async () => {
    const warn = vi.fn()
    const store: McpConfigStore = {
      filePath,
      load: async () => {
        throw new Error('disk on fire')
      },
      save: async () => undefined
    }
    const status = await setup({ store, warn }).start()
    expect(status).toEqual({ state: 'failed', error: 'disk on fire' })
    expect(warn).toHaveBeenCalled()
  })

  it('refuses requests without the token or with a wrong one (401)', async () => {
    const port = await startedPort(setup())
    expect(await post(port, {})).toBe(401)
    expect(await post(port, { Authorization: `Bearer ${'w'.repeat(43)}` })).toBe(401)
  })

  it('refuses a foreign Host or Origin (403) even with the token', async () => {
    const mcp = setup()
    const port = await startedPort(mcp)
    const auth = { Authorization: `Bearer ${mcp.connection()?.token}` }
    expect(await post(port, { ...auth, Host: `attacker.example:${port}` })).toBe(403)
    expect(await post(port, { ...auth, Origin: 'https://attacker.example' })).toBe(403)
    expect(await post(port, { ...auth, Origin: 'null' })).toBe(403)
  })

  it('answers other paths with 404 and other methods with 405', async () => {
    const mcp = setup()
    const port = await startedPort(mcp)
    const auth = { Authorization: `Bearer ${mcp.connection()?.token}` }
    expect(await post(port, auth, '/other')).toBe(404)
    expect(await post(port, auth, '/mcp', 'GET')).toBe(405)
    expect(await post(port, auth, '/mcp', 'DELETE')).toBe(405)
  })

  it('serves preview_status to an SDK client with the token', async () => {
    const mcp = setup()
    await mcp.start()
    const { url, token } = mcp.connection() ?? { url: '', token: '' }
    const client = await connectClient(url, token)

    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual(['preview_status'])
    expect(tools[0].inputSchema.properties).toHaveProperty('projectId')

    const all = await client.callTool({ name: 'preview_status', arguments: {} })
    expect(all.isError).toBeFalsy()
    expect(all.structuredContent).toEqual({
      activeProjectId: 'project-2',
      projects: [
        { projectId: 'project-1', url: 'http://localhost:5173/', title: 'App', active: false },
        { projectId: 'project-2', url: 'http://localhost:3000/docs', title: 'Docs', active: true }
      ]
    })
    expect(JSON.parse(textOf(all))).toEqual(all.structuredContent)

    const one = await client.callTool({
      name: 'preview_status',
      arguments: { projectId: 'project-2' }
    })
    expect(one.structuredContent).toEqual({
      activeProjectId: 'project-2',
      projects: [
        { projectId: 'project-2', url: 'http://localhost:3000/docs', title: 'Docs', active: true }
      ]
    })

    const other = await client.callTool({
      name: 'preview_status',
      arguments: { projectId: 'project-1' }
    })
    expect(other.isError).toBe(true)
    expect(textOf(other)).toContain('"project-1" is not the active workspace')
  })

  it('reads the guests and the active project at call time', async () => {
    const mcp = setup()
    await mcp.start()
    const { url, token } = mcp.connection() ?? { url: '', token: '' }
    const client = await connectClient(url, token)
    guests = []
    activeWorkspace = null
    const result = await client.callTool({ name: 'preview_status', arguments: {} })
    expect(result.structuredContent).toEqual({ activeProjectId: null, projects: [] })
  })

  it('regenerates the token: the old one is refused, the new one is persisted', async () => {
    const mcp = setup()
    const port = await startedPort(mcp)
    const before = mcp.connection()?.token ?? ''
    const status = await mcp.regenerateToken()
    const after = mcp.connection()?.token ?? ''

    expect(status.state).toBe('running')
    expect(JSON.stringify(status)).not.toContain(after)
    expect(after).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(after).not.toBe(before)
    expect(JSON.parse(await readFile(filePath, 'utf8')).token).toBe(after)
    expect(await post(port, { Authorization: `Bearer ${before}` })).toBe(401)
    const client = await connectClient(status.url ?? '', after)
    expect((await client.listTools()).tools).toHaveLength(1)
  })

  it('stops listening on close', async () => {
    const mcp = setup()
    const port = await startedPort(mcp)
    await mcp.close()
    await expect(post(port, {})).rejects.toThrow()
    expect(mcp.connection()).toBeNull()
  })

  it('reports stopped after close, and start does not listen again', async () => {
    const mcp = setup()
    await mcp.start()
    await mcp.close()
    expect(mcp.status()).toEqual({ state: 'stopped' })
    expect(await mcp.start()).toEqual({ state: 'stopped' })
    expect(mcp.connection()).toBeNull()
  })

  it('reports stopped when closed while starting', async () => {
    const mcp = setup()
    const started = mcp.start()
    const closing = mcp.close()
    expect(mcp.status()).toEqual({ state: 'stopped' })
    expect(await started).toEqual({ state: 'stopped' })
    await closing
    expect(mcp.status()).toEqual({ state: 'stopped' })
    expect(mcp.connection()).toBeNull()
  })

  it('reports stopped when closed before it started', async () => {
    const mcp = setup()
    await mcp.close()
    expect(mcp.status()).toEqual({ state: 'stopped' })
    expect(await mcp.start()).toEqual({ state: 'stopped' })
  })

  it('keeps the persisted token equal to the last one under concurrent regenerations', async () => {
    let counter = 0
    server = createMcpHttpServer({
      config: createMcpConfigStore({ filePath }),
      serverInfo: { name: 'dbrowser-test', version: '0.0.0' },
      registerTools: () => undefined,
      randomToken: () => `token-${++counter}`,
      warn: vi.fn()
    })
    const mcp = server
    await mcp.start()
    await Promise.all([mcp.regenerateToken(), mcp.regenerateToken(), mcp.regenerateToken()])
    const current = mcp.connection()?.token
    expect(current).toBe(`token-${counter}`)
    expect(JSON.parse(await readFile(filePath, 'utf8')).token).toBe(current)
  })
})
