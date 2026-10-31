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
 * - Setup sessions (reserved `setup-` ids) are onboarding's install and
 *   sign-in shells: one per provider, in the user's home folder, with the
 *   terminal environment but no project variables. Main types the command
 *   it chose at the prompt, without Enter, once the shell printed something
 *   and went quiet (rc files can take seconds), so the user reviews it and
 *   presses Enter. Opening a running one re-attaches to it; renderers close
 *   them like their own shells.
 *
 * dbrowser changes from upstream: sessions are keyed by project instead of
 * thread, history lives in memory only, and plain promises and timers
 * replace Effect fibers.
 */
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename } from 'node:path'

import {
  isAgentTerminalId,
  isCommandTerminalId,
  isReservedTerminalId,
  isSetupTerminalId,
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
  /**
   * dbrowser's own variables for an agent started in a project's shell
   * (`dbrowserAgentEnv`), read at each spawn and applied last. Only
   * interactive project shells get them, not command sessions (dev servers)
   * or setup shells.
   */
  readonly agentEnv?: (projectId: string) => Readonly<Record<string, string>>
  readonly now?: () => Date
  readonly createId?: () => string
  /** How long a signalled shell gets before the next step (SIGKILL, then giving up). */
  readonly killGraceMs?: number
  /** How long output is coalesced before it is emitted. */
  readonly outputFlushMs?: number
  /** Pending output of this many characters is emitted at once. */
  readonly outputFlushChars?: number
  readonly historyLimits?: TerminalHistoryLimits
  /** The folder setup sessions start in; defaults to `os.homedir()`. */
  readonly homeDir?: () => string
  /** How long a setup shell's output must pause before its command is typed. */
  readonly setupReadySettleMs?: number
  /** The longest a setup shell's first output can delay typing its command. */
  readonly setupReadyMaxWaitMs?: number
}

export interface CommandSessionInput {
  readonly projectId: string
  /** A reserved id (see `isReservedTerminalId`). */
  readonly terminalId: string
}

export interface SetupSessionInput {
  /** A setup id (see `isSetupTerminalId`). */
  readonly terminalId: string
  /** Typed at the prompt without Enter; chosen by main, never by a renderer. */
  readonly command: string
  readonly cols: number
  readonly rows: number
}

export interface AgentSessionInput {
  readonly projectId: string
  /** An agent id (see `isAgentTerminalId`). */
  readonly terminalId: string
  /** Typed at the prompt once the shell is ready; chosen by main, never by a renderer. */
  readonly command: string
  readonly cols: number
  readonly rows: number
}

export interface RunCommandInput {
  readonly terminalId: string
  /** A command line built by main from known tokens, never from renderer input. */
  readonly command: string
}

