/**
 * Main-process side of the pty host. Forks the utility process on the first
 * spawn (never on the app startup path), routes its events to sessions by id
 * and, when the process dies, ends every live session and forks a fresh one
 * on the next spawn. The fork is injected so this module never imports
 * Electron; `ptyHostProcess.ts` provides the real one.
 *
 * A spawn never waits forever: a host that does not answer in time, or
 * answers with a malformed `spawned` event, rejects it. A foreground process
 * query never waits forever either: it answers `null` instead. A pty the host
 * reports for a spawn nobody waits for any more is killed, so a late answer
 * cannot leave an orphan shell behind.
 */
import {
  decodePtyHostEvent,
  type PtyHostEvent,
  type PtyHostRequest,
  type PtySpawnRequest
} from './ptyHostProtocol'

/** The parts of an Electron `UtilityProcess` the client uses. */
export interface PtyHostChild {
  postMessage(message: PtyHostRequest): void
  onMessage(listener: (message: unknown) => void): void
  onExit(listener: (code: number) => void): void
  kill(): void
}

export type ForkPtyHost = () => PtyHostChild

/** What a caller asks the host to spawn; the client assigns the session id. */
export type PtyHostSpawnOptions = Omit<PtySpawnRequest, 'type' | 'id'>

export interface PtyExit {
  /** `null` when the session ended without a process exit (host crash or dispose). */
  readonly exitCode: number | null
  readonly signal: number | null
  /** Why the session ended abnormally; absent for a normal process exit. */
  readonly error?: string
}

export interface PtyHandle {
  readonly id: string
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  /** Sends a POSIX signal name (node-pty's default when omitted). */
  kill(signal?: string): void
  /**
   * Signals the pty's whole process group (a plain kill on Windows). Sent
   * even after the exit: the command's children may outlive it, and the
   * host still reaches their group for a few seconds.
   */
  killGroup(signal: 'SIGTERM' | 'SIGKILL'): void
  /**
   * The name of the pty's foreground process (the shell itself at its
   * prompt), as node-pty reports it; `null` when the host cannot tell (the
   * pty ended, the host did not answer in time, or Windows, where it always
   * names the shell).
   */
  foregroundProcess(): Promise<string | null>
  /** Output arriving before the first listener is attached is dropped. */
  onData(listener: (data: string) => void): () => void
  /** Called once; a listener attached after the exit is called right away. */
  onExit(listener: (exit: PtyExit) => void): () => void
}

export interface PtyHostClient {
  /** Resolves once the pty runs; rejects when the spawn fails. */
  spawn(options: PtyHostSpawnOptions): Promise<PtyHandle>
  /** Kills the host process and ends every session. */
  dispose(): void
}

export interface PtyHostClientDependencies {
  readonly fork: ForkPtyHost
  /** Host errors that end no spawn (malformed traffic, a failed write). */
  readonly onHostError?: (message: string, id?: string) => void
  /** How long a spawn waits for the host's answer before it rejects. */
  readonly spawnTimeoutMs?: number
  /** How long a foreground process query waits before it answers `null`. */
  readonly queryTimeoutMs?: number
}

