/**
 * Main-process side of the pty host. Forks the utility process on the first
 * spawn (never on the app startup path), routes its events to sessions by id
 * and, when the process dies, ends every live session and forks a fresh one
 * on the next spawn. The fork is injected so this module never imports
 * Electron; `ptyHostProcess.ts` provides the real one.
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

export type PtySpawnOptions = Omit<PtySpawnRequest, 'type' | 'id'>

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
  /** Output arriving before the first listener is attached is dropped. */
  onData(listener: (data: string) => void): () => void
  /** Called once; a listener attached after the exit is called right away. */
  onExit(listener: (exit: PtyExit) => void): () => void
}

export interface PtyHostClient {
  /** Resolves once the pty runs; rejects when the spawn fails. */
  spawn(options: PtySpawnOptions): Promise<PtyHandle>
  /** Kills the host process and ends every session. */
  dispose(): void
}

export interface PtyHostClientDependencies {
  readonly fork: ForkPtyHost
  /** Host errors that end no spawn (malformed traffic, a failed write). */
  readonly onHostError?: (message: string, id?: string) => void
}

interface PendingSpawn {
  readonly resolve: (handle: PtyHandle) => void
  readonly reject: (error: Error) => void
}

interface LiveSession {
  readonly dataListeners: Set<(data: string) => void>
  readonly exitListeners: Set<(exit: PtyExit) => void>
  exit: PtyExit | null
}

export function createPtyHostClient(dependencies: PtyHostClientDependencies): PtyHostClient {
  const { fork, onHostError } = dependencies
  const pending = new Map<string, PendingSpawn>()
  const sessions = new Map<string, LiveSession>()
  let child: PtyHostChild | null = null
  let disposed = false
  let nextId = 1

  function send(request: PtyHostRequest): void {
    child?.postMessage(request)
  }

  function finishSession(id: string, exit: PtyExit): void {
    const session = sessions.get(id)
    if (!session || session.exit) return
    sessions.delete(id)
    session.exit = exit
    session.dataListeners.clear()
    for (const listener of session.exitListeners) listener(exit)
    session.exitListeners.clear()
  }

  /** Ends every session and pending spawn of a host that is gone. */
  function abandonAll(reason: string): void {
    for (const [id, spawn] of [...pending]) {
      pending.delete(id)
      spawn.reject(new Error(reason))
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
        const spawn = pending.get(event.id)
        if (!spawn) return
        pending.delete(event.id)
        const session: LiveSession = {
          dataListeners: new Set(),
          exitListeners: new Set(),
          exit: null
        }
        sessions.set(event.id, session)
        spawn.resolve(createHandle(event.id, event.pid, session))
        return
      }
      case 'data':
        for (const listener of sessions.get(event.id)?.dataListeners ?? []) listener(event.data)
        return
      case 'exit': {
        const spawn = pending.get(event.id)
        if (spawn) {
          pending.delete(event.id)
          spawn.reject(new Error(`The pty exited before it started (code ${event.exitCode}).`))
          return
        }
        finishSession(event.id, { exitCode: event.exitCode, signal: event.signal })
        return
      }
      case 'error': {
        const spawn = event.id === undefined ? undefined : pending.get(event.id)
        if (spawn && event.id !== undefined) {
          pending.delete(event.id)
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
      if (event) handleEvent(event)
      else onHostError?.('Ignored a malformed pty host event.')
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
        pending.set(id, { resolve, reject })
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
