// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Finds loopback HTTP servers listening on the machine, for the browser's
 * local server suggestions.
 *
 * macOS/Linux: parses `lsof -iTCP -sTCP:LISTEN -P -n -F pcn` (-F output is a
 * stable line-prefixed field format; this is the only `lsof` flag set we
 * rely on). Linux without lsof: reads listening sockets from
 * `/proc/net/tcp{,6}` and finds their processes through `/proc/<pid>/fd`.
 * Windows: `Get-NetTCPConnection` through PowerShell. Commands run with
 * `execFile` (never a shell), a timeout and an output cap; a missing `lsof`
 * stays missing for the scanner's lifetime. When no source can list the
 * listeners (a timeout, an overflowing answer, a failed command), the scan
 * rejects instead of answering an empty list, so a hiccup does not clear
 * what the browser offers.
 *
 * A port is published only after a bounded HTTP(S) probe (no redirects
 * followed, the body never read) finds an HTML document or a redirect to
 * one. Results are cached briefly by URL and listening process, so polling
 * does not hammer the listeners. Ports held by dbrowser's own processes and
 * explicitly excluded ports (the renderer's dev server) are never probed.
 *
 * Upstream: `PortScanner` of t3code (`apps/server/src/preview/PortScanner.ts`),
 * without Effect. Unlike upstream, every loopback listener is probed, not only
 * those of the app's own terminals: the servers this finds are the ones the
 * user started elsewhere.
 */
import { execFile } from 'node:child_process'
import { readdir, readFile, readlink } from 'node:fs/promises'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'

const LSOF_ARGS = ['-iTCP', '-sTCP:LISTEN', '-P', '-n', '-F', 'pcn'] as const
const LISTENER_COMMAND_TIMEOUT_MS = 5_000
/** Partial output could hide a listener, so a larger answer is a failure. */
const LISTENER_COMMAND_MAX_OUTPUT_BYTES = 1024 * 1024
/** `lsof` exits 1, with no output, when nothing listens; it uses no other status for an answer. */
const LSOF_ANSWER_EXIT_CODES: ReadonlySet<number> = new Set([0, 1])
const WINDOWS_LISTENER_COMMAND =
  'Get-NetTCPConnection -State Listen -ErrorAction Stop | ForEach-Object { $processName = (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName; Write-Output "$($_.LocalAddress)|$($_.LocalPort)|$($_.OwningProcess)|$processName" }'
/** File descriptors one `/proc` walk may read before it stops looking for socket owners. */
const PROC_FD_WALK_LIMIT = 50_000
/** Scans that retry the fd walk for a listening socket whose owner was not found. */
const SOCKET_OWNER_ATTEMPTS = 3
export const WEB_PROBE_TIMEOUT_MS = 1_000
export const WEB_PROBE_CACHE_TTL_MS = 15_000
const WEB_PROBE_CONCURRENCY = 16
const NAVIGATION_REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
/** `/proc/net/tcp` state for a listening socket. */
const PROC_TCP_LISTEN = '0A'
/** Host tokens of a listener the browser reaches on loopback, as `lsof` and PowerShell print them. */
const LOCAL_HOST_TOKENS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '::',
  '*',
  '[::]',
  '[::1]'
])

/** One listening socket and the process holding it, when known. */
export interface ListeningSocket {
  readonly port: number
  readonly pid: number | null
  readonly processName: string | null
}

export interface ExecFileTextOptions {
  readonly timeoutMs: number
  readonly maxOutputBytes: number
}

/**
 * Runs a command without a shell. Resolves with its output and exit code (a
 * non-zero exit is not an error: `lsof` exits 1 when nothing listens);
 * rejects when it cannot start (`code: 'ENOENT'` when missing), times out, or
 * writes more than `maxOutputBytes`.
 */
export type ExecFileText = (
  file: string,
  args: readonly string[],
  options: ExecFileTextOptions
) => Promise<{ readonly stdout: string; readonly exitCode: number }>

/** What the `/proc` fallback reads. */
export interface PortScannerFileSystem {
  readonly readFile: (path: string) => Promise<string>
  readonly readDir: (path: string) => Promise<string[]>
  readonly readLink: (path: string) => Promise<string>
}

export interface PortScannerDependencies {
  readonly platform: NodeJS.Platform
  readonly exec: ExecFileText
  readonly fs: PortScannerFileSystem
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>
  /** Milliseconds, for the probe cache. */
  readonly now: () => number
  /** dbrowser's own processes: their ports are never probed or listed. */
  readonly excludedPids: () => ReadonlySet<number>
  /** Ports never probed or listed (the renderer's dev server). */
  readonly excludedPorts: () => ReadonlySet<number>
  readonly probeTimeoutMs?: number
}

