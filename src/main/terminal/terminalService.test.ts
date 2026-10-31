import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MAX_TERMINAL_DIMENSION, type TerminalEvent } from '@shared/contracts/terminal'
import type { PtyExit, PtyHandle, PtyHostSpawnOptions } from '../pty/ptyHostClient'
import { MAX_PTY_DIMENSION } from '../pty/ptyHostProtocol'
import { createTerminalService, type TerminalServiceOptions } from './terminalService'

const NOW = new Date('2026-10-19T12:00:00.000Z')
const ESC = '\u001b'

class FakePty implements PtyHandle {
  readonly writes: string[] = []
  readonly resizes: Array<[number, number]> = []
  readonly kills: Array<string | undefined> = []
  /** Signals the fake process ignores (it keeps running). */
  readonly ignoredSignals = new Set<string | undefined>()
  private dataListeners = new Set<(data: string) => void>()
  private exitListeners = new Set<(exit: PtyExit) => void>()
  private exit: PtyExit | null = null
  /** The pty's foreground process, as the host names it; `null` when it cannot tell. */
  foreground: string | null = 'bash'

  constructor(
    readonly id: string,
    readonly pid: number
  ) {}

  write(data: string): void {
    this.writes.push(data)
  }

  resize(cols: number, rows: number): void {
    this.resizes.push([cols, rows])
  }

  kill(signal?: string): void {
    this.kills.push(signal)
    if (!this.ignoredSignals.has(signal)) this.emitExit({ exitCode: 0, signal: 15 })
  }

  killGroup(signal: 'SIGTERM' | 'SIGKILL'): void {
    this.kill(signal)
  }

  async foregroundProcess(): Promise<string | null> {
    return this.exit ? null : this.foreground
  }

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  onExit(listener: (exit: PtyExit) => void): () => void {
    if (this.exit) {
      listener(this.exit)
      return () => {}
    }
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data)
  }

  emitExit(exit: PtyExit): void {
    if (this.exit) return
    this.exit = exit
    for (const listener of this.exitListeners) listener(exit)
  }
}

class FakePtyHost {
  readonly requests: PtyHostSpawnOptions[] = []
  readonly ptys: FakePty[] = []
  failNext: Error | null = null

  spawn = vi.fn(async (options: PtyHostSpawnOptions): Promise<PtyHandle> => {
    this.requests.push(options)
    if (this.failNext) {
      const error = this.failNext
      this.failNext = null
      throw error
    }
    const pty = new FakePty(`pty-${this.ptys.length + 1}`, 1000 + this.ptys.length)
    this.ptys.push(pty)
    return pty
  })
}

let host: FakePtyHost
let events: TerminalEvent[]
let nextId: number

