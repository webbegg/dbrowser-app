/**
 * The checks every MCP request passes before the SDK transport sees it:
 *
 * 1. the peer is 127.0.0.1 (the server listens there only; this is a second
 *    line);
 * 2. `Host` names this loopback server and port, and an `Origin`, when
 *    present, is an http(s) loopback origin (`null` is foreign): a web page
 *    reaching the port through DNS rebinding, or posting cross-site, is
 *    refused with 403;
 * 3. `Authorization: Bearer <token>` matches, compared in constant time;
 *    otherwise 401.
 */
import { timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'

import { isLoopbackHost, isLoopbackOrigin } from '../automation/cdpEndpoint'

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::ffff:127.0.0.1'])
const BEARER_PATTERN = /^Bearer\s+(\S+)\s*$/i

export interface McpRequestInfo {
  readonly headers: IncomingHttpHeaders
  readonly remoteAddress: string | undefined
}

export interface McpRequestRefusal {
  readonly status: 401 | 403
  readonly message: string
}

/** Whether `given` equals `expected`, in time independent of their contents. */
export function tokensMatch(given: string, expected: string): boolean {
  const a = Buffer.from(given, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** `null` when the request may reach the transport, else why it is refused. */
export function checkMcpRequest(
  request: McpRequestInfo,
  expected: { readonly port: number; readonly token: string }
): McpRequestRefusal | null {
  const { headers } = request
  if (request.remoteAddress === undefined || !LOOPBACK_PEERS.has(request.remoteAddress)) {
    return { status: 403, message: 'Forbidden.' }
  }
  const origin = headers.origin
  if (!isLoopbackHost(headers.host, expected.port)) {
    return { status: 403, message: 'Forbidden.' }
  }
  if (origin !== undefined && !isLoopbackOrigin(origin)) {
    return { status: 403, message: 'Forbidden.' }
  }
  const match = BEARER_PATTERN.exec(headers.authorization ?? '')
  if (!match || !tokensMatch(match[1], expected.token)) {
    return { status: 401, message: 'A valid bearer token is required.' }
  }
  return null
}
