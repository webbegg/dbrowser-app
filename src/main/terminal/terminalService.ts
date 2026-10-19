// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Terminal sessions of the projects, on top of the pty host client. Main
 * owns every shell and its retained output; renderers open a session (or
 * re-attach to one by id, getting its history to replay) and follow it
 * through `TerminalEvent`s.
 *
 * - A shell starts in the project's folder, resolved here from the project
 *   id (the renderer never passes a path or an environment), with the
 *   terminal environment from `terminalEnv.ts`, once the login-shell PATH is
 *   in.
 * - Output is coalesced per session before it is emitted (16 ms, or at once
 *   past 64 Ki characters) and is always emitted before the exit.
 * - Closing a running session sends SIGHUP (what a terminal emulator sends
 *   when its window closes; interactive shells ignore SIGTERM), then SIGKILL
 *   after a grace period, then gives up after another one. A closed session
 *   is forgotten either way and nothing it outputs later is emitted. A
 *   session whose shell exited stays listed, history included, until it is
 *   closed; closing a session still being created waits for it first.
 * - Command sessions (reserved `dev-` ids) belong to main: the dev server
 *   prepares one per project and runs its commands in it, one at a time,
 *   each as `<shell> -lc <command>` with the same folder and environment
 *   rules. Their history spans runs. Renderers attach to them, type into
 *   them and resize them like any terminal, but cannot create, list or
 *   close them.
 *
 * dbrowser changes from upstream: sessions are keyed by project instead of
 * thread, history lives in memory only, and plain promises and timers
 * replace Effect fibers.
 */
import { randomUUID } from 'node:crypto'

import {
  isReservedTerminalId,
  type TerminalCloseInput,
  type TerminalEvent,
  type TerminalListInput,
  type TerminalOpenInput,
  type TerminalResizeInput,
  type TerminalSnapshot,
  type TerminalSummary,
  type TerminalWriteInput
} from '@shared/contracts/terminal'
import type { PtyExit, PtyHandle, PtyHostClient } from '../pty/ptyHostClient'
import { buildTerminalEnv, commandShellArgs, resolveTerminalShell } from './terminalEnv'
import { TerminalHistory, type TerminalHistoryLimits } from './terminalHistory'