interface PendingSpawn {
  readonly resolve: (handle: PtyHandle) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

const DEFAULT_SPAWN_TIMEOUT_MS = 10_000
const DEFAULT_QUERY_TIMEOUT_MS = 1_000

type UnknownRecord = Record<string, unknown>

/** The id of a raw `spawned` event that failed to decode, if it has one. */
function malformedSpawnedId(message: unknown): string | null {
  if (typeof message !== 'object' || message === null) return null
  const { type, id } = message as UnknownRecord
  return type === 'spawned' && typeof id === 'string' ? id : null
}

interface LiveSession {
  readonly dataListeners: Set<(data: string) => void>
  readonly exitListeners: Set<(exit: PtyExit) => void>
  /** Askers of the foreground process, answered together by the host's next reply. */
  readonly foregroundWaiters: Set<(process: string | null) => void>
  exit: PtyExit | null
}

export function createPtyHostClient(dependencies: PtyHostClientDependencies): PtyHostClient {
  const { fork, onHostError } = dependencies
  const spawnTimeoutMs = dependencies.spawnTimeoutMs ?? DEFAULT_SPAWN_TIMEOUT_MS
  const queryTimeoutMs = dependencies.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS
  const pending = new Map<string, PendingSpawn>()
  const sessions = new Map<string, LiveSession>()
  let child: PtyHostChild | null = null
  let disposed = false
  let nextId = 1

  function send(request: PtyHostRequest): void {
    child?.postMessage(request)
  }

  /** Removes a pending spawn and stops its timeout; `undefined` when not pending. */
  function takePending(id: string): PendingSpawn | undefined {
    const spawn = pending.get(id)
    if (!spawn) return undefined
    pending.delete(id)
    clearTimeout(spawn.timer)
    return spawn
  }

  /** Kills a pty nobody owns (a late or malformed answer). */
  function killOrphan(id: string): void {
    send({ type: 'kill', id, signal: 'SIGKILL' })
  }

  function finishSession(id: string, exit: PtyExit): void {
    const session = sessions.get(id)
    if (!session || session.exit) return
    sessions.delete(id)
    session.exit = exit
    session.dataListeners.clear()
    answerForeground(session, null)
    for (const listener of session.exitListeners) listener(exit)
    session.exitListeners.clear()
  }

  function answerForeground(session: LiveSession, process: string | null): void {
    const waiters = [...session.foregroundWaiters]
    session.foregroundWaiters.clear()
    for (const waiter of waiters) waiter(process)
  }

  /** Ends every session and pending spawn of a host that is gone. */
  function abandonAll(reason: string): void {
    for (const id of [...pending.keys()]) {
      takePending(id)?.reject(new Error(reason))
    }
    for (const id of [...sessions.keys()]) {
      finishSession(id, { exitCode: null, signal: null, error: reason })
    }
  }

  function createHandle(id: string, pid: number, session: LiveSession): PtyHandle {
    const ifLive = (action: () => void): void => {
      if (!session.exit) action()
    }
    return {
      id,
      pid,
      write: (data) => ifLive(() => send({ type: 'write', id, data })),
      resize: (cols, rows) => ifLive(() => send({ type: 'resize', id, cols, rows })),
      kill: (signal) =>
        ifLive(() =>
          send(signal === undefined ? { type: 'kill', id } : { type: 'kill', id, signal })
        ),
      killGroup: (signal) => send({ type: 'kill', id, signal, group: true }),
      foregroundProcess: () => {
        if (session.exit) return Promise.resolve(null)
        return new Promise<string | null>((resolve) => {
          const asked = session.foregroundWaiters.size > 0
          const timer = setTimeout(() => {
            session.foregroundWaiters.delete(answer)
            resolve(null)
          }, queryTimeoutMs)
          const answer = (process: string | null): void => {
            clearTimeout(timer)
            resolve(process)
          }
          session.foregroundWaiters.add(answer)
          if (!asked) send({ type: 'foreground', id })
        })
      },
      onData(listener) {
        if (session.exit) return () => {}
        session.dataListeners.add(listener)
        return () => session.dataListeners.delete(listener)
      },
      onExit(listener) {
        if (session.exit) {
          listener(session.exit)
          return () => {}
        }
        session.exitListeners.add(listener)
        return () => session.exitListeners.delete(listener)
      }
    }
  }

  function handleEvent(event: PtyHostEvent): void {
    switch (event.type) {
      case 'spawned': {
        const spawn = takePending(event.id)
        if (!spawn) {
          // The spawn timed out (or never existed): nobody will ever own it.
          killOrphan(event.id)
          return
        }
        const session: LiveSession = {
          dataListeners: new Set(),
          exitListeners: new Set(),
          foregroundWaiters: new Set(),
          exit: null
        }
        sessions.set(event.id, session)
        spawn.resolve(createHandle(event.id, event.pid, session))
        return
      }
      case 'data':
        for (const listener of sessions.get(event.id)?.dataListeners ?? []) listener(event.data)
        return
      case 'foreground': {
        const session = sessions.get(event.id)
        if (session) answerForeground(session, event.process)
        return
      }
      case 'exit': {
        const spawn = takePending(event.id)
        if (spawn) {
          spawn.reject(new Error(`The pty exited before it started (code ${event.exitCode}).`))
          return
        }
        finishSession(event.id, { exitCode: event.exitCode, signal: event.signal })
        return
      }
      case 'error': {
        const spawn = event.id === undefined ? undefined : takePending(event.id)
        if (spawn) {
          spawn.reject(new Error(event.message))
          return
        }
        onHostError?.(event.message, event.id)
        return
      }
    }
  }

  function ensureChild(): PtyHostChild {
    if (child) return child
    const forked = fork()
    child = forked
    // Events from a replaced or disposed child are ignored.
    forked.onMessage((message) => {
      if (child !== forked) return
      const event = decodePtyHostEvent(message)
      if (event) {
        handleEvent(event)
        return
      }
      // A malformed answer to a pending spawn would otherwise leave it waiting.
      const spawnedId = malformedSpawnedId(message)
      const spawn = spawnedId === null ? undefined : takePending(spawnedId)
      if (spawn && spawnedId !== null) {
        killOrphan(spawnedId)
        spawn.reject(new Error('The pty host sent a malformed spawn reply.'))
        return
      }
      onHostError?.('Ignored a malformed pty host event.')
    })
    forked.onExit((code) => {
      if (child !== forked) return
      child = null
      abandonAll(`The pty host exited unexpectedly (code ${code}).`)
    })
    return forked
  }

  return {
    spawn(options) {
      if (disposed) return Promise.reject(new Error('The pty host was disposed.'))
      const id = `pty-${nextId++}`
      return new Promise<PtyHandle>((resolve, reject) => {
        let host: PtyHostChild
        try {
          host = ensureChild()
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)))
          return
        }
        const timer = setTimeout(() => {
          if (!takePending(id)) return
          // The host may still start it; kill it now, and again if it does.
          killOrphan(id)
          reject(new Error('The pty host did not start the pty in time.'))
        }, spawnTimeoutMs)
        pending.set(id, { resolve, reject, timer })
        host.postMessage({
          type: 'spawn',
          id,
          file: options.file,
          args: [...options.args],
          cwd: options.cwd,
          env: { ...options.env },
          cols: options.cols,
          rows: options.rows
        })
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      const current = child
      child = null
      current?.kill()
      abandonAll('The pty host was disposed.')
    }
  }
}
