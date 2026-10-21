/**
 * dbrowser's MCP server for coding agents: MCP streamable HTTP at
 * `http://127.0.0.1:<port>/mcp`, behind a bearer token.
 *
 * - The port is stable: the last one is persisted (`mcpConfigStore`) and
 *   reused, and when it is taken the server falls back to a free port and
 *   persists that one, so a registered agent keeps working across launches
 *   unless the port moved.
 * - Every request passes `checkMcpRequest` (loopback peer, `Host`, `Origin`,
 *   bearer token) before the SDK sees it; then only `POST /mcp` is served.
 * - Stateless transport: each POST gets a fresh `McpServer` and transport,
 *   which close with the response. Tools hold no per-session state (they are
 *   scoped by `projectId`), so there is no session to track or expire, and
 *   `GET` (server-initiated stream) and `DELETE` (session end) answer 405.
 *   JSON responses instead of SSE: tools answer once.
 *
 * `start` never rejects: a failure is logged and reported as `failed`. Once
 * closed, even while starting, the status is `stopped` and stays so.
 * No Electron imports; the config store and the tools are injected.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

import type { McpServerStatus } from '@shared/contracts/mcp'
import { generateMcpToken, type McpConfigStore } from './mcpConfigStore'
import { checkMcpRequest } from './requestGuard'

const LOOPBACK_HOST = '127.0.0.1'
const STOPPED: McpServerStatus = { state: 'stopped' }
export const MCP_PATH = '/mcp'

export interface McpHttpServerOptions {
  readonly config: McpConfigStore
  /** The name and version agents see. */
  readonly serverInfo: { readonly name: string; readonly version: string }
  /** Registers the tools on each request's server (one per request: stateless). */
  readonly registerTools: (server: McpServer) => void
  /** Mints a token on regenerate; `generateMcpToken` by default. */
  readonly randomToken?: () => string
  readonly warn?: (message: string, cause?: unknown) => void
}

/** What an agent needs to connect. Main only: the token never crosses IPC. */
export interface McpConnection {
  readonly url: string
  readonly token: string
}

export interface McpHttpServer {
  /** Loads the port and token and listens. Idempotent; never rejects; `stopped` once closed. */
  start(): Promise<McpServerStatus>
  status(): McpServerStatus
  /** Main only: the URL and token while running, else `null`. */
  connection(): McpConnection | null
  /** Replaces and persists the token; requests with the old one get 401. */
  regenerateToken(): Promise<McpServerStatus>
  /** Stops listening and drops open connections; the status turns `stopped`. Idempotent. */
  close(): Promise<void>
}

function urlFor(port: number): string {
  return `http://${LOOPBACK_HOST}:${port}${MCP_PATH}`
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function pathOf(rawUrl: string | undefined): string | null {
  try {
    return new URL(rawUrl ?? '/', `http://${LOOPBACK_HOST}`).pathname
  } catch {
    return null
  }
}

function respond(
  res: ServerResponse,
  status: number,
  message: string,
  headers: Record<string, string> = {}
): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers })
  res.end(`${message}\n`)
}

export function createMcpHttpServer(options: McpHttpServerOptions): McpHttpServer {
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const randomToken = options.randomToken ?? generateMcpToken
  let status: McpServerStatus = { state: 'starting' }
  let server: Server | null = null
  let port: number | null = null
  let token: string | null = null
  let starting: Promise<McpServerStatus> | null = null
  let closed = false
  // Token writes run one at a time so the file matches the last token.
  let tokenWrites: Promise<unknown> = Promise.resolve()

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (port === null || token === null) {
      respond(res, 503, 'The MCP server is not ready.')
      return
    }
    const refusal = checkMcpRequest(
      { headers: req.headers, remoteAddress: req.socket.remoteAddress },
      { port, token }
    )
    if (refusal) {
      respond(
        res,
        refusal.status,
        refusal.message,
        refusal.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}
      )
      return
    }
    if (pathOf(req.url) !== MCP_PATH) {
      respond(res, 404, 'Not found.')
      return
    }
    if (req.method !== 'POST') {
      respond(res, 405, 'Method not allowed.', { Allow: 'POST' })
      return
    }

    const mcp = new McpServer(options.serverInfo)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    try {
      options.registerTools(mcp)
      await mcp.connect(transport)
      await transport.handleRequest(req, res)
    } catch (cause) {
      warn('An MCP request failed.', cause)
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error.' },
            id: null
          })
        )
      }
    }
  }

  const listen = (listenPort: number): Promise<Server> =>
    new Promise((resolve, reject) => {
      const candidate = createServer((req, res) => void handle(req, res))
      candidate.once('error', reject)
      candidate.listen(listenPort, LOOPBACK_HOST, () => {
        candidate.off('error', reject)
        candidate.on('error', (cause) => warn('The MCP server failed.', cause))
        resolve(candidate)
      })
    })

  const stop = (target: Server): Promise<void> =>
    new Promise((resolve) => {
      target.close(() => resolve())
      target.closeAllConnections()
    })

  /** The status callers see: `stopped` from the moment `close` was called. */
  const current = (): McpServerStatus => (closed ? STOPPED : status)

  const run = async (): Promise<McpServerStatus> => {
    if (closed) return STOPPED
    try {
      const config = await options.config.load()
      token = config.token
      let listening: Server
      if (config.port === null) {
        listening = await listen(0)
      } else {
        try {
          listening = await listen(config.port)
        } catch (cause) {
          warn(`MCP server port ${config.port} is unavailable; using a free port.`, cause)
          listening = await listen(0)
        }
      }
      if (closed) {
        await stop(listening)
        return STOPPED
      }
      server = listening
      port = (listening.address() as AddressInfo).port
      try {
        // Also rewrites the file with mode 0600.
        await options.config.save({ port, token: config.token })
      } catch (cause) {
        warn('Could not save the MCP server port and token.', cause)
      }
      status = { state: 'running', url: urlFor(port), port }
    } catch (cause) {
      warn('The MCP server could not start.', cause)
      token = null
      status = { state: 'failed', error: messageOf(cause) }
    }
    return current()
  }

  return {
    start: () => {
      starting ??= run()
      return closed ? starting.then(current) : starting
    },

    status: current,

    connection: () =>
      server !== null && port !== null && token !== null ? { url: urlFor(port), token } : null,

    regenerateToken: () => {
      const write = async (): Promise<McpServerStatus> => {
        await starting
        const savedPort = port ?? (await options.config.load()).port
        const next = randomToken()
        await options.config.save({ port: savedPort, token: next })
        // A failed or stopped server keeps refusing requests (no token).
        if (server !== null) token = next
        return current()
      }
      const result = tokenWrites.then(write, write)
      tokenWrites = result.catch(() => undefined)
      return result
    },

    close: async () => {
      if (closed) return
      closed = true
      await starting
      const listening = server
      server = null
      port = null
      token = null
      if (listening) await stop(listening)
    }
  }
}
