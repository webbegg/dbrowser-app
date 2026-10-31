// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Entry of the pty host Electron `utilityProcess`, and the only module that
 * loads node-pty: native modules never load in Electron main. Main forks this
 * process lazily (see `ptyHostClient.ts`) and talks to it with the messages in
 * `ptyHostProtocol.ts`. The host logic is `createPtyHost`; the wiring to
 * `process.parentPort` at the bottom runs only inside the utility process.
 */
import { chmodSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { decodePtyHostRequest, type PtyHostEvent, type PtySpawnRequest } from './ptyHostProtocol'
import { ensureSpawnHelperExecutable } from './spawnHelper'

export interface PtyDisposable {
  dispose(): void
}

/** The subset of a node-pty `IPty` the host uses. */
export interface PtyProcess {
  readonly pid: number
  /** The foreground process's name (node-pty's `IPty.process`); always the shell on Windows. */
  readonly process: string
  onData(listener: (data: string) => void): PtyDisposable
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): PtyDisposable
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
}

export interface PtySpawnOptions {
  readonly name: string
  readonly cwd: string
  readonly env: Record<string, string>
  readonly cols: number
  readonly rows: number
}

/** The subset of the node-pty module the host uses. */
export interface PtyModule {
  spawn(file: string, args: string[], options: PtySpawnOptions): PtyProcess
}

export interface PtyHostDependencies {
  /** Loads node-pty; called on the first spawn, and again after a failed load. */
  readonly loadPty: () => PtyModule
  /** Sends an event to main. */
  readonly post: (event: PtyHostEvent) => void
  readonly platform?: NodeJS.Platform
  /** How long a pty's output is coalesced before it is posted. */
  readonly outputFlushMs?: number
  /** Pending output of this many characters is posted at once. */
  readonly outputFlushChars?: number
  /** Sends a signal to a pid, or to a process group as `-pgid`; defaults to `process.kill`. */
  readonly signalProcess?: (pid: number, signal: string) => void
  readonly now?: () => number
}

export interface PtyHost {
  /** Handles one raw message from main; malformed messages are reported. */
  handleMessage(message: unknown): void
  /** Kills every live pty and refuses new spawns. */
  dispose(): void
}

const TERMINAL_NAME = 'xterm-256color'
/**
 * A noisy pty (a dev server, `cat` of a large file) emits thousands of small
 * chunks a second; posting each one costs a structured clone and a message
 * hop. Output is coalesced per pty for a few milliseconds instead, short
 * enough to stay invisible when typing.
 */
const DEFAULT_OUTPUT_FLUSH_MS = 5
const DEFAULT_OUTPUT_FLUSH_CHARS = 64 * 1024
/**
 * How long the process group of an exited pty can still be signalled. A
 * command's children may outlive the shell that started them (and ignore the
 * hangup), so a stop's last SIGKILL can arrive after the exit. Bounded so a
 * late kill never reaches a recycled group id.
 */
const EXITED_GROUP_TTL_MS = 10_000