function setup(
  overrides: Partial<TerminalServiceOptions> = {}
): ReturnType<typeof createTerminalService> {
  return createTerminalService({
    ptyHost: host,
    resolveProject: async (projectId) =>
      projectId === 'project-1'
        ? { workspaceRoot: '/repo/app' }
        : projectId === 'project-2'
          ? { workspaceRoot: '/repo/other' }
          : null,
    emit: (event) => events.push(event),
    ready: Promise.resolve(),
    baseEnv: () => ({ PATH: '/usr/bin', SHELL: '/bin/bash', VITE_PORT: '5173' }),
    platform: 'linux',
    fileExists: (path) => path === '/bin/bash',
    now: () => NOW,
    createId: () => `term-${nextId++}`,
    ...overrides
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  host = new FakePtyHost()
  events = []
  nextId = 1
})

afterEach(() => {
  vi.useRealTimers()
})

describe('terminal contract bounds', () => {
  it('accepts exactly the sizes the pty host accepts', () => {
    expect(MAX_TERMINAL_DIMENSION).toBe(MAX_PTY_DIMENSION)
  })
})

describe('createTerminalService', () => {
  describe('open', () => {
    it("spawns the shell in the project's folder with the terminal environment", async () => {
      const service = setup()

      const snapshot = await service.open({ projectId: 'project-1', cols: 120, rows: 30 })

      expect(host.requests).toEqual([
        {
          file: '/bin/bash',
          args: [],
          cwd: '/repo/app',
          env: {
            PATH: '/usr/bin',
            SHELL: '/bin/bash',
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
            BROWSER: 'none'
          },
          cols: 120,
          rows: 30
        }
      ])
      expect(snapshot).toEqual({
        terminalId: 'term-1',
        projectId: 'project-1',
        status: 'running',
        pid: 1000,
        shell: '/bin/bash',
        history: '',
        exitCode: null,
        signal: null,
        createdAt: NOW.toISOString()
      })
    })

    it('waits for the login-shell environment before every spawn', async () => {
      let resolveReady: () => void = () => {}
      const ready = new Promise<void>((resolve) => (resolveReady = resolve))
      const service = setup({ ready })

      const opening = service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await vi.advanceTimersByTimeAsync(0)
      expect(host.spawn).not.toHaveBeenCalled()

      resolveReady()
      await opening
      expect(host.spawn).toHaveBeenCalledTimes(1)
    })

    it("applies the project's extra environment last", async () => {
      const extraEnv = vi.fn(async () => ({ API_URL: 'http://localhost:4000', BROWSER: 'chrome' }))
      const service = setup({ extraEnv })

      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      expect(extraEnv).toHaveBeenCalledWith('project-1')
      expect(host.requests[0]?.env).toMatchObject({
        API_URL: 'http://localhost:4000',
        BROWSER: 'chrome'
      })
    })

    it("gives a project's shell dbrowser's agent variables, over the project's own", async () => {
      const agentEnv = vi.fn((projectId: string) => ({
        DBROWSER_MCP_URL: 'http://127.0.0.1:47123/mcp',
        DBROWSER_PROJECT_ID: projectId
      }))
      const service = setup({ extraEnv: () => ({ DBROWSER_MCP_URL: 'mine' }), agentEnv })

      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      expect(agentEnv).toHaveBeenCalledWith('project-1')
      expect(host.requests[0]?.env).toMatchObject({
        DBROWSER_MCP_URL: 'http://127.0.0.1:47123/mcp',
        DBROWSER_PROJECT_ID: 'project-1'
      })
    })

    it('rejects an unknown project without spawning', async () => {
      const service = setup()

      await expect(service.open({ projectId: 'missing', cols: 80, rows: 24 })).rejects.toThrow(
        'Project not found'
      )
      expect(host.spawn).not.toHaveBeenCalled()
    })

    it('rejects when the pty does not start, and lists nothing', async () => {
      const service = setup()
      host.failNext = new Error('posix_spawnp failed.')

      await expect(service.open({ projectId: 'project-1', cols: 80, rows: 24 })).rejects.toThrow(
        'posix_spawnp failed.'
      )
      expect(service.list({ projectId: 'project-1' })).toEqual([])
    })

    it('creates a session with the id the renderer chose', async () => {
      const service = setup()

      const snapshot = await service.open({
        projectId: 'project-1',
        terminalId: 'tab-a',
        cols: 80,
        rows: 24
      })

      expect(snapshot.terminalId).toBe('tab-a')
    })

    it('attaches to an existing session: no new pty, resized, with its history', async () => {
      const service = setup()
      const first = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]?.emitData(`$ ls${ESC}[6n\r\nREADME.md\r\n`)

      const attached = await service.open({
        projectId: 'project-1',
        terminalId: first.terminalId,
        cols: 100,
        rows: 40
      })

      expect(host.spawn).toHaveBeenCalledTimes(1)
      expect(host.ptys[0]?.resizes).toEqual([[100, 40]])
      expect(attached).toMatchObject({
        terminalId: first.terminalId,
        status: 'running',
        history: '$ ls\r\nREADME.md\r\n'
      })
    })

    it('emits pending output before answering an attach, so the snapshot covers it', async () => {
      const service = setup()
      const first = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]?.emitData('pending')

      const attached = await service.open({
        projectId: 'project-1',
        terminalId: first.terminalId,
        cols: 80,
        rows: 24
      })

      expect(events).toEqual([{ type: 'output', terminalId: first.terminalId, data: 'pending' }])
      expect(attached.history).toBe('pending')
      await vi.runAllTimersAsync()
      expect(events).toHaveLength(1)
    })

    it("refuses to attach to another project's terminal", async () => {
      const service = setup()
      const first = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      await expect(
        service.open({ projectId: 'project-2', terminalId: first.terminalId, cols: 80, rows: 24 })
      ).rejects.toThrow('The terminal belongs to another project.')
    })

    it('spawns once when the same new id is opened twice at the same time', async () => {
      const service = setup()

      const [a, b] = await Promise.all([
        service.open({ projectId: 'project-1', terminalId: 'tab-a', cols: 80, rows: 24 }),
        service.open({ projectId: 'project-1', terminalId: 'tab-a', cols: 80, rows: 24 })
      ])

      expect(host.spawn).toHaveBeenCalledTimes(1)
      expect(a.terminalId).toBe('tab-a')
      expect(b.terminalId).toBe('tab-a')
    })
  })

  describe('output', () => {
    it('coalesces output and emits it after the flush interval', async () => {
      const service = setup({ outputFlushMs: 16 })
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      host.ptys[0]?.emitData('one ')
      host.ptys[0]?.emitData('two')
      await vi.advanceTimersByTimeAsync(15)
      expect(events).toEqual([])
      await vi.advanceTimersByTimeAsync(1)

      expect(events).toEqual([{ type: 'output', terminalId, data: 'one two' }])
    })

    it('emits at once when the pending output reaches the size threshold', async () => {
      const service = setup({ outputFlushChars: 6 })
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      host.ptys[0]?.emitData('abc')
      host.ptys[0]?.emitData('def')

      expect(events).toEqual([{ type: 'output', terminalId, data: 'abcdef' }])
    })

    it('emits the last output before the exit', async () => {
      const service = setup()
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      host.ptys[0]?.emitData('bye\r\n')
      host.ptys[0]?.emitExit({ exitCode: 3, signal: null })

      expect(events).toEqual([
        { type: 'output', terminalId, data: 'bye\r\n' },
        { type: 'exited', terminalId, exitCode: 3, signal: null }
      ])
    })

    it('keeps live output unfiltered while the stored history drops queries', async () => {
      const service = setup()
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      host.ptys[0]?.emitData(`${ESC}[c`)
      await vi.runAllTimersAsync()

      expect(events).toEqual([{ type: 'output', terminalId, data: `${ESC}[c` }])
      const attached = await service.open({
        projectId: 'project-1',
        terminalId,
        cols: 80,
        rows: 24
      })
      expect(attached.history).toBe('')
    })

    it('caps the stored history', async () => {
      const service = setup({ historyLimits: { maxLines: 2, maxBytes: 1_000 } })
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      host.ptys[0]?.emitData('1\n2\n3\n4\n')
      const attached = await service.open({
        projectId: 'project-1',
        terminalId,
        cols: 80,
        rows: 24
      })

      expect(attached.history).toBe('3\n4\n')
    })
  })

  describe('write and resize', () => {
    it('forwards to a running session and reports unknown or exited ones', async () => {
      const service = setup()
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      expect(service.write({ terminalId, data: 'ls\r' })).toBe(true)
      expect(service.resize({ terminalId, cols: 90, rows: 30 })).toBe(true)
      expect(service.write({ terminalId: 'missing', data: 'x' })).toBe(false)
      host.ptys[0]?.emitExit({ exitCode: 0, signal: null })
      expect(service.write({ terminalId, data: 'late' })).toBe(false)
      expect(service.resize({ terminalId, cols: 10, rows: 10 })).toBe(false)

      expect(host.ptys[0]?.writes).toEqual(['ls\r'])
      expect(host.ptys[0]?.resizes).toEqual([[90, 30]])
    })
  })

  describe('exit and close', () => {
    it('keeps an exited session listed, with its history, until it is closed', async () => {
      const service = setup()
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]?.emitData('done\r\n')
      host.ptys[0]?.emitExit({ exitCode: 1, signal: null })

      expect(service.list({ projectId: 'project-1' })).toEqual([
        {
          terminalId,
          projectId: 'project-1',
          status: 'exited',
          pid: null,
          shell: '/bin/bash',
          exitCode: 1,
          signal: null,
          createdAt: NOW.toISOString()
        }
      ])
      const attached = await service.open({
        projectId: 'project-1',
        terminalId,
        cols: 80,
        rows: 24
      })
      expect(attached).toMatchObject({ status: 'exited', history: 'done\r\n' })
      expect(host.spawn).toHaveBeenCalledTimes(1)

      await expect(service.close({ terminalId })).resolves.toBe(true)
      expect(service.list({ projectId: 'project-1' })).toEqual([])
      expect(host.ptys[0]?.kills).toEqual([])
    })

    it('answers false when closing an unknown terminal', async () => {
      const service = setup()

      await expect(service.close({ terminalId: 'missing' })).resolves.toBe(false)
    })

    it('ends a running session with SIGHUP and removes it', async () => {
      const service = setup()
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      await expect(service.close({ terminalId })).resolves.toBe(true)

      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(events.at(-1)).toEqual({ type: 'exited', terminalId, exitCode: 0, signal: 15 })
      expect(service.list({ projectId: 'project-1' })).toEqual([])
    })

    it('escalates to SIGKILL when the process outlives the grace period', async () => {
      const service = setup({ killGraceMs: 1_000 })
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]?.ignoredSignals.add('SIGHUP')

      let closed = false
      const closing = service.close({ terminalId }).then(() => (closed = true))
      await vi.advanceTimersByTimeAsync(999)
      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(closed).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await closing

      expect(host.ptys[0]?.kills).toEqual(['SIGHUP', 'SIGKILL'])
      expect(service.list({ projectId: 'project-1' })).toEqual([])
    })

    it('gives up on a process that survives SIGKILL after another grace period', async () => {
      const service = setup({ killGraceMs: 1_000 })
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]?.ignoredSignals.add('SIGHUP').add('SIGKILL')

      const closing = service.close({ terminalId })
      await vi.advanceTimersByTimeAsync(2_000)

      await expect(closing).resolves.toBe(true)
      expect(service.list({ projectId: 'project-1' })).toEqual([])
    })

    it('ignores later output and exit of a session it gave up on', async () => {
      const service = setup({ killGraceMs: 1_000 })
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      const pty = host.ptys[0]
      pty?.ignoredSignals.add('SIGHUP').add('SIGKILL')
      pty?.emitData('before')

      const closing = service.close({ terminalId })
      await vi.advanceTimersByTimeAsync(2_000)
      await closing
      pty?.emitData('late')
      pty?.emitExit({ exitCode: 0, signal: 9 })
      await vi.runAllTimersAsync()

      expect(events).toEqual([{ type: 'output', terminalId, data: 'before' }])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('waits for a session still being created, then ends and removes it', async () => {
      let resolveReady: () => void = () => {}
      const ready = new Promise<void>((resolve) => (resolveReady = resolve))
      const service = setup({ ready })

      const opening = service.open({
        projectId: 'project-1',
        terminalId: 'tab-a',
        cols: 80,
        rows: 24
      })
      await vi.advanceTimersByTimeAsync(0)
      const closing = service.close({ terminalId: 'tab-a' })
      resolveReady()
      await opening

      await expect(closing).resolves.toBe(true)
      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(service.list({ projectId: 'project-1' })).toEqual([])
    })

    it('answers false when the session being created fails to start', async () => {
      let resolveReady: () => void = () => {}
      const ready = new Promise<void>((resolve) => (resolveReady = resolve))
      const service = setup({ ready })
      host.failNext = new Error('posix_spawnp failed.')

      const opening = service.open({
        projectId: 'project-1',
        terminalId: 'tab-a',
        cols: 80,
        rows: 24
      })
      const rejection = expect(opening).rejects.toThrow('posix_spawnp failed.')
      await vi.advanceTimersByTimeAsync(0)
      const closing = service.close({ terminalId: 'tab-a' })
      resolveReady()
      await rejection

      await expect(closing).resolves.toBe(false)
    })

    it('marks every session exited with an error when the pty host crashes', async () => {
      const service = setup()
      const { terminalId } = await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      host.ptys[0]?.emitExit({
        exitCode: null,
        signal: null,
        error: 'The pty host exited unexpectedly (code 9).'
      })

      expect(events).toEqual([
        { type: 'error', terminalId, message: 'The pty host exited unexpectedly (code 9).' },
        { type: 'exited', terminalId, exitCode: null, signal: null }
      ])
      expect(service.list({ projectId: 'project-1' })[0]).toMatchObject({
        status: 'exited',
        exitCode: null
      })
    })
  })

  describe('list', () => {
    it("lists one project's sessions in creation order, without history", async () => {
      const service = setup()
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-2', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })

      const listed = service.list({ projectId: 'project-1' })

      expect(listed.map((terminal) => terminal.terminalId)).toEqual(['term-1', 'term-3'])
      expect(listed[0]).not.toHaveProperty('history')
    })
  })

  describe('activity', () => {
    it('counts a shell at its prompt as idle and one running a command as busy', async () => {
      const service = setup()
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-2', cols: 80, rows: 24 })
      host.ptys[1]!.foreground = 'vim'
      // Linux names the process by its argv[0]: a login shell or a full path.
      host.ptys[2]!.foreground = '-bash'
      host.ptys[3]!.foreground = 'node'

      await expect(service.activity('project-1')).resolves.toEqual({ busy: 1, idle: 2 })
      await expect(service.activity('project-2')).resolves.toEqual({ busy: 1, idle: 0 })
    })

    it('counts a shell whose foreground process is unknown as busy, so a switch asks first', async () => {
      const service = setup()
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]!.foreground = null

      await expect(service.activity('project-1')).resolves.toEqual({ busy: 1, idle: 0 })
    })

    it('counts an exited shell as idle and leaves out command sessions', async () => {
      const service = setup()
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      host.ptys[0]!.emitExit({ exitCode: 0, signal: null })
      service.prepareCommandSession({ projectId: 'project-1', terminalId: 'dev-project-1' })
      await service.runCommand({ terminalId: 'dev-project-1', command: 'pnpm dev' })
      host.ptys[1]!.foreground = 'node'

      await expect(service.activity('project-1')).resolves.toEqual({ busy: 0, idle: 1 })
      await expect(service.activity('project-3')).resolves.toEqual({ busy: 0, idle: 0 })
    })
  })

  describe('command sessions', () => {
    const DEV = 'dev-0123456789abcdef'

    it('refuses to start a shell under a reserved id', async () => {
      const service = setup()

      await expect(
        service.open({ projectId: 'project-1', terminalId: DEV, cols: 80, rows: 24 })
      ).rejects.toThrow('This terminal is not available.')
      expect(host.requests).toHaveLength(0)
    })

    it('prepares an empty session a renderer can attach to before anything runs', async () => {
      const service = setup()

      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })
      const snapshot = await service.open({
        projectId: 'project-1',
        terminalId: DEV,
        cols: 80,
        rows: 24
      })

      expect(snapshot).toMatchObject({ terminalId: DEV, status: 'exited', pid: null, history: '' })
      expect(host.requests).toHaveLength(0)
    })

    it('rejects preparing a non-reserved id', () => {
      const service = setup()

      expect(() =>
        service.prepareCommandSession({ projectId: 'project-1', terminalId: 'term-1' })
      ).toThrow('Command sessions need a reserved id.')
    })

    it("keeps dbrowser's agent variables out of command sessions", async () => {
      const service = setup({ agentEnv: () => ({ DBROWSER_MCP_URL: 'http://127.0.0.1:1/mcp' }) })
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })

      await service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })

      expect(host.requests[0]?.env).not.toHaveProperty('DBROWSER_MCP_URL')
    })

    it('runs a command through a login shell in the project folder, after an announcement', async () => {
      const service = setup({ extraEnv: () => ({ API_URL: 'http://localhost:3000' }) })
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })

      const handle = await service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })
      host.ptys[0]?.emitData('VITE ready')
      await vi.advanceTimersByTimeAsync(16)

      expect(handle).toBe(host.ptys[0])
      expect(host.requests[0]).toMatchObject({
        file: '/bin/bash',
        args: ['-lc', 'pnpm run dev'],
        cwd: '/repo/app',
        cols: 120,
        rows: 30
      })
      expect(host.requests[0]?.env).toMatchObject({
        TERM: 'xterm-256color',
        API_URL: 'http://localhost:3000'
      })
      expect(host.requests[0]?.env).not.toHaveProperty('VITE_PORT')
      expect(events).toEqual([
        { type: 'output', terminalId: DEV, data: `${ESC}[2m$ pnpm run dev${ESC}[22m\r\n` },
        { type: 'output', terminalId: DEV, data: 'VITE ready' }
      ])
    })

    it('keeps the history across runs and uses the last attached size', async () => {
      const service = setup()
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })
      await service.open({ projectId: 'project-1', terminalId: DEV, cols: 90, rows: 20 })
      await service.runCommand({ terminalId: DEV, command: 'pnpm install' })
      host.ptys[0]?.emitData('done\r\n')
      host.ptys[0]?.emitExit({ exitCode: 0, signal: null })

      await service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })
      const snapshot = await service.open({
        projectId: 'project-1',
        terminalId: DEV,
        cols: 90,
        rows: 20
      })

      expect(host.requests[1]).toMatchObject({ cols: 90, rows: 20 })
      expect(snapshot.status).toBe('running')
      expect(snapshot.history).toBe(
        `${ESC}[2m$ pnpm install${ESC}[22m\r\ndone\r\n\r\n${ESC}[2m$ pnpm run dev${ESC}[22m\r\n`
      )
    })

    it('refuses a second command while one runs, and unknown sessions', async () => {
      const service = setup()
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })
      await service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })

      await expect(
        service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })
      ).rejects.toThrow('A command is already running in this terminal.')
      await expect(
        service.runCommand({ terminalId: 'dev-unknown', command: 'pnpm run dev' })
      ).rejects.toThrow('This terminal is not available.')
    })

    it('is neither listed nor closable by a renderer, but takes keystrokes', async () => {
      const service = setup()
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })
      await service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })

      expect(service.list({ projectId: 'project-1' })).toEqual([])
      await expect(service.close({ terminalId: DEV })).resolves.toBe(false)
      expect(service.write({ terminalId: DEV, data: '\u0003' })).toBe(true)
      expect(host.ptys[0]?.writes).toEqual(['\u0003'])
      expect(host.ptys[0]?.kills).toEqual([])
    })
  })

  describe('setup sessions', () => {
    const SETUP = 'setup-codex'
    const SETTLE_MS = 250
    const MAX_WAIT_MS = 1_000
    const CODEX_LOGIN = { terminalId: SETUP, command: 'codex login', cols: 80, rows: 12 }

    function setupWithHome(
      overrides: Partial<TerminalServiceOptions> = {}
    ): ReturnType<typeof createTerminalService> {
      return setup({
        homeDir: () => '/home/me',
        setupReadySettleMs: SETTLE_MS,
        setupReadyMaxWaitMs: MAX_WAIT_MS,
        ...overrides
      })
    }

    it("starts the user's shell in the home folder without any project variables", async () => {
      const extraEnv = vi.fn(() => ({ API_URL: 'http://localhost:3000' }))
      const service = setupWithHome({ extraEnv })

      const snapshot = await service.openSetupSession(CODEX_LOGIN)

      expect(host.requests).toEqual([
        {
          file: '/bin/bash',
          args: [],
          cwd: '/home/me',
          env: {
            PATH: '/usr/bin',
            SHELL: '/bin/bash',
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
            BROWSER: 'none'
          },
          cols: 80,
          rows: 12
        }
      ])
      expect(extraEnv).not.toHaveBeenCalled()
      expect(snapshot).toEqual({
        terminalId: SETUP,
        projectId: '',
        status: 'running',
        pid: 1000,
        shell: '/bin/bash',
        history: '',
        exitCode: null,
        signal: null,
        createdAt: NOW.toISOString()
      })
    })

    it('uses PowerShell on Windows, where the install commands are PowerShell', async () => {
      const service = setupWithHome({
        platform: 'win32',
        baseEnv: () => ({ PATH: 'C:\\Windows', COMSPEC: 'C:\\Windows\\system32\\cmd.exe' })
      })

      await service.openSetupSession(CODEX_LOGIN)

      expect(host.requests[0]).toMatchObject({ file: 'powershell.exe', args: ['-NoLogo'] })
    })

    it('refuses ids that are not setup ids', async () => {
      const service = setupWithHome()

      for (const terminalId of ['term-1', 'dev-0123456789abcdef']) {
        await expect(
          service.openSetupSession({ terminalId, command: 'codex login', cols: 80, rows: 12 })
        ).rejects.toThrow('Setup sessions need a setup id.')
      }
      expect(host.requests).toHaveLength(0)
    })

    it('types the command without Enter once the shell printed and went quiet', async () => {
      const service = setupWithHome()
      await service.openSetupSession(CODEX_LOGIN)
      const pty = host.ptys[0]

      // Nothing is typed into a shell that has not printed its prompt yet.
      await vi.advanceTimersByTimeAsync(10_000)
      expect(pty?.writes).toEqual([])

      pty?.emitData('~ % ')
      await vi.advanceTimersByTimeAsync(SETTLE_MS - 1)
      expect(pty?.writes).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(pty?.writes).toEqual(['codex login'])

      // Later output (the shell echoing it) types nothing more.
      pty?.emitData('codex login')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(pty?.writes).toEqual(['codex login'])
    })

    it('waits while startup output keeps coming, up to the maximum wait', async () => {
      const service = setupWithHome()
      await service.openSetupSession(CODEX_LOGIN)
      const pty = host.ptys[0]

      // A busy rc file prints every 200 ms, never leaving the settle delay.
      pty?.emitData('loading nvm\r\n')
      for (let elapsed = 200; elapsed < MAX_WAIT_MS; elapsed += 200) {
        await vi.advanceTimersByTimeAsync(200)
        pty?.emitData('.')
      }
      await vi.advanceTimersByTimeAsync(199)
      expect(pty?.writes).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(pty?.writes).toEqual(['codex login'])
    })

    it('never types into a shell that exited or was closed before it was ready', async () => {
      const service = setupWithHome()
      await service.openSetupSession(CODEX_LOGIN)
      host.ptys[0]?.emitData('~ % ')
      host.ptys[0]?.emitExit({ exitCode: 1, signal: null })
      await vi.advanceTimersByTimeAsync(MAX_WAIT_MS)
      expect(host.ptys[0]?.writes).toEqual([])

      await service.openSetupSession({
        terminalId: 'setup-claudeAgent',
        command: 'claude auth login',
        cols: 80,
        rows: 12
      })
      host.ptys[1]?.emitData('~ % ')
      await service.close({ terminalId: 'setup-claudeAgent' })
      await vi.advanceTimersByTimeAsync(MAX_WAIT_MS)
      expect(host.ptys[1]?.writes).toEqual([])
    })

    it('re-attaches to the running session of the provider instead of starting another', async () => {
      const service = setupWithHome()

      const [first, second] = await Promise.all([
        service.openSetupSession(CODEX_LOGIN),
        service.openSetupSession(CODEX_LOGIN)
      ])
      host.ptys[0]?.emitData('~ % ')
      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      const third = await service.openSetupSession({
        terminalId: SETUP,
        command: 'codex login',
        cols: 100,
        rows: 20
      })

      expect(host.requests).toHaveLength(1)
      expect(first.pid).toBe(1000)
      expect(second.pid).toBe(1000)
      expect(third).toMatchObject({ pid: 1000, status: 'running', history: '~ % ' })
      expect(host.ptys[0]?.resizes).toEqual([
        [80, 12],
        [100, 20]
      ])
      expect(host.ptys[0]?.writes).toEqual(['codex login'])
    })

    it('starts a fresh shell when the previous one exited', async () => {
      const service = setupWithHome()
      await service.openSetupSession(CODEX_LOGIN)
      host.ptys[0]?.emitData('old output')
      host.ptys[0]?.emitExit({ exitCode: 0, signal: null })

      const snapshot = await service.openSetupSession(CODEX_LOGIN)

      expect(host.requests).toHaveLength(2)
      expect(snapshot).toMatchObject({ pid: 1001, status: 'running', history: '' })
    })

    it('is closable by a renderer, unlisted, and not reachable through open', async () => {
      const service = setupWithHome()
      await service.openSetupSession(CODEX_LOGIN)

      await expect(
        service.open({ projectId: 'project-1', terminalId: SETUP, cols: 80, rows: 24 })
      ).rejects.toThrow('This terminal is not available.')
      expect(service.list({ projectId: 'project-1' })).toEqual([])
      expect(service.write({ terminalId: SETUP, data: '\r' })).toBe(true)
      await expect(service.close({ terminalId: SETUP })).resolves.toBe(true)
      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(service.write({ terminalId: SETUP, data: '\r' })).toBe(false)
    })

    it('cannot be prepared as a command session', () => {
      const service = setupWithHome()

      expect(() =>
        service.prepareCommandSession({ projectId: 'project-1', terminalId: SETUP })
      ).toThrow('Command sessions need a reserved id.')
    })

    it('ends with the other sessions when the app quits, and refuses new ones', async () => {
      const service = setupWithHome()
      await service.openSetupSession(CODEX_LOGIN)

      await service.disposeAll()

      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      await expect(service.openSetupSession(CODEX_LOGIN)).rejects.toThrow(
        'Terminals are shutting down.'
      )
    })
  })

  describe('agent sessions', () => {
    const AGENT = 'agent-claude'
    const SETTLE_MS = 250
    const CLAUDE = {
      projectId: 'project-1',
      terminalId: AGENT,
      command: 'claude\r',
      cols: 80,
      rows: 24
    }

    function setupAgent(
      overrides: Partial<TerminalServiceOptions> = {}
    ): ReturnType<typeof createTerminalService> {
      return setup({ setupReadySettleMs: SETTLE_MS, setupReadyMaxWaitMs: 1_000, ...overrides })
    }

    it("starts a shell in the project's folder with its environment and types the agent once ready", async () => {
      const service = setupAgent({
        extraEnv: () => ({ API_URL: 'http://localhost:3000' }),
        agentEnv: () => ({ DBROWSER_MCP_URL: 'http://127.0.0.1:1/mcp' })
      })

      const snapshot = await service.openAgentSession(CLAUDE)
      const pty = host.ptys[0]
      pty?.emitData('~/repo/app % ')
      await vi.advanceTimersByTimeAsync(SETTLE_MS)

      expect(host.requests[0]).toMatchObject({
        file: '/bin/bash',
        cwd: '/repo/app',
        env: { API_URL: 'http://localhost:3000', DBROWSER_MCP_URL: 'http://127.0.0.1:1/mcp' },
        cols: 80,
        rows: 24
      })
      expect(snapshot).toMatchObject({ terminalId: AGENT, projectId: 'project-1', pid: 1000 })
      expect(pty?.writes).toEqual(['claude\r'])
    })

    it('refuses ids that are not agent ids', async () => {
      const service = setupAgent()

      for (const terminalId of ['term-1', 'setup-codex', 'dev-0123456789abcdef']) {
        await expect(service.openAgentSession({ ...CLAUDE, terminalId })).rejects.toThrow(
          'Agent sessions need an agent id.'
        )
      }
      expect(host.requests).toHaveLength(0)
    })

    it('re-attaches to the running session of the project instead of starting another', async () => {
      const service = setupAgent()

      await Promise.all([service.openAgentSession(CLAUDE), service.openAgentSession(CLAUDE)])
      host.ptys[0]?.emitData('% ')
      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      const again = await service.openAgentSession({ ...CLAUDE, cols: 100, rows: 30 })

      expect(host.requests).toHaveLength(1)
      expect(again).toMatchObject({ pid: 1000, history: '% ' })
      expect(host.ptys[0]?.resizes.at(-1)).toEqual([100, 30])
      expect(host.ptys[0]?.writes).toEqual(['claude\r'])
    })

    it('replaces a session that exited or that belongs to another project', async () => {
      const service = setupAgent()
      await service.openAgentSession(CLAUDE)
      host.ptys[0]?.emitExit({ exitCode: 0, signal: null })

      const fresh = await service.openAgentSession(CLAUDE)
      const other = await service.openAgentSession({ ...CLAUDE, projectId: 'project-2' })

      expect(fresh).toMatchObject({ pid: 1001, projectId: 'project-1', history: '' })
      expect(host.ptys[1]?.kills).toEqual(['SIGHUP'])
      expect(other).toMatchObject({ pid: 1002, projectId: 'project-2' })
      expect(host.requests[2]?.cwd).toBe('/repo/other')
    })

    it('is hidden from the project list, but counted in its activity and ended with it', async () => {
      const service = setupAgent()
      await service.openAgentSession(CLAUDE)
      host.ptys[0]!.foreground = 'claude'

      expect(service.list({ projectId: 'project-1' })).toEqual([])
      await expect(service.activity('project-1')).resolves.toEqual({ busy: 1, idle: 0 })
      await expect(
        service.open({ projectId: 'project-1', terminalId: AGENT, cols: 80, rows: 24 })
      ).rejects.toThrow('This terminal is not available.')

      await service.closeProject('project-1')
      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(service.write({ terminalId: AGENT, data: '\r' })).toBe(false)
    })

    it('is closable by a renderer', async () => {
      const service = setupAgent()
      await service.openAgentSession(CLAUDE)

      await expect(service.close({ terminalId: AGENT })).resolves.toBe(true)
      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
    })

    it('fails for an unknown project without starting anything', async () => {
      const service = setupAgent()

      await expect(service.openAgentSession({ ...CLAUDE, projectId: 'missing' })).rejects.toThrow(
        'Project not found'
      )
      expect(host.requests).toHaveLength(0)
    })
  })

  describe('closeProject', () => {
    const DEV = 'dev-0123456789abcdef'

    it('ends and forgets every session of a removed project, its command session included', async () => {
      const service = setup({ killGraceMs: 1_000 })
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-2', cols: 80, rows: 24 })
      service.prepareCommandSession({ projectId: 'project-1', terminalId: DEV })
      await service.runCommand({ terminalId: DEV, command: 'pnpm run dev' })
      host.ptys[0]?.ignoredSignals.add('SIGHUP')

      const closing = service.closeProject('project-1')
      await vi.advanceTimersByTimeAsync(1_000)
      await closing

      expect(host.ptys[0]?.kills).toEqual(['SIGHUP', 'SIGKILL'])
      expect(host.ptys[2]?.kills).toEqual(['SIGHUP'])
      expect(host.ptys[1]?.kills).toEqual([])
      expect(service.list({ projectId: 'project-1' })).toEqual([])
      expect(service.list({ projectId: 'project-2' })).toHaveLength(1)
      await expect(
        service.open({ projectId: 'project-1', terminalId: DEV, cols: 80, rows: 24 })
      ).rejects.toThrow('This terminal is not available.')
    })

    it('waits for a session of the project still being created', async () => {
      let resolveReady: () => void = () => {}
      const ready = new Promise<void>((resolve) => (resolveReady = resolve))
      const service = setup({ ready })

      const opening = service.open({
        projectId: 'project-1',
        terminalId: 'term-a',
        cols: 80,
        rows: 24
      })
      await vi.advanceTimersByTimeAsync(0)
      const closing = service.closeProject('project-1')
      resolveReady()
      await opening
      await closing

      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(service.list({ projectId: 'project-1' })).toEqual([])
    })
  })

  describe('disposeAll', () => {
    it('ends every running session, escalating as needed, and refuses new ones', async () => {
      const service = setup({ killGraceMs: 1_000 })
      await service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      await service.open({ projectId: 'project-2', cols: 80, rows: 24 })
      host.ptys[1]?.ignoredSignals.add('SIGHUP')

      const disposing = service.disposeAll()
      await vi.advanceTimersByTimeAsync(1_000)
      await disposing

      expect(host.ptys[0]?.kills).toEqual(['SIGHUP'])
      expect(host.ptys[1]?.kills).toEqual(['SIGHUP', 'SIGKILL'])
      await expect(service.open({ projectId: 'project-1', cols: 80, rows: 24 })).rejects.toThrow(
        'Terminals are shutting down.'
      )
    })

    it('kills a pty that finishes spawning after dispose started', async () => {
      let resolveReady: () => void = () => {}
      const ready = new Promise<void>((resolve) => (resolveReady = resolve))
      const service = setup({ ready })

      const opening = service.open({ projectId: 'project-1', cols: 80, rows: 24 })
      const rejection = expect(opening).rejects.toThrow('Terminals are shutting down.')
      await vi.advanceTimersByTimeAsync(0)
      const disposing = service.disposeAll()
      resolveReady()
      await rejection
      await disposing

      expect(host.ptys).toHaveLength(0)
    })
  })
})
