import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import type { DevServerState } from '@shared/contracts/devServer'
import {
  createRunner,
  RunnerBusyError,
  type DevProcess,
  type DevProcessExit,
  type Runner,
  type RunPlan
} from './runner'

type KillSignal = 'SIGTERM' | 'SIGKILL'

class FakeProcess implements DevProcess {
  private dataListeners = new Set<(data: string) => void>()
  private exitListeners = new Set<(exit: DevProcessExit) => void>()
  private exit: DevProcessExit | null = null

  get exited(): boolean {
    return this.exit !== null
  }

  constructor(
    readonly pid: number,
    private readonly onKill: (pid: number, signal: KillSignal) => void
  ) {}

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  onExit(listener: (exit: DevProcessExit) => void): () => void {
    if (this.exit) {
      listener(this.exit)
      return () => {}
    }
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  killGroup(signal: KillSignal): void {
    this.onKill(this.pid, signal)
  }

  out(text: string): void {
    for (const listener of this.dataListeners) listener(text)
  }

  end(exitCode: number | null, signal: number | null = null): void {
    if (this.exit) return
    this.exit = { exitCode, signal }
    this.dataListeners.clear()
    for (const listener of this.exitListeners) listener(this.exit)
  }
}

interface Spawned {
  command: string
  child: FakeProcess
}

interface HarnessOptions {
  probe?: (url: string) => Promise<boolean>
  exitOnSigterm?: boolean
  spawnFails?: boolean
  /** Spawns resolve only when `release()` is called. */
  holdSpawns?: boolean
}

interface Harness {
  runner: Runner
  spawned: Spawned[]
  killTree: Mock<(pid: number, signal: KillSignal) => void>
  probe: Mock<(url: string) => Promise<boolean>>
  states: DevServerState[]
  release: () => void
  tick: (ms?: number) => Promise<void>
  begin: (plan: RunPlan) => Promise<void>
}

const INSTALL = 'pnpm install'
const DEV = 'pnpm run dev'
const PLAN: RunPlan = { install: INSTALL, dev: DEV }
const DEV_ONLY: RunPlan = { install: null, dev: DEV }
const LOCAL_LINE = '  ➜  Local:   http://localhost:5173/\r\n'

function setup(options: HarnessOptions = {}): Harness {
  const spawned: Spawned[] = []
  const held: Array<() => void> = []
  let nextPid = 1000
  // SIGKILL always ends the process; SIGTERM only when it does not ignore it.
  const killTree = vi.fn((pid: number, signal: KillSignal) => {
    const child = spawned.find((s) => s.child.pid === pid)?.child
    if (signal === 'SIGKILL') child?.end(null, 9)
    else if (options.exitOnSigterm) child?.end(null, 15)
  })
  const probe = vi.fn(options.probe ?? (async () => true))
  const runner = createRunner({
    spawn(command) {
      if (options.spawnFails) return Promise.reject(new Error('posix_spawnp failed.'))
      // Like the terminal service: one command at a time per dev server terminal.
      if (spawned.some((s) => !s.child.exited)) {
        return Promise.reject(new Error('A command is already running in this terminal.'))
      }
      const child = new FakeProcess(nextPid++, (pid, signal) => killTree(pid, signal))
      spawned.push({ command, child })
      if (!options.holdSpawns) return Promise.resolve(child)
      return new Promise((resolve) => held.push(() => resolve(child)))
    },
    probe
  })
  const states: DevServerState[] = []
  runner.subscribe((state) => states.push(state))
  const tick = async (ms = 0): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms)
  }
  const begin = async (plan: RunPlan): Promise<void> => {
    runner.start(plan)
    await tick()
  }
  const release = (): void => {
    for (const resolve of held.splice(0)) resolve()
  }
  return { runner, spawned, killTree, probe, states, release, tick, begin }
}

