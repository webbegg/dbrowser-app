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
}

export interface PtyHost {
  /** Handles one raw message from main; malformed messages are reported. */
  handleMessage(message: unknown): void
  /** Kills every live pty and refuses new spawns. */
  dispose(): void
}

const TERMINAL_NAME = 'xterm-256color'

interface PtySession {
  readonly pty: PtyProcess
  readonly subscriptions: readonly PtyDisposable[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createPtyHost(dependencies: PtyHostDependencies): PtyHost {
  const { post } = dependencies
  const platform = dependencies.platform ?? process.platform
  const sessions = new Map<string, PtySession>()
  let ptyModule: PtyModule | null = null
  let disposed = false

  function endSession(id: string): void {
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    for (const subscription of session.subscriptions) subscription.dispose()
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

    const subscriptions = [
      pty.onData((data) => post({ type: 'data', id, data })),
      pty.onExit(({ exitCode, signal }) => {
        endSession(id)
        post({ type: 'exit', id, exitCode, signal: signal ? signal : null })
      })
    ]
    sessions.set(id, { pty, subscriptions })
    post({ type: 'spawned', id, pid: pty.pid })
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
        case 'kill':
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