export interface PortScanner {
  /**
   * The loopback servers serving a page, sorted by port. Rejects when no
   * source could list the listening sockets.
   */
  readonly scan: () => Promise<DiscoveredLocalServer[]>
}

function parsePort(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const port = Number.parseInt(raw, 10)
  return port > 0 && port < 65536 ? port : null
}

function parsePid(raw: string): number | null {
  const pid = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : NaN
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

function parsePortFromLsofName(name: string): number | null {
  // Examples: "*:5173", "127.0.0.1:5173", "[::1]:5173", "localhost:5173",
  //           "192.168.1.10:5173 (LISTEN)" — we only care if the host part is local.
  const trimmed = name.split(' ', 1)[0]?.trim() ?? ''
  const lastColon = trimmed.lastIndexOf(':')
  if (lastColon < 0) return null
  if (!LOCAL_HOST_TOKENS.has(trimmed.slice(0, lastColon))) return null
  return parsePort(trimmed.slice(lastColon + 1))
}

/** Every loopback or wildcard listener in `lsof -F pcn` output, in output order. */
export function parseLsofOutput(raw: string): ListeningSocket[] {
  const listeners: ListeningSocket[] = []
  let pid: number | null = null
  let processName: string | null = null
  for (const line of raw.split('\n')) {
    if (line.length === 0) continue
    const tag = line.charAt(0)
    const value = line.slice(1)
    if (tag === 'p') {
      pid = parsePid(value)
      processName = null
    } else if (tag === 'c') {
      processName = value.trim() || null
    } else if (tag === 'n') {
      const port = parsePortFromLsofName(value)
      if (port !== null) listeners.push({ port, pid, processName })
    }
  }
  return listeners
}

/** Every loopback or wildcard listener in the PowerShell `address|port|pid|name` lines. */
export function parseWindowsListenerOutput(raw: string): ListeningSocket[] {
  const listeners: ListeningSocket[] = []
  for (const line of raw.split(/\r?\n/g)) {
    const [hostRaw, portRaw, pidRaw, processNameRaw] = line.trim().split('|', 4)
    if (!LOCAL_HOST_TOKENS.has(hostRaw?.trim() ?? '')) continue
    const port = parsePort(portRaw?.trim() ?? '')
    if (port === null) continue
    listeners.push({
      port,
      pid: parsePid(pidRaw?.trim() ?? ''),
      processName: processNameRaw?.trim() || null
    })
  }
  return listeners
}

/**
 * Whether a `/proc/net/tcp{,6}` address is one the browser can reach on
 * loopback: the wildcard or a loopback address, as `lsof` parsing accepts.
 * Each 32-bit word of the hex address is little-endian.
 */
function procLocalAddress(hex: string): boolean {
  if (hex.length === 8) return hex === '00000000' || hex.endsWith('7F')
  if (hex.length !== 32) return false
  if (hex === '0'.repeat(32) || hex === `${'0'.repeat(24)}01000000`) return true
  // IPv4-mapped (::ffff:a.b.c.d): wildcard or 127.0.0.0/8.
  return hex.startsWith(`${'0'.repeat(16)}FFFF0000`) && procLocalAddress(hex.slice(24))
}

/** Listening loopback ports in `/proc/net/tcp{,6}` content, with their socket inodes. */
export function parseProcNetTcp(raw: string): Array<{ port: number; inode: string }> {
  const listeners: Array<{ port: number; inode: string }> = []
  for (const line of raw.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    const [address, portHex] = fields[1]?.split(':') ?? []
    if (fields[3] !== PROC_TCP_LISTEN || !address || !portHex) continue
    if (!procLocalAddress(address.toUpperCase())) continue
    const port = Number.parseInt(portHex, 16)
    const inode = fields[9]
    if (!Number.isInteger(port) || port <= 0 || port >= 65536 || !inode) continue
    listeners.push({ port, inode })
  }
  return listeners
}

/** A successful HTML document, or a redirect that names where to go. */
export function isWebPageResponse(status: number, headers: Headers): boolean {
  if (NAVIGATION_REDIRECT_STATUSES.has(status)) {
    return (headers.get('location')?.trim() ?? '').length > 0
  }
  if (status < 200 || status >= 300 || status === 204 || status === 205) return false
  const contentType = headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  return contentType === 'text/html' || contentType === 'application/xhtml+xml'
}

function isCommandMissing(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    (cause as NodeJS.ErrnoException).code === 'ENOENT'
  )
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await run(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

interface ProbeCacheEntry {
  readonly isWeb: boolean
  readonly expiresAt: number
}

export function createPortScanner(deps: PortScannerDependencies): PortScanner {
  const probeTimeoutMs = deps.probeTimeoutMs ?? WEB_PROBE_TIMEOUT_MS
  let lsofMissing = false
  let probeCache = new Map<string, ProbeCacheEntry>()
  /** Confirmed owners of listening socket inodes (the `/proc` fallback). */
  let socketOwners = new Map<string, { pid: number; processName: string | null }>()
  /** Fd walks that found no owner, per socket inode; retried up to `SOCKET_OWNER_ATTEMPTS`. */
  let socketOwnerMisses = new Map<string, number>()
  let inFlight: Promise<DiscoveredLocalServer[]> | null = null

  const readDirOrEmpty = (path: string): Promise<string[]> => deps.fs.readDir(path).catch(() => [])

  /** Maps socket inodes to the processes holding them, by `/proc/<pid>/fd`. */
  const findSocketOwners = async (
    inodes: ReadonlySet<string>
  ): Promise<Map<string, { pid: number; processName: string | null }>> => {
    const owners = new Map<string, { pid: number; processName: string | null }>()
    const pids = (await readDirOrEmpty('/proc')).filter((entry) => /^\d+$/.test(entry))
    let budget = PROC_FD_WALK_LIMIT
    for (const pidText of pids) {
      if (owners.size === inodes.size || budget <= 0) break
      // Other users' fds are unreadable; their ports still list, without a pid.
      const fds = (await readDirOrEmpty(`/proc/${pidText}/fd`)).slice(0, budget)
      budget -= fds.length
      const links = await mapWithConcurrency(fds, 16, (fd) =>
        deps.fs.readLink(`/proc/${pidText}/fd/${fd}`).catch(() => '')
      )
      const held = links.flatMap((link) => /^socket:\[(\d+)\]$/.exec(link)?.[1] ?? [])
      const matched = held.filter((inode) => inodes.has(inode) && !owners.has(inode))
      if (matched.length === 0) continue
      const processName = await deps.fs
        .readFile(`/proc/${pidText}/comm`)
        .then((name) => name.trim() || null)
        .catch(() => null)
      for (const inode of matched) owners.set(inode, { pid: Number(pidText), processName })
    }
    return owners
  }

  /**
   * Linux listeners from `/proc/net/tcp{,6}`, for hosts without a working
   * `lsof`; `null` when neither table can be read.
   */
  const listProcListeners = async (): Promise<ListeningSocket[] | null> => {
    const tables = await Promise.all(
      ['/proc/net/tcp', '/proc/net/tcp6'].map((path) => deps.fs.readFile(path).catch(() => null))
    )
    // A host without IPv6 has no tcp6 table; only both missing means no answer.
    if (tables.every((table) => table === null)) return null
    const sockets = tables.flatMap((table) => (table === null ? [] : parseProcNetTcp(table)))
    const inodes = new Set(sockets.map((socket) => socket.inode))
    // Listeners rarely change, so the fd walk runs only for sockets without a
    // confirmed owner, and gives up on one after a few walks miss it (another
    // user's process, or one that exited mid-walk).
    const unseen = new Set(
      [...inodes].filter(
        (inode) =>
          !socketOwners.has(inode) && (socketOwnerMisses.get(inode) ?? 0) < SOCKET_OWNER_ATTEMPTS
      )
    )
    const found = unseen.size === 0 ? new Map() : await findSocketOwners(unseen)
    socketOwners = new Map([...socketOwners, ...found].filter(([inode]) => inodes.has(inode)))
    socketOwnerMisses = new Map([...socketOwnerMisses].filter(([inode]) => inodes.has(inode)))
    for (const inode of unseen) {
      if (!found.has(inode)) {
        socketOwnerMisses.set(inode, (socketOwnerMisses.get(inode) ?? 0) + 1)
      }
    }
    return sockets.map(({ port, inode }) => {
      const owner = socketOwners.get(inode)
      return { port, pid: owner?.pid ?? null, processName: owner?.processName ?? null }
    })
  }

  const listListeners = async (): Promise<ListeningSocket[]> => {
    const options = {
      timeoutMs: LISTENER_COMMAND_TIMEOUT_MS,
      maxOutputBytes: LISTENER_COMMAND_MAX_OUTPUT_BYTES
    }
    if (deps.platform === 'win32') {
      let result: Awaited<ReturnType<ExecFileText>>
      try {
        result = await deps.exec(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LISTENER_COMMAND],
          options
        )
      } catch (cause) {
        throw new Error('Could not list listening ports with PowerShell.', { cause })
      }
      // `-ErrorAction Stop` turns a failed Get-NetTCPConnection into a non-zero exit.
      if (result.exitCode !== 0) {
        throw new Error(`Could not list listening ports: PowerShell exited ${result.exitCode}.`)
      }
      return parseWindowsListenerOutput(result.stdout)
    }
    let lsofFailure: unknown = new Error('lsof is missing.')
    if (!lsofMissing) {
      try {
        const { stdout, exitCode } = await deps.exec('lsof', LSOF_ARGS, options)
        if (LSOF_ANSWER_EXIT_CODES.has(exitCode)) return parseLsofOutput(stdout)
        lsofFailure = new Error(`lsof exited ${exitCode}.`)
      } catch (cause) {
        // A missing lsof stays missing; later scans skip straight to the fallback.
        if (isCommandMissing(cause)) lsofMissing = true
        lsofFailure = cause
      }
    }
    const fromProc = deps.platform === 'linux' ? await listProcListeners() : null
    if (fromProc !== null) return fromProc
    throw new Error('Could not list listening ports with lsof.', { cause: lsofFailure })
  }

  const probeWebUrl = async (url: string): Promise<boolean> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), probeTimeoutMs)
    try {
      const response = await deps.fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }
      })
      const isWeb = isWebPageResponse(response.status, response.headers)
      // The headers are the answer; the page itself is never downloaded.
      void response.body?.cancel().catch(() => undefined)
      return isWeb
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  const scanOnce = async (): Promise<DiscoveredLocalServer[]> => {
    const listeners = await listListeners()
    const excludedPids = deps.excludedPids()
    const excludedPorts = deps.excludedPorts()
    // One candidate per port; a port any of dbrowser's processes listens on is skipped.
    const candidates = new Map<number, ListeningSocket>()
    const skipped = new Set<number>(excludedPorts)
    for (const listener of listeners) {
      if (listener.pid !== null && excludedPids.has(listener.pid)) {
        skipped.add(listener.port)
        continue
      }
      const existing = candidates.get(listener.port)
      if (!existing || (existing.pid === null && listener.pid !== null)) {
        candidates.set(listener.port, listener)
      }
    }
    for (const port of skipped) candidates.delete(port)

    const startedAt = deps.now()
    const cached = probeCache
    const fresh = new Map<string, boolean>()
    const probed = await mapWithConcurrency(
      [...candidates.values()],
      WEB_PROBE_CONCURRENCY,
      async (listener) => {
        for (const url of [
          `http://localhost:${listener.port}`,
          `https://localhost:${listener.port}`
        ]) {
          const key = `${url}\u0000${listener.pid ?? ''}`
          const hit = cached.get(key)
          let isWeb: boolean
          if (hit !== undefined && hit.expiresAt > startedAt) {
            isWeb = hit.isWeb
          } else {
            isWeb = await probeWebUrl(url)
            fresh.set(key, isWeb)
          }
          if (isWeb) return { listener, url }
        }
        return null
      }
    )

    // Fresh entries live from the end of the batch, so a slow batch does not shorten them.
    const completedAt = deps.now()
    probeCache = new Map([...cached].filter(([, entry]) => entry.expiresAt > completedAt))
    for (const [key, isWeb] of fresh) {
      probeCache.set(key, { isWeb, expiresAt: completedAt + WEB_PROBE_CACHE_TTL_MS })
    }

    return probed
      .flatMap((result) => (result === null ? [] : [result]))
      .map(({ listener, url }) => ({
        host: 'localhost',
        port: listener.port,
        url,
        processName: listener.processName,
        pid: listener.pid
      }))
      .sort((left, right) => left.port - right.port)
  }

  return {
    scan: () => {
      // Overlapping callers share the scan in flight.
      if (inFlight === null) {
        inFlight = scanOnce().finally(() => {
          inFlight = null
        })
      }
      return inFlight
    }
  }
}

/** The port an http(s) URL connects to, e.g. the renderer's dev server; `null` without one. */
export function portOfUrl(raw: string | undefined): number | null {
  if (raw === undefined) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.port === '' ? (url.protocol === 'http:' ? 80 : 443) : Number(url.port)
  } catch {
    return null
  }
}

export const execFileText: ExecFileText = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        encoding: 'utf8',
        timeout: options.timeoutMs,
        maxBuffer: options.maxOutputBytes,
        windowsHide: true,
        shell: false
      },
      (error, stdout) => {
        if (error === null) {
          resolve({ stdout, exitCode: 0 })
          return
        }
        // A plain non-zero exit (not killed for its timeout or output size).
        if (typeof error.code === 'number' && !error.killed) {
          resolve({ stdout, exitCode: error.code })
          return
        }
        reject(error)
      }
    )
  })

export const nodeProcFileSystem: PortScannerFileSystem = {
  readFile: (path) => readFile(path, 'utf8'),
  readDir: (path) => readdir(path),
  readLink: (path) => readlink(path)
}
