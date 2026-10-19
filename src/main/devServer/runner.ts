/**
 * Dev server runner: the install → dev state machine with URL detection, a
 * readiness probe and a process-group kill. One runner per project.
 *
 * Each command runs in a pty (`DevProcess`, the pty handle of the dev
 * server's terminal session), so stdout and stderr arrive merged and the
 * output also streams to the drawer. Only the dev phase is parsed, line by
 * line, for Vite's `Local:` URL. Stopping signals the whole process group:
 * SIGTERM, then SIGKILL after a grace period, even when the shell already
 * exited, since a child may have ignored SIGTERM. A failed run's state is
 * published at once, but a restart spawns nothing until that run's process
 * is gone: its terminal runs one command at a time. Disposing (app quit,
 * project removal) stops the same way but does not leave the SIGKILL to a
 * timer: it is sent as soon as the leader exited, and dispose resolves after
 * it, so the pty host is still there to deliver it.
 */
import {
  isDevServerActive,
  type DevServerRunErrorCode,
  type DevServerState
} from '@shared/contracts/devServer'
import { isLoopbackUrl, parseDevUrl } from './url'

const URL_TIMEOUT_MS = 60_000
const PROBE_TIMEOUT_MS = 15_000
const PROBE_RETRY_MS = 250
const KILL_GRACE_MS = 3000
/** A line longer than this (a progress bar without newlines) keeps only its tail. */
const MAX_PENDING_LINE = 64 * 1024

type Phase = 'install' | 'dev'

export interface DevProcessExit {
  /** `null` when the process ended without an exit code (killed with the pty host). */
  readonly exitCode: number | null
  readonly signal: number | null
  /** Why the process ended abnormally, if known. */
  readonly error?: string
}

/** The pty adapter: what the runner needs from a spawned command. */
export interface DevProcess {
  readonly pid: number
  onData(listener: (data: string) => void): () => void
  /** Called once; a listener attached after the exit is called right away. */
  onExit(listener: (exit: DevProcessExit) => void): () => void
  /** Signals the process group the command leads. */
  killGroup(signal: 'SIGTERM' | 'SIGKILL'): void
}

export interface RunnerDeps {
  /** Starts a command line in the project folder, resolving once it runs. */
  spawn(command: string): Promise<DevProcess>
  probe(url: string): Promise<boolean>
}

export interface RunPlan {
  /** The install command line, or `null` when `node_modules` is present. */
  readonly install: string | null
  readonly dev: string
}

export interface Runner {
  /** Throws `RunnerBusyError` unless idle, stopped or failed. */
  start(plan: RunPlan): void
  /** Idempotent; resolves after the exit or the SIGKILL escalation. */
  stop(): Promise<void>
  /**
   * Stops like `stop`, then sends every pending group SIGKILL at once (after
   * the leader exited or the grace period passed) instead of on its timer.
   * Resolves once every SIGKILL was sent.
   */
  dispose(): Promise<void>
  getState(): DevServerState
  isActive(): boolean
  subscribe(listener: (state: DevServerState) => void): () => void
}

export class RunnerBusyError extends Error {
  constructor() {
    super('The dev server is already running.')
    this.name = 'RunnerBusyError'
  }
}

interface Proc {
  readonly child: DevProcess
  readonly phase: Phase
  exited: boolean
  exitCode: number | null
  readonly exitPromise: Promise<void>
  terminating?: Promise<void>
  /** Sends the group SIGKILL now, unless it was sent already; set by `terminate`. */
  sweep?: () => void
  /** Resolves once the group SIGKILL was sent. */
  swept?: Promise<void>
}

/** One Run per start(); events from a superseded run are dropped (generation guard). */
interface Run {
  settled: boolean
  stopRequested: boolean
  urlSeen: boolean
  proc: Proc | null
  /** The spawn in flight, which a stop waits for. */
  launching: Promise<void> | null
  /** Resolves once the run this one replaced has no process left. */
  readonly previousEnded: Promise<void>
  readonly timers: Set<ReturnType<typeof setTimeout>>
}