interface PtySession {
  readonly pty: PtyProcess
  readonly subscriptions: readonly PtyDisposable[]
  /** Output not posted yet, flushed by `flushTimer`, the size threshold or the exit. */
  pending: string[]
  pendingChars: number
  flushTimer: ReturnType<typeof setTimeout> | null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createPtyHost(dependencies: PtyHostDependencies): PtyHost {
  const { post } = dependencies
  const platform = dependencies.platform ?? process.platform
  const outputFlushMs = dependencies.outputFlushMs ?? DEFAULT_OUTPUT_FLUSH_MS
  const outputFlushChars = dependencies.outputFlushChars ?? DEFAULT_OUTPUT_FLUSH_CHARS
  const signalProcess =
    dependencies.signalProcess ?? ((pid: number, signal: string) => process.kill(pid, signal))
  const now = dependencies.now ?? Date.now
  const sessions = new Map<string, PtySession>()
  /** Process groups of ptys that exited recently, by session id (POSIX only). */
  const exitedGroups = new Map<string, { readonly pid: number; readonly exitedAt: number }>()
  let ptyModule: PtyModule | null = null
  let disposed = false

  function endSession(id: string): void {
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    if (session.flushTimer) clearTimeout(session.flushTimer)
    session.flushTimer = null
    session.pending = []
    for (const subscription of session.subscriptions) subscription.dispose()
  }

  function flushOutput(id: string, session: PtySession): void {
    if (session.flushTimer) clearTimeout(session.flushTimer)
    session.flushTimer = null
    if (session.pending.length === 0) return
    const data = session.pending.join('')
    session.pending = []
    session.pendingChars = 0
    post({ type: 'data', id, data })
  }

  function bufferOutput(id: string, session: PtySession, data: string): void {
    session.pending.push(data)
    session.pendingChars += data.length
    if (session.pendingChars >= outputFlushChars) {
      flushOutput(id, session)
      return
    }
    session.flushTimer ??= setTimeout(() => flushOutput(id, session), outputFlushMs)
  }

  function spawn(request: PtySpawnRequest): void {
    const { id } = request
    if (disposed) {
      post({ type: 'error', id, message: 'The pty host is shutting down.' })
      return
    }
    if (sessions.has(id)) {
      post({ type: 'error', id, message: `A pty session with id "${id}" already exists.` })
      return
    }
    let pty: PtyProcess
    try {
      ptyModule ??= dependencies.loadPty()
      // node-pty writes `name` into TERM only on POSIX; ConPTY children would
      // otherwise inherit a missing or 16-color TERM.
      const env =
        platform === 'win32' && request.env.TERM === undefined
          ? { ...request.env, TERM: TERMINAL_NAME }
          : { ...request.env }
      pty = ptyModule.spawn(request.file, [...request.args], {
        name: TERMINAL_NAME,
        cwd: request.cwd,
        env,
        cols: request.cols,
        rows: request.rows
      })
    } catch (error) {
      post({ type: 'error', id, message: errorMessage(error) })
      return
    }

    const subscriptions: PtyDisposable[] = []
    const session: PtySession = {
      pty,
      subscriptions,
      pending: [],
      pendingChars: 0,
      flushTimer: null
    }
    subscriptions.push(
      pty.onData((data) => bufferOutput(id, session, data)),
      pty.onExit(({ exitCode, signal }) => {
        // The last output belongs before the exit.
        flushOutput(id, session)
        endSession(id)
        rememberExitedGroup(id, pty.pid)
        post({ type: 'exit', id, exitCode, signal: signal ? signal : null })
      })
    )
    sessions.set(id, session)
    post({ type: 'spawned', id, pid: pty.pid })
  }

  function rememberExitedGroup(id: string, pid: number): void {
    if (platform === 'win32') return
    const at = now()
    for (const [key, group] of exitedGroups) {
      if (at - group.exitedAt > EXITED_GROUP_TTL_MS) exitedGroups.delete(key)
    }
    exitedGroups.set(id, { pid, exitedAt: at })
  }

  /**
   * Signals the process group a pty leads (node-pty starts each pty in its
   * own session, so its pid is the group id). Windows has no process groups:
   * the pty is killed instead, and only while it runs.
   */
  function killGroup(id: string, signal: string | undefined): void {
    if (platform === 'win32') {
      withSession(id, (pty) => pty.kill())
      return
    }
    let pid = sessions.get(id)?.pty.pid
    if (pid === undefined) {
      const exited = exitedGroups.get(id)
      if (!exited || now() - exited.exitedAt > EXITED_GROUP_TTL_MS) return
      pid = exited.pid
    }
    try {
      signalProcess(-pid, signal ?? 'SIGTERM')
    } catch (error) {
      // The group is already gone: nothing left to stop.
      if ((error as { code?: unknown }).code === 'ESRCH') return
      post({ type: 'error', id, message: errorMessage(error) })
    }
  }

  /**
   * The pty's foreground process, `null` when it cannot be told: an ended
   * session, a failed read, or Windows, where node-pty always names the shell.
   */
  function foregroundProcess(id: string): string | null {
    const session = sessions.get(id)
    if (!session || platform === 'win32') return null
    try {
      return session.pty.process
    } catch {
      return null
    }
  }

  /** Runs `action` on a live session; requests for ended sessions are races, not errors. */
  function withSession(id: string, action: (pty: PtyProcess) => void): void {
    const session = sessions.get(id)
    if (!session) return
    try {
      action(session.pty)
    } catch (error) {
      post({ type: 'error', id, message: errorMessage(error) })
    }
  }

  return {
    handleMessage(message) {
      const request = decodePtyHostRequest(message)
      if (!request) {
        post({ type: 'error', message: 'Ignored a malformed pty host request.' })
        return
      }
      switch (request.type) {
        case 'spawn':
          spawn(request)
          return
        case 'write':
          withSession(request.id, (pty) => pty.write(request.data))
          return
        case 'resize':
          withSession(request.id, (pty) => pty.resize(request.cols, request.rows))
          return
        case 'foreground':
          post({ type: 'foreground', id: request.id, process: foregroundProcess(request.id) })
          return
        case 'kill':
          if (request.group) {
            killGroup(request.id, request.signal)
            return
          }
          // node-pty rejects POSIX signal names on Windows.
          withSession(request.id, (pty) =>
            pty.kill(platform === 'win32' ? undefined : request.signal)
          )
          return
      }
    },
    dispose() {
      disposed = true
      for (const [id, session] of [...sessions]) {
        endSession(id)
        try {
          session.pty.kill()
        } catch {
          // Already gone.
        }
      }
      // Children that outlived their shell would otherwise outlive the app:
      // their stop's last SIGKILL may never come now.
      const at = now()
      for (const { pid, exitedAt } of exitedGroups.values()) {
        if (at - exitedAt > EXITED_GROUP_TTL_MS) continue
        try {
          signalProcess(-pid, 'SIGKILL')
        } catch {
          // The group is already gone.
        }
      }
      exitedGroups.clear()
    }
  }
}

// node-pty stays external to the bundle (it dlopens a native addon) and is
// resolved from the real filesystem through `require`.
const requireNodePty = createRequire(import.meta.url)

/** Loads node-pty after making its spawn-helper executable. */
export function loadNodePty(): PtyModule {
  const packageDir = dirname(requireNodePty.resolve('node-pty/package.json'))
  ensureSpawnHelperExecutable(packageDir, {
    platform: process.platform,
    arch: process.arch,
    fs: { existsSync, chmodSync }
  })
  return requireNodePty('node-pty') as PtyModule
}

function startUtilityProcessHost(parentPort: Electron.ParentPort): void {
  const host = createPtyHost({
    loadPty: loadNodePty,
    post: (event) => parentPort.postMessage(event)
  })
  parentPort.on('message', (event) => host.handleMessage(event.data))
  // Electron's parent port has no close event: main ends this process with
  // `kill()` (SIGTERM on POSIX) or by exiting. Kill the ptys first so no
  // shell outlives the app; the kernel also hangs up the ptys when this
  // process dies.
  const shutdown = (): void => {
    host.dispose()
    process.exit(0)
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
  process.once('exit', () => host.dispose())
}

// `parentPort` exists only inside an Electron utility process, never in tests.
const parentPort = (process as { parentPort?: Electron.ParentPort }).parentPort
if (parentPort) startUtilityProcessHost(parentPort)