export interface TerminalServiceOptions {
  readonly ptyHost: Pick<PtyHostClient, 'spawn'>
  /** The project's folder, or `null` for an unknown project. */
  readonly resolveProject: (projectId: string) => Promise<{ readonly workspaceRoot: string } | null>
  /** Receives every session event (main broadcasts them to the windows). */
  readonly emit: (event: TerminalEvent) => void
  /** Settles once PATH is repaired from the login shell; every spawn waits for it. */
  readonly ready?: Promise<unknown>
  /** The environment terminals start from; defaults to `process.env` at spawn time. */
  readonly baseEnv?: () => NodeJS.ProcessEnv
  readonly platform?: NodeJS.Platform
  /** Checks shell candidates; defaults to `existsSync`. */
  readonly fileExists?: (path: string) => boolean
  /**
   * A project's own variables (its overrides and secrets), read at each
   * spawn and applied over everything else, the blocklist included.
   */
  readonly extraEnv?: (
    projectId: string
  ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>
  readonly now?: () => Date
  readonly createId?: () => string
  /** How long a signalled shell gets before the next step (SIGKILL, then giving up). */
  readonly killGraceMs?: number
  /** How long output is coalesced before it is emitted. */
  readonly outputFlushMs?: number
  /** Pending output of this many characters is emitted at once. */
  readonly outputFlushChars?: number
  readonly historyLimits?: TerminalHistoryLimits
}

export interface CommandSessionInput {
  readonly projectId: string
  /** A reserved id (see `isReservedTerminalId`). */
  readonly terminalId: string
}

export interface RunCommandInput {
  readonly terminalId: string
  /** A command line built by main from known tokens, never from renderer input. */
  readonly command: string
}

export interface TerminalService {
  /**
   * Starts a shell for the project, or re-attaches to `terminalId` when that
   * session exists (resized to the given size, history in the snapshot).
   */
  open(input: TerminalOpenInput): Promise<TerminalSnapshot>
  /** `false` for an unknown or exited session. */
  write(input: TerminalWriteInput): boolean
  /** `false` for an unknown or exited session. */
  resize(input: TerminalResizeInput): boolean
  /**
   * Ends the shell when it runs and forgets the session, waiting for one
   * still being created; `false` when unknown or its creation failed.
   */
  close(input: TerminalCloseInput): Promise<boolean>
  /** A project's sessions in creation order, without history. */
  list(input: TerminalListInput): TerminalSummary[]
  /**
   * Creates the empty command session for a reserved id, so a renderer can
   * attach to it before (and between) runs. Does nothing when it exists.
   */
  prepareCommandSession(input: CommandSessionInput): void
  /**
   * Runs `command` in a prepared command session, in its project's folder,
   * after a dim `$ command` line in its output. Rejects while a command
   * still runs there. The caller owns the process: it follows and stops it
   * through the returned handle, while the session records its output.
   */
  runCommand(input: RunCommandInput): Promise<PtyHandle>
  /**
   * Ends and forgets every session of a removed project, its command session
   * included, waiting for those still being created; resolves once all ended
   * or gave up.
   */
  closeProject(projectId: string): Promise<void>
  /** Ends every shell (app quit) and refuses new sessions; resolves once all ended or gave up. */
  disposeAll(): Promise<void>
}

const DEFAULT_KILL_GRACE_MS = 1_000
const DEFAULT_OUTPUT_FLUSH_MS = 16
const DEFAULT_OUTPUT_FLUSH_CHARS = 64 * 1024
/**
 * Upstream keeps 5,000 lines / 8 MiB. dbrowser keeps the same line count but
 * 2 MiB: the whole history crosses IPC and is replayed by xterm on every
 * re-attach, and several terminals (plus a dev server) run per project.
 */
const DEFAULT_HISTORY_LIMITS: TerminalHistoryLimits = { maxLines: 5_000, maxBytes: 2 * 1024 * 1024 }
/** The size a command starts with before any renderer attached to its session. */
const DEFAULT_COMMAND_SIZE = { cols: 120, rows: 30 } as const
const NOT_AVAILABLE = 'This terminal is not available.'

interface TerminalSession {
  readonly terminalId: string
  readonly projectId: string
  /** Main runs commands in it; renderers only attach (see `prepareCommandSession`). */
  readonly isCommandSession: boolean
  shell: string
  readonly createdAt: string
  /** The last size a renderer gave it; a command session's next run starts at it. */
  size: { cols: number; rows: number }
  /** A command session whose next run is being spawned. */
  launching: boolean
  /** `null` once the shell exited. */
  handle: PtyHandle | null
  exitCode: number | null
  signal: number | null
  readonly history: TerminalHistory
  /** Output not emitted yet. */
  pendingOutput: string[]
  pendingChars: number
  flushTimer: ReturnType<typeof setTimeout> | null
  exited: Promise<void>
  markExited: () => void
  /** The running close/dispose escalation, shared by concurrent callers. */
  stopping: Promise<void> | null
  /** Set once the session is forgotten: its late output and exit are ignored. */
  closed: boolean
}

export function createTerminalService(options: TerminalServiceOptions): TerminalService {
  const { ptyHost, resolveProject, emit } = options
  const ready = options.ready ?? Promise.resolve()
  const baseEnv = options.baseEnv ?? (() => process.env)
  const platform = options.platform ?? process.platform
  const now = options.now ?? (() => new Date())
  const createId = options.createId ?? (() => `term-${randomUUID()}`)
  const killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS
  const outputFlushMs = options.outputFlushMs ?? DEFAULT_OUTPUT_FLUSH_MS
  const outputFlushChars = options.outputFlushChars ?? DEFAULT_OUTPUT_FLUSH_CHARS
  const historyLimits = options.historyLimits ?? DEFAULT_HISTORY_LIMITS
  const sessions = new Map<string, TerminalSession>()
  /** Sessions being created, so a second `open` of the same id waits instead of spawning. */
  const opening = new Map<string, { projectId: string; creating: Promise<TerminalSnapshot> }>()
  let disposed = false

  function summary(session: TerminalSession): TerminalSummary {
    return {
      terminalId: session.terminalId,
      projectId: session.projectId,
      status: session.handle ? 'running' : 'exited',
      pid: session.handle?.pid ?? null,
      shell: session.shell,
      exitCode: session.exitCode,
      signal: session.signal,
      createdAt: session.createdAt
    }
  }

  function snapshot(session: TerminalSession): TerminalSnapshot {
    return { ...summary(session), history: session.history.toString() }
  }

  function flushOutput(session: TerminalSession): void {
    if (session.flushTimer) clearTimeout(session.flushTimer)
    session.flushTimer = null
    if (session.pendingOutput.length === 0) return
    const data = session.pendingOutput.join('')
    session.pendingOutput = []
    session.pendingChars = 0
    emit({ type: 'output', terminalId: session.terminalId, data })
  }

  function handleOutput(session: TerminalSession, data: string): void {
    if (session.closed) return
    session.history.append(data)
    session.pendingOutput.push(data)
    session.pendingChars += data.length
    if (session.pendingChars >= outputFlushChars) {
      flushOutput(session)
      return
    }
    session.flushTimer ??= setTimeout(() => flushOutput(session), outputFlushMs)
  }

  function handleExit(session: TerminalSession, exit: PtyExit): void {
    if (session.closed || !session.handle) return
    flushOutput(session)
    session.handle = null
    session.exitCode = exit.exitCode
    session.signal = exit.signal
    // A pty host crash (or dispose) ends the session without a process exit.
    if (exit.error !== undefined) {
      emit({ type: 'error', terminalId: session.terminalId, message: exit.error })
    }
    emit({
      type: 'exited',
      terminalId: session.terminalId,
      exitCode: exit.exitCode,
      signal: exit.signal
    })
    session.markExited()
  }

  /** Resolves `true` once the shell exited, `false` when `ms` passed first. */
  function waitForExit(session: TerminalSession, ms: number): Promise<boolean> {
    if (!session.handle) return Promise.resolve(true)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
    })
    return Promise.race([session.exited.then(() => true), timeout]).finally(() =>
      clearTimeout(timer)
    )
  }

  /**
   * SIGHUP, then SIGKILL after the grace period, then gives up after another
   * one. The pty host drops signal names on Windows, where node-pty ends the
   * process its own way.
   */
  function stop(session: TerminalSession): Promise<void> {
    if (!session.handle) return Promise.resolve()
    session.stopping ??= (async () => {
      try {
        session.handle?.kill('SIGHUP')
        if (await waitForExit(session, killGraceMs)) return
        session.handle?.kill('SIGKILL')
        // A host that does not answer any more is killed with the pty host itself.
        await waitForExit(session, killGraceMs)
      } finally {
        session.stopping = null
      }
    })()
    return session.stopping
  }

  /** Emits what is pending, then detaches the session from its pty for good. */
  function forget(session: TerminalSession): void {
    flushOutput(session)
    session.closed = true
    if (sessions.get(session.terminalId) === session) sessions.delete(session.terminalId)
  }

  /** A promise the next exit of the session resolves. */
  function exitSignal(): { exited: Promise<void>; markExited: () => void } {
    let markExited: () => void = () => {}
    const exited = new Promise<void>((resolve) => (markExited = resolve))
    return { exited, markExited }
  }

  function attach(session: TerminalSession, input: TerminalOpenInput): TerminalSnapshot {
    if (session.projectId !== input.projectId) {
      throw new Error('The terminal belongs to another project.')
    }
    session.size = { cols: input.cols, rows: input.rows }
    session.handle?.resize(input.cols, input.rows)
    // Every output event sent before the snapshot is part of its history.
    flushOutput(session)
    return snapshot(session)
  }

  async function createSession(
    terminalId: string,
    input: TerminalOpenInput
  ): Promise<TerminalSnapshot> {
    const project = await resolveProject(input.projectId)
    if (!project) throw new Error('Project not found')
    await ready
    const extraEnv = (await options.extraEnv?.(input.projectId)) ?? {}
    if (disposed) throw new Error('Terminals are shutting down.')
    const env = baseEnv()
    const shell = resolveTerminalShell({
      env,
      platform,
      ...(options.fileExists ? { fileExists: options.fileExists } : {})
    })
    const handle = await ptyHost.spawn({
      file: shell.file,
      args: [...shell.args],
      cwd: project.workspaceRoot,
      env: buildTerminalEnv(env, extraEnv, platform),
      cols: input.cols,
      rows: input.rows
    })
    if (disposed) {
      handle.kill('SIGKILL')
      throw new Error('Terminals are shutting down.')
    }
    const session: TerminalSession = {
      terminalId,
      projectId: input.projectId,
      isCommandSession: false,
      shell: shell.file,
      createdAt: now().toISOString(),
      size: { cols: input.cols, rows: input.rows },
      launching: false,
      handle,
      exitCode: null,
      signal: null,
      history: new TerminalHistory(historyLimits),
      pendingOutput: [],
      pendingChars: 0,
      flushTimer: null,
      ...exitSignal(),
      stopping: null,
      closed: false
    }
    sessions.set(terminalId, session)
    handle.onData((data) => handleOutput(session, data))
    handle.onExit((exit) => handleExit(session, exit))
    return snapshot(session)
  }

  async function launchCommand(session: TerminalSession, command: string): Promise<PtyHandle> {
    const project = await resolveProject(session.projectId)
    if (!project) throw new Error('Project not found')
    await ready
    const extraEnv = (await options.extraEnv?.(session.projectId)) ?? {}
    if (disposed) throw new Error('Terminals are shutting down.')
    const env = baseEnv()
    const shell = resolveTerminalShell({
      env,
      platform,
      ...(options.fileExists ? { fileExists: options.fileExists } : {})
    })
    // Announced before the spawn, so a failed start still shows what was tried.
    const separator = session.history.byteLength > 0 ? '\r\n' : ''
    handleOutput(session, `${separator}\u001b[2m$ ${command}\u001b[22m\r\n`)
    flushOutput(session)
    const handle = await ptyHost.spawn({
      file: shell.file,
      args: commandShellArgs(shell.file, command, platform),
      cwd: project.workspaceRoot,
      env: buildTerminalEnv(env, extraEnv, platform),
      cols: session.size.cols,
      rows: session.size.rows
    })
    if (disposed) {
      handle.killGroup('SIGKILL')
      throw new Error('Terminals are shutting down.')
    }
    Object.assign(session, {
      shell: shell.file,
      handle,
      exitCode: null,
      signal: null,
      ...exitSignal()
    })
    // Only the current run feeds the session.
    handle.onData((data) => {
      if (session.handle === handle) handleOutput(session, data)
    })
    handle.onExit((exit) => {
      if (session.handle === handle) handleExit(session, exit)
    })
    return handle
  }

  return {
    async open(input) {
      if (disposed) throw new Error('Terminals are shutting down.')
      if (input.terminalId !== undefined && isReservedTerminalId(input.terminalId)) {
        const existing = sessions.get(input.terminalId)
        if (!existing) throw new Error(NOT_AVAILABLE)
        return attach(existing, input)
      }
      if (input.terminalId !== undefined) {
        // Only yield when a creation is in flight: the check-and-register
        // below must stay synchronous so two opens never both spawn.
        const inFlight = opening.get(input.terminalId)
        if (inFlight) await inFlight.creating
        const existing = sessions.get(input.terminalId)
        if (existing) return attach(existing, input)
      }
      const terminalId = input.terminalId ?? createId()
      const creating = createSession(terminalId, input)
      opening.set(terminalId, { projectId: input.projectId, creating })
      try {
        return await creating
      } finally {
        opening.delete(terminalId)
      }
    },

    write({ terminalId, data }) {
      const handle = sessions.get(terminalId)?.handle
      if (!handle) return false
      handle.write(data)
      return true
    },

    resize({ terminalId, cols, rows }) {
      const session = sessions.get(terminalId)
      if (session) session.size = { cols, rows }
      const handle = session?.handle
      if (!handle) return false
      handle.resize(cols, rows)
      return true
    },

    async close({ terminalId }) {
      // Command sessions end with their owner (the dev server), not with a tab.
      if (isReservedTerminalId(terminalId)) return false
      const inFlight = opening.get(terminalId)
      if (inFlight) await inFlight.creating.catch(() => null)
      const session = sessions.get(terminalId)
      if (!session || session.closed) return false
      await stop(session)
      forget(session)
      return true
    },

    list({ projectId }) {
      return [...sessions.values()]
        .filter((session) => session.projectId === projectId && !session.isCommandSession)
        .map(summary)
    },

    prepareCommandSession({ projectId, terminalId }) {
      if (!isReservedTerminalId(terminalId)) {
        throw new Error('Command sessions need a reserved id.')
      }
      if (disposed) throw new Error('Terminals are shutting down.')
      const existing = sessions.get(terminalId)
      if (existing) {
        if (existing.projectId !== projectId) {
          throw new Error('The terminal belongs to another project.')
        }
        return
      }
      sessions.set(terminalId, {
        terminalId,
        projectId,
        isCommandSession: true,
        shell: '',
        createdAt: now().toISOString(),
        size: { ...DEFAULT_COMMAND_SIZE },
        launching: false,
        handle: null,
        exitCode: null,
        signal: null,
        history: new TerminalHistory(historyLimits),
        pendingOutput: [],
        pendingChars: 0,
        flushTimer: null,
        ...exitSignal(),
        stopping: null,
        closed: false
      })
    },

    async runCommand({ terminalId, command }) {
      const session = sessions.get(terminalId)
      if (!session?.isCommandSession) throw new Error(NOT_AVAILABLE)
      if (session.handle || session.launching) {
        throw new Error('A command is already running in this terminal.')
      }
      session.launching = true
      try {
        return await launchCommand(session, command)
      } finally {
        session.launching = false
      }
    },

    async closeProject(projectId) {
      const inFlight = [...opening.values()].filter((entry) => entry.projectId === projectId)
      await Promise.all(inFlight.map((entry) => entry.creating.catch(() => null)))
      const owned = [...sessions.values()].filter((session) => session.projectId === projectId)
      await Promise.all(owned.map(stop))
      for (const session of owned) forget(session)
    },

    async disposeAll() {
      disposed = true
      await Promise.all([...sessions.values()].map(stop))
      for (const session of [...sessions.values()]) forget(session)
    }
  }
}