function createLineSplitter(onLine: (line: string) => void): (chunk: string) => void {
  let pending = ''
  return (chunk) => {
    pending += chunk
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ''
    if (pending.length > MAX_PENDING_LINE) pending = pending.slice(-MAX_PENDING_LINE)
    lines.forEach(onLine)
  }
}

export function createRunner(deps: RunnerDeps): Runner {
  const listeners = new Set<(state: DevServerState) => void>()
  let state: DevServerState = { status: 'idle' }
  let current: Run | null = null
  let stopping: Promise<void> | null = null
  /** Terminated processes whose group SIGKILL has not been sent yet. */
  const unswept = new Set<Proc>()

  function setState(next: DevServerState): void {
    state = next
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch {
        // A faulty subscriber must not break the state machine.
      }
    }
  }

  const isActive = (): boolean => isDevServerActive(state)

  const isLive = (run: Run): boolean => run === current && !run.settled

  function later(run: Run, ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      run.timers.delete(timer)
      fn()
    }, ms)
    run.timers.add(timer)
  }

  function clearTimers(run: Run): void {
    run.timers.forEach(clearTimeout)
    run.timers.clear()
  }

  function terminate(proc: Proc): Promise<void> {
    if (proc.exited) return Promise.resolve()
    // The SIGKILL sweep is bound to this proc's own group and always fires
    // after the grace period, even if the leader exited meanwhile: a
    // descendant may have ignored SIGTERM. stop() still resolves as soon as
    // the leader is gone.
    proc.terminating ??= (async () => {
      let resolveSwept: () => void = () => undefined
      proc.swept = new Promise<void>((resolve) => (resolveSwept = resolve))
      const timer = setTimeout(() => proc.sweep?.(), KILL_GRACE_MS)
      proc.sweep = () => {
        if (!unswept.delete(proc)) return
        clearTimeout(timer)
        proc.child.killGroup('SIGKILL')
        resolveSwept()
      }
      unswept.add(proc)
      proc.child.killGroup('SIGTERM')
      await Promise.race([proc.exitPromise, proc.swept])
    })()
    return proc.terminating
  }

  /** Waits for the leader to exit (or the grace period), then sends the group SIGKILL now. */
  async function sweepNow(proc: Proc): Promise<void> {
    await Promise.race([proc.exitPromise, proc.swept])
    proc.sweep?.()
  }

  /** Resolves once the run's process is gone (or was SIGKILLed and given a moment to exit). */
  async function ended(run: Run): Promise<void> {
    if (run.launching) await run.launching
    const proc = run.proc
    if (!proc || proc.exited) return
    await terminate(proc)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      proc.exitPromise,
      new Promise<void>((resolve) => (timer = setTimeout(resolve, KILL_GRACE_MS)))
    ])
    clearTimeout(timer)
  }

  function fail(
    run: Run,
    code: DevServerRunErrorCode,
    message: string,
    options: { exitCode?: number | null; kill?: Proc | null } = {}
  ): void {
    if (!isLive(run)) return
    run.settled = true
    clearTimers(run)
    setState({ status: 'error', code, message, exitCode: options.exitCode ?? null })
    if (options.kill) void terminate(options.kill)
  }

  function startProbing(run: Run, url: string): void {
    later(run, PROBE_TIMEOUT_MS, () =>
      fail(run, 'PROBE_TIMEOUT', 'The dev server did not become reachable.', { kill: run.proc })
    )
    const attempt = async (): Promise<void> => {
      let ready = false
      try {
        ready = await deps.probe(url)
      } catch {
        ready = false
      }
      if (!isLive(run) || run.stopRequested) return
      if (ready) {
        clearTimers(run)
        setState({ status: 'running', url })
      } else {
        later(run, PROBE_RETRY_MS, () => void attempt())
      }
    }
    void attempt()
  }

  function onDevLine(run: Run, line: string): void {
    if (run.urlSeen || !isLive(run) || run.stopRequested) return
    const url = parseDevUrl(line)
    if (!url) return
    run.urlSeen = true
    clearTimers(run)
    if (!isLoopbackUrl(url)) {
      fail(run, 'URL_NOT_LOOPBACK', `The dev server reported a non-loopback URL: ${url}`, {
        kill: run.proc
      })
      return
    }
    startProbing(run, url)
  }

  async function launch(run: Run, command: string, phase: Phase, plan: RunPlan): Promise<void> {
    await run.previousEnded
    if (run.stopRequested || !isLive(run)) return
    let child: DevProcess
    try {
      child = await deps.spawn(command)
    } catch (error) {
      if (!run.stopRequested) fail(run, 'SPAWN_FAILED', spawnFailureMessage(command, error))
      return
    }

    let resolveExit: () => void = () => undefined
    const proc: Proc = {
      child,
      phase,
      exited: false,
      exitCode: null,
      exitPromise: new Promise<void>((resolve) => (resolveExit = resolve))
    }
    run.proc = proc
    child.onExit((exit) => {
      proc.exited = true
      proc.exitCode = exit.exitCode
      resolveExit()
      onExit(run, proc, exit, plan)
    })
    // A stop that arrived during the spawn terminates the proc itself; a run
    // that failed (a timeout) or was replaced meanwhile must not keep it.
    if (run.stopRequested) return
    if (!isLive(run)) {
      void terminate(proc)
      return
    }
    if (phase === 'dev') child.onData(createLineSplitter((line) => onDevLine(run, line)))
  }

  function onExit(run: Run, proc: Proc, exit: DevProcessExit, plan: RunPlan): void {
    if (!isLive(run) || run.stopRequested || run.proc !== proc) return
    const how =
      exit.signal !== null && exit.signal !== 0
        ? `signal ${exit.signal}`
        : exit.exitCode !== null
          ? `exit code ${exit.exitCode}`
          : (exit.error ?? 'no exit code')
    if (proc.phase === 'install') {
      if (exit.exitCode === 0 && !exit.signal) startDev(run, plan)
      else fail(run, 'INSTALL_FAILED', `Install failed with ${how}.`, { exitCode: exit.exitCode })
    } else {
      fail(run, 'DEV_EXITED', `The dev server exited with ${how}.`, { exitCode: exit.exitCode })
    }
  }

  function startDev(run: Run, plan: RunPlan): void {
    if (state.status !== 'starting') setState({ status: 'starting' })
    later(run, URL_TIMEOUT_MS, () =>
      fail(run, 'URL_TIMEOUT', 'The dev server URL was not detected.', { kill: run.proc })
    )
    track(run, launch(run, plan.dev, 'dev', plan))
  }

  function track(run: Run, launching: Promise<void>): void {
    const tracked = launching.finally(() => {
      if (run.launching === tracked) run.launching = null
    })
    run.launching = tracked
  }

  function stop(): Promise<void> {
    if (stopping) return stopping
    const run = current
    if (!run || !isActive()) return Promise.resolve()
    run.stopRequested = true
    clearTimers(run)
    stopping = (async () => {
      if (run.launching) await run.launching
      if (run.proc) await terminate(run.proc)
      run.settled = true
      setState({ status: 'stopped', exitCode: run.proc?.exitCode ?? null })
    })().finally(() => {
      stopping = null
    })
    return stopping
  }

  return {
    start(plan) {
      if (isActive()) throw new RunnerBusyError()
      const previous = current
      const run: Run = {
        settled: false,
        stopRequested: false,
        urlSeen: false,
        proc: null,
        launching: null,
        previousEnded: previous ? ended(previous) : Promise.resolve(),
        timers: new Set()
      }
      current = run
      if (plan.install) {
        setState({ status: 'installing' })
        track(run, launch(run, plan.install, 'install', plan))
      } else {
        startDev(run, plan)
      }
    },

    stop,

    async dispose() {
      await stop()
      await Promise.all([...unswept].map(sweepNow))
    },

    getState: () => state,

    isActive,

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

function spawnFailureMessage(command: string, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error)
  return `Could not run "${command}": ${reason}`
}