const statuses = (states: DevServerState[]): string[] => states.map((s) => s.status)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('runner happy path', () => {
  it('goes installing -> starting -> running with the URL split across chunks', async () => {
    const h = setup()
    await h.begin(PLAN)
    expect(h.spawned.map((s) => s.command)).toEqual([INSTALL])

    h.spawned[0]!.child.end(0)
    await h.tick()
    expect(h.spawned.map((s) => s.command)).toEqual([INSTALL, DEV])

    h.spawned[1]!.child.out('VITE ready\r\n  ➜  Local:   http://loc')
    await h.tick()
    expect(h.runner.getState()).toEqual({ status: 'starting' })
    h.spawned[1]!.child.out('alhost:5173/\r\n')
    await h.tick()

    expect(statuses(h.states)).toEqual(['installing', 'starting', 'running'])
    expect(h.runner.getState()).toEqual({ status: 'running', url: 'http://localhost:5173/' })
    expect(h.probe).toHaveBeenCalledWith('http://localhost:5173/')
    expect(h.runner.isActive()).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('skips install when the plan has none', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    expect(h.spawned.map((s) => s.command)).toEqual([DEV])
    expect(statuses(h.states)).toEqual(['starting'])
  })

  it('uses the printed fallback port', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out('  ➜  Local:   http://localhost:5174/\r\n')
    await h.tick()
    expect(h.runner.getState()).toEqual({ status: 'running', url: 'http://localhost:5174/' })
  })

  it('reads the URL out of colored output', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(
      '  \u001b[32m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\r\n'
    )
    await h.tick()
    expect(h.runner.getState()).toEqual({ status: 'running', url: 'http://localhost:5173/' })
  })

  it('ignores a Local line printed by the install', async () => {
    const h = setup()
    await h.begin(PLAN)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    expect(h.probe).not.toHaveBeenCalled()
    expect(h.runner.getState()).toEqual({ status: 'installing' })
  })

  it('does not publish the URL until the probe succeeds', async () => {
    let resolveProbe: (ok: boolean) => void = () => {}
    const h = setup({ probe: () => new Promise((resolve) => (resolveProbe = resolve)) })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    expect(h.runner.getState()).toEqual({ status: 'starting' })
    resolveProbe(true)
    await h.tick()
    expect(h.runner.getState()).toEqual({ status: 'running', url: 'http://localhost:5173/' })
  })

  it('retries the probe every 250 ms until it succeeds', async () => {
    let calls = 0
    const h = setup({ probe: async () => ++calls >= 3 })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    expect(calls).toBe(1)
    await h.tick(250)
    expect(calls).toBe(2)
    await h.tick(250)
    expect(calls).toBe(3)
    expect(h.runner.getState()).toMatchObject({ status: 'running' })
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('runner failures', () => {
  it('fails with INSTALL_FAILED and never spawns dev', async () => {
    const h = setup()
    await h.begin(PLAN)
    h.spawned[0]!.child.end(2)
    await h.tick()
    expect(h.runner.getState()).toMatchObject({
      status: 'error',
      code: 'INSTALL_FAILED',
      exitCode: 2
    })
    expect(h.spawned).toHaveLength(1)
    expect(h.runner.isActive()).toBe(false)
  })

  it('fails with SPAWN_FAILED naming the command when the spawn rejects', async () => {
    const h = setup({ spawnFails: true })
    await h.begin(DEV_ONLY)
    const state = h.runner.getState()
    expect(state).toMatchObject({ status: 'error', code: 'SPAWN_FAILED', exitCode: null })
    expect(state.status === 'error' && state.message).toContain('pnpm run dev')
    expect(state.status === 'error' && state.message).toContain('posix_spawnp failed.')
  })

  it('rejects a non-loopback URL, kills the tree and never probes', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out('  ➜  Local:   http://192.168.1.5:5173/\r\n')
    await h.tick()
    expect(h.runner.getState()).toMatchObject({ status: 'error', code: 'URL_NOT_LOOPBACK' })
    expect(h.killTree).toHaveBeenCalledWith(1000, 'SIGTERM')
    expect(h.probe).not.toHaveBeenCalled()
  })

  it('times out after 60 s without a URL and kills the tree', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    await h.tick(59_999)
    expect(h.runner.getState()).toEqual({ status: 'starting' })
    await h.tick(1)
    expect(h.runner.getState()).toMatchObject({ status: 'error', code: 'URL_TIMEOUT' })
    expect(h.killTree).toHaveBeenCalledWith(1000, 'SIGTERM')
  })

  it('times out 15 s after the URL appears if the probe never succeeds', async () => {
    const h = setup({ probe: async () => false })
    await h.begin(DEV_ONLY)
    await h.tick(10_000)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick(14_999)
    expect(h.runner.getState()).toEqual({ status: 'starting' })
    await h.tick(1)
    expect(h.runner.getState()).toMatchObject({ status: 'error', code: 'PROBE_TIMEOUT' })
    expect(h.states.some((s) => s.status === 'running')).toBe(false)
    expect(h.killTree).toHaveBeenCalledWith(1000, 'SIGTERM')
  })

  it('reports DEV_EXITED with the exit code when dev exits before running', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.end(1)
    await h.tick()
    expect(h.runner.getState()).toMatchObject({ status: 'error', code: 'DEV_EXITED', exitCode: 1 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports an error when dev crashes after running', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    h.spawned[0]!.child.end(137)
    await h.tick()
    expect(h.runner.getState()).toMatchObject({
      status: 'error',
      code: 'DEV_EXITED',
      exitCode: 137
    })
    expect(h.runner.isActive()).toBe(false)
  })

  it('names the signal when dev is killed by one', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.end(0, 2)
    await h.tick()
    const state = h.runner.getState()
    expect(state).toMatchObject({ status: 'error', code: 'DEV_EXITED', exitCode: 0 })
    expect(state.status === 'error' && state.message).toBe('The dev server exited with signal 2.')
  })
})

describe('runner stop', () => {
  it('sends SIGTERM and resolves as stopped once the process exits', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    const stopped = h.runner.stop()
    await h.tick()
    await stopped
    expect(h.killTree.mock.calls).toEqual([[1000, 'SIGTERM']])
    expect(h.runner.getState()).toEqual({ status: 'stopped', exitCode: null })
    await h.tick(2_999)
    expect(h.killTree).toHaveBeenCalledTimes(1)
    await h.tick(1)
    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
    await h.tick(10_000)
    expect(h.killTree).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a late group kill from an old run never touches a new run', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.begin(DEV_ONLY)
    const stopped = h.runner.stop()
    await h.tick()
    await stopped
    await h.begin(DEV_ONLY)
    h.spawned[1]!.child.out(LOCAL_LINE)
    await h.tick(3_000)
    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
    expect(h.runner.getState()).toMatchObject({ status: 'running' })
  })

  it('escalates to SIGKILL after 3 s when the process ignores SIGTERM', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    const stopped = h.runner.stop()
    await h.tick(2_999)
    expect(h.killTree.mock.calls).toEqual([[1000, 'SIGTERM']])
    await h.tick(1)
    await stopped
    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
    expect(h.runner.getState()).toMatchObject({ status: 'stopped' })
  })

  it('is idempotent while a stop is in flight', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.begin(DEV_ONLY)
    const first = h.runner.stop()
    const second = h.runner.stop()
    await h.tick()
    await Promise.all([first, second])
    expect(h.killTree).toHaveBeenCalledTimes(1)
    expect(h.states.filter((s) => s.status === 'stopped')).toHaveLength(1)
  })

  it('is a no-op from idle and after stopped', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.runner.stop()
    expect(h.states).toEqual([])
    await h.begin(DEV_ONLY)
    const stopped = h.runner.stop()
    await h.tick()
    await stopped
    await h.runner.stop()
    expect(h.killTree).toHaveBeenCalledTimes(1)
  })

  it('stopping during install never starts dev', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.begin(PLAN)
    const stopped = h.runner.stop()
    await h.tick()
    await stopped
    expect(h.spawned).toHaveLength(1)
    expect(h.runner.getState()).toMatchObject({ status: 'stopped' })
  })

  it('stopping while the spawn is in flight kills the process once it starts', async () => {
    const h = setup({ holdSpawns: true, exitOnSigterm: true })
    h.runner.start(PLAN)
    await h.tick()
    expect(h.spawned).toHaveLength(1)
    const stopped = h.runner.stop()
    await h.tick()
    expect(h.runner.getState()).toEqual({ status: 'installing' })
    h.release()
    await h.tick()
    await stopped
    expect(h.killTree.mock.calls).toEqual([[1000, 'SIGTERM']])
    expect(h.spawned).toHaveLength(1)
    expect(h.runner.getState()).toEqual({ status: 'stopped', exitCode: null })
  })

  it('does not publish running if the probe resolves after stop', async () => {
    let resolveProbe: (ok: boolean) => void = () => {}
    const h = setup({
      exitOnSigterm: true,
      probe: () => new Promise((resolve) => (resolveProbe = resolve))
    })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    const stopped = h.runner.stop()
    await h.tick()
    await stopped
    resolveProbe(true)
    await h.tick()
    expect(h.runner.getState()).toMatchObject({ status: 'stopped' })
  })
})