/** A project's interactive shells, split by whether one runs a command. */
export interface TerminalActivity {
  /** Shells running a command, or whose foreground process is unknown. */
  readonly busy: number
  /** Shells at their prompt, and exited ones still listed. */
  readonly idle: number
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
   * Which of a project's shells (not its command sessions) run a command: a
   * shell is idle while its foreground process is the shell itself.
   */
  activity(projectId: string): Promise<TerminalActivity>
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
   * Starts a setup shell in the user's home folder and types `command` once
   * it is ready, or re-attaches to the running one with that id (resized,
   * nothing typed again). An exited one is replaced by a fresh shell.
   */
  openSetupSession(input: SetupSessionInput): Promise<TerminalSnapshot>
  /**
   * Starts a shell in the project's folder, with its environment, and types
   * `command` once it is ready, or re-attaches to the running one with that
   * id for the same project (resized, nothing typed again). One that exited
   * or belongs to another project is replaced. Agent sessions are not listed,
   * but count in the project's activity and end with it.
   */
  openAgentSession(input: AgentSessionInput): Promise<TerminalSnapshot>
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
/** Setup sessions belong to no project. */
const SETUP_PROJECT_ID = ''
const DEFAULT_SETUP_READY_SETTLE_MS = 250
const DEFAULT_SETUP_READY_MAX_WAIT_MS = 2_000
/** Windows install commands are PowerShell, whatever `COMSPEC` says. */
const WINDOWS_SETUP_SHELL = { file: 'powershell.exe', args: ['-NoLogo'] } as const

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

/** A process name as a shell path is compared: `-zsh` and `/bin/zsh` are both `zsh`. */
function processName(name: string): string {
  return basename(name.trim()).replace(/^-/, '')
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
  const homeDir = options.homeDir ?? homedir
  const setupReadySettleMs = options.setupReadySettleMs ?? DEFAULT_SETUP_READY_SETTLE_MS
  const setupReadyMaxWaitMs = options.setupReadyMaxWaitMs ?? DEFAULT_SETUP_READY_MAX_WAIT_MS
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

  function newSession(fields: {
    terminalId: string
    projectId: string
    isCommandSession: boolean
    shell: string
    size: { cols: number; rows: number }
    handle: PtyHandle | null
  }): TerminalSession {
    return {
      ...fields,
      createdAt: now().toISOString(),
      launching: false,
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
  }

  function attach(
    session: TerminalSession,
    size: { readonly cols: number; readonly rows: number }
  ): TerminalSnapshot {
    session.size = { cols: size.cols, rows: size.rows }
    session.handle?.resize(size.cols, size.rows)
    // Every output event sent before the snapshot is part of its history.
    flushOutput(session)
    return snapshot(session)
  }

  function attachToProject(session: TerminalSession, input: TerminalOpenInput): TerminalSnapshot {
    if (session.projectId !== input.projectId) {
      throw new Error('The terminal belongs to another project.')
    }
    return attach(session, input)
  }

  /** Starts a project shell; `command`, when given, is typed once the shell is ready. */
  async function createSession(
    terminalId: string,
    input: TerminalOpenInput,
    command?: string
  ): Promise<TerminalSnapshot> {
    const project = await resolveProject(input.projectId)
    if (!project) throw new Error('Project not found')
    await ready
    const extraEnv = {
      ...((await options.extraEnv?.(input.projectId)) ?? {}),
      ...options.agentEnv?.(input.projectId)
    }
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
    const session = newSession({
      terminalId,
      projectId: input.projectId,
      isCommandSession: false,
      shell: shell.file,
      size: { cols: input.cols, rows: input.rows },
      handle
    })
    sessions.set(terminalId, session)
    const typing = command === undefined ? null : typeWhenReady(session, handle, command)
    handle.onData((data) => {
      handleOutput(session, data)
      typing?.onOutput()
    })
    handle.onExit((exit) => {
      typing?.cancel()
      handleExit(session, exit)
    })
    return snapshot(session)
  }

  /**
   * Types `command` (no Enter) once the shell is ready: its first output
   * starts a settle delay that each later chunk restarts, capped at the
   * maximum wait from that first output. Nothing is typed into a shell that
   * exited or was closed first.
   */
  function typeWhenReady(
    session: TerminalSession,
    handle: PtyHandle,
    command: string
  ): { onOutput: () => void; cancel: () => void } {
    let firstOutputAt: number | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let done = false
    const cancel = (): void => {
      done = true
      if (timer) clearTimeout(timer)
      timer = null
    }
    const type = (): void => {
      const alive = !session.closed && session.handle === handle
      cancel()
      if (alive) handle.write(command)
    }
    return {
      onOutput: () => {
        if (done) return
        const at = Date.now()
        firstOutputAt ??= at
        if (timer) clearTimeout(timer)
        const left = firstOutputAt + setupReadyMaxWaitMs - at
        timer = setTimeout(type, Math.max(0, Math.min(setupReadySettleMs, left)))
      },
      cancel
    }
  }

  async function createSetupSession(input: SetupSessionInput): Promise<TerminalSnapshot> {
    await ready
    if (disposed) throw new Error('Terminals are shutting down.')
    const env = baseEnv()
    const shell =
      platform === 'win32'
        ? WINDOWS_SETUP_SHELL
        : resolveTerminalShell({
            env,
            platform,
            ...(options.fileExists ? { fileExists: options.fileExists } : {})
          })
    const handle = await ptyHost.spawn({
      file: shell.file,
      args: [...shell.args],
      cwd: homeDir(),
      // No project: none of a project's overrides or secrets.
      env: buildTerminalEnv(env, {}, platform),
      cols: input.cols,
      rows: input.rows
    })
    if (disposed) {
      handle.kill('SIGKILL')
      throw new Error('Terminals are shutting down.')
    }
    const session = newSession({
      terminalId: input.terminalId,
      projectId: SETUP_PROJECT_ID,
      isCommandSession: false,
      shell: shell.file,
      size: { cols: input.cols, rows: input.rows },
      handle
    })
    sessions.set(input.terminalId, session)
    const typing = typeWhenReady(session, handle, input.command)
    handle.onData((data) => {
      handleOutput(session, data)
      typing.onOutput()
    })
    handle.onExit((exit) => {
      typing.cancel()
      handleExit(session, exit)
    })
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
        // Setup sessions are opened (and re-attached) through `openSetupSession`.
        const existing = isCommandTerminalId(input.terminalId)
          ? sessions.get(input.terminalId)
          : undefined
        if (!existing) throw new Error(NOT_AVAILABLE)
        return attachToProject(existing, input)
      }
      if (input.terminalId !== undefined) {
        // Only yield when a creation is in flight: the check-and-register
        // below must stay synchronous so two opens never both spawn.
        const inFlight = opening.get(input.terminalId)
        if (inFlight) await inFlight.creating
        const existing = sessions.get(input.terminalId)
        if (existing) return attachToProject(existing, input)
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
      if (isCommandTerminalId(terminalId)) return false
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
        .filter(
          (session) =>
            session.projectId === projectId &&
            !session.isCommandSession &&
            !isAgentTerminalId(session.terminalId)
        )
        .map(summary)
    },

    async activity(projectId) {
      const shells = [...sessions.values()].filter(
        (session) => session.projectId === projectId && !session.isCommandSession
      )
      const busy = await Promise.all(
        shells.map(async (session) => {
          if (!session.handle) return false
          const foreground = await session.handle.foregroundProcess()
          return foreground === null || processName(foreground) !== processName(session.shell)
        })
      )
      const busyCount = busy.filter(Boolean).length
      return { busy: busyCount, idle: shells.length - busyCount }
    },

    prepareCommandSession({ projectId, terminalId }) {
      if (!isCommandTerminalId(terminalId)) {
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
      sessions.set(
        terminalId,
        newSession({
          terminalId,
          projectId,
          isCommandSession: true,
          shell: '',
          size: { ...DEFAULT_COMMAND_SIZE },
          handle: null
        })
      )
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

    async openSetupSession(input) {
      if (disposed) throw new Error('Terminals are shutting down.')
      const { terminalId } = input
      if (!isSetupTerminalId(terminalId)) throw new Error('Setup sessions need a setup id.')
      // Same check-and-register rule as `open`: only yield while a creation
      // is in flight, so two opens never both spawn.
      for (let inFlight = opening.get(terminalId); inFlight; inFlight = opening.get(terminalId)) {
        await inFlight.creating.catch(() => null)
      }
      const existing = sessions.get(terminalId)
      if (existing?.handle) return attach(existing, input)
      // An exited shell is replaced; its renderer closes it on the exit anyway.
      if (existing) forget(existing)
      const creating = createSetupSession(input)
      opening.set(terminalId, { projectId: SETUP_PROJECT_ID, creating })
      try {
        return await creating
      } finally {
        opening.delete(terminalId)
      }
    },

    async openAgentSession(input) {
      if (disposed) throw new Error('Terminals are shutting down.')
      const { terminalId, projectId } = input
      if (!isAgentTerminalId(terminalId)) throw new Error('Agent sessions need an agent id.')
      // Same check-and-register rule as `open`: only yield while a creation
      // is in flight or a replaced session ends, and look again after each
      // wait, so two opens never both spawn.
      for (;;) {
        const inFlight = opening.get(terminalId)
        if (inFlight) {
          await inFlight.creating.catch(() => null)
          continue
        }
        const existing = sessions.get(terminalId)
        if (!existing) break
        if (existing.handle && existing.projectId === projectId) return attach(existing, input)
        // An exited shell, or another workspace's agent: replaced.
        await stop(existing)
        forget(existing)
      }
      if (disposed) throw new Error('Terminals are shutting down.')
      const creating = createSession(terminalId, input, input.command)
      opening.set(terminalId, { projectId, creating })
      try {
        return await creating
      } finally {
        opening.delete(terminalId)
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