describe('runner dispose', () => {
  it('sends the group SIGKILL as soon as the leader exited, before resolving', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()

    const disposed = h.runner.dispose()
    await h.tick()
    await disposed

    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
    expect(h.runner.getState()).toEqual({ status: 'stopped', exitCode: null })
    await h.tick(10_000)
    expect(h.killTree).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('escalates after the grace period when the leader ignores SIGTERM', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    let done = false
    const disposed = h.runner.dispose().then(() => (done = true))
    await h.tick(2_999)
    expect(done).toBe(false)
    await h.tick(1)
    await disposed

    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
  })

  it('also sweeps the group of a failed run still in its grace period', async () => {
    const h = setup({ exitOnSigterm: true })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out('  ➜  Local:   http://192.168.1.5:5173/\r\n')
    await h.tick()
    expect(h.runner.getState()).toMatchObject({ code: 'URL_NOT_LOOPBACK' })

    const disposed = h.runner.dispose()
    await h.tick()
    await disposed

    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
  })

  it('resolves at once for an idle runner', async () => {
    const h = setup()
    await h.runner.dispose()
    expect(h.killTree).not.toHaveBeenCalled()
  })
})

describe('runner lifecycle', () => {
  it('throws RunnerBusyError when started while active', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    expect(() => h.runner.start(DEV_ONLY)).toThrow(RunnerBusyError)
    expect(h.spawned).toHaveLength(1)
  })

  it('can restart after an error and ignores the stale exit of the previous run', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out('  ➜  Local:   http://192.168.1.5:5173/\r\n')
    await h.tick()
    expect(h.runner.getState()).toMatchObject({ code: 'URL_NOT_LOOPBACK' })

    await h.begin(DEV_ONLY)
    // The old process ignores SIGTERM: the restart waits for its SIGKILL and exit.
    await h.tick(3_000)
    expect(h.spawned).toHaveLength(2)
    expect(h.runner.getState()).toEqual({ status: 'starting' })
    expect(h.runner.isActive()).toBe(true)
  })

  it('waits for the previous dev process to end before restarting', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out('  ➜  Local:   http://192.168.1.5:5173/\r\n')
    await h.tick()

    await h.begin(DEV_ONLY)
    expect(h.spawned).toHaveLength(1)
    expect(h.runner.getState()).toEqual({ status: 'starting' })
    await h.tick(3_000)

    expect(h.killTree.mock.calls).toEqual([
      [1000, 'SIGTERM'],
      [1000, 'SIGKILL']
    ])
    expect(h.spawned).toHaveLength(2)
    expect(h.runner.getState()).toEqual({ status: 'starting' })
  })

  it('kills a dev process whose run failed while its spawn was in flight', async () => {
    const h = setup({ holdSpawns: true, exitOnSigterm: true })
    h.runner.start(DEV_ONLY)
    await h.tick(60_000)
    expect(h.runner.getState()).toMatchObject({ status: 'error', code: 'URL_TIMEOUT' })

    h.release()
    await h.tick()

    expect(h.killTree.mock.calls).toEqual([[1000, 'SIGTERM']])
    expect(h.spawned[0]!.child.exited).toBe(true)
  })

  it('does not spawn a restart that was stopped while it waited for the old process', async () => {
    const h = setup()
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out('  ➜  Local:   http://192.168.1.5:5173/\r\n')
    await h.tick()
    await h.begin(DEV_ONLY)

    const stopped = h.runner.stop()
    await h.tick(3_000)
    await stopped

    expect(h.spawned).toHaveLength(1)
    expect(h.runner.getState()).toEqual({ status: 'stopped', exitCode: null })
  })

  it('keeps a faulty subscriber from breaking the state machine', async () => {
    const h = setup()
    h.runner.subscribe(() => {
      throw new Error('boom')
    })
    await h.begin(DEV_ONLY)
    h.spawned[0]!.child.out(LOCAL_LINE)
    await h.tick()
    expect(h.runner.getState()).toMatchObject({ status: 'running' })
  })
})
