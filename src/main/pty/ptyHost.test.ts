import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  createPtyHost,
  type PtyHost,
  type PtyModule,
  type PtyProcess,
  type PtySpawnOptions
} from './ptyHost'
import type { PtyHostEvent } from './ptyHostProtocol'

class FakePty implements PtyProcess {
  readonly writes: string[] = []
  readonly resizes: Array<[number, number]> = []
  readonly kills: Array<string | undefined> = []
  private dataListeners: Array<(data: string) => void> = []
  private exitListeners: Array<(event: { exitCode: number; signal?: number }) => void> = []

  /** node-pty's `IPty.process`: the foreground process's name. */
  process = 'sh'

  constructor(readonly pid: number) {}

  onData(listener: (data: string) => void): { dispose(): void } {
    this.dataListeners.push(listener)
    return {
      dispose: () => (this.dataListeners = this.dataListeners.filter((l) => l !== listener))
    }
  }

  onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void } {
    this.exitListeners.push(listener)
    return {
      dispose: () => (this.exitListeners = this.exitListeners.filter((l) => l !== listener))
    }
  }

  write(data: string): void {
    this.writes.push(data)
  }

  resize(cols: number, rows: number): void {
    this.resizes.push([cols, rows])
  }

  kill(signal?: string): void {
    this.kills.push(signal)
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data)
  }

  emitExit(exitCode: number, signal?: number): void {
    for (const listener of this.exitListeners) listener({ exitCode, signal })
  }
}

interface HostSetup {
  readonly host: PtyHost
  readonly ptys: FakePty[]
  readonly spawnCalls: Array<{ file: string; args: string[]; options: PtySpawnOptions }>
  readonly loadPty: Mock<() => PtyModule>
  readonly events: PtyHostEvent[]
}

interface SetupOptions {
  platform?: NodeJS.Platform
  outputFlushMs?: number
  outputFlushChars?: number
  signalProcess?: (pid: number, signal: string) => void
  now?: () => number
}

function setup(options: SetupOptions = {}): HostSetup {
  const ptys: FakePty[] = []
  const spawnCalls: Array<{ file: string; args: string[]; options: PtySpawnOptions }> = []
  let nextPid = 100
  const ptyModule: PtyModule = {
    spawn: (file, args, spawnOptions) => {
      spawnCalls.push({ file, args, options: spawnOptions })
      if (file === '/missing') throw new Error('posix_spawnp failed.')
      const pty = new FakePty(nextPid++)
      ptys.push(pty)
      return pty
    }
  }
  const loadPty = vi.fn(() => ptyModule)
  const events: PtyHostEvent[] = []
  const host = createPtyHost({
    loadPty,
    post: (event) => events.push(event),
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.outputFlushMs === undefined ? {} : { outputFlushMs: options.outputFlushMs }),
    ...(options.outputFlushChars === undefined
      ? {}
      : { outputFlushChars: options.outputFlushChars }),
    ...(options.signalProcess ? { signalProcess: options.signalProcess } : {}),
    ...(options.now ? { now: options.now } : {})
  })
  return { host, ptys, spawnCalls, loadPty, events }
}

function spawnRequest(
  id: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    type: 'spawn',
    id,
    file: '/bin/sh',
    args: ['-l'],
    cwd: '/tmp/project',
    env: { PATH: '/usr/bin' },
    cols: 120,
    rows: 30,
    ...overrides
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('createPtyHost', () => {
  it("answers a foreground query with the pty's foreground process", () => {
    const { host, ptys, events } = setup({ platform: 'darwin' })
    host.handleMessage(spawnRequest('a'))
    ptys[0]!.process = 'vim'

    host.handleMessage({ type: 'foreground', id: 'a' })

    expect(events.at(-1)).toEqual({ type: 'foreground', id: 'a', process: 'vim' })
  })

  it('answers a foreground query it cannot tell with null', () => {
    const windows = setup({ platform: 'win32' })
    windows.host.handleMessage(spawnRequest('a'))
    windows.ptys[0]!.process = 'powershell.exe'
    // node-pty on Windows always names the shell.
    windows.host.handleMessage({ type: 'foreground', id: 'a' })
    // An ended or unknown session.
    windows.host.handleMessage({ type: 'foreground', id: 'gone' })

    expect(windows.events.slice(-2)).toEqual([
      { type: 'foreground', id: 'a', process: null },
      { type: 'foreground', id: 'gone', process: null }
    ])
  })

  it('loads the pty module lazily, on the first spawn only', () => {
    const { host, loadPty } = setup()
    expect(loadPty).not.toHaveBeenCalled()

    host.handleMessage(spawnRequest('a'))
    host.handleMessage(spawnRequest('b'))

    expect(loadPty).toHaveBeenCalledTimes(1)
  })

  it('spawns with the requested shape and an xterm-256color terminal, then reports the pid', () => {
    const { host, spawnCalls, events } = setup({ platform: 'darwin' })

    host.handleMessage(spawnRequest('a'))

    expect(spawnCalls).toEqual([
      {
        file: '/bin/sh',
        args: ['-l'],
        options: {
          name: 'xterm-256color',
          cwd: '/tmp/project',
          env: { PATH: '/usr/bin' },
          cols: 120,
          rows: 30
        }
      }
    ])
    expect(events).toEqual([{ type: 'spawned', id: 'a', pid: 100 }])
  })

  it('sets TERM on Windows, where node-pty does not apply the terminal name', () => {
    const { host, spawnCalls } = setup({ platform: 'win32' })

    host.handleMessage(spawnRequest('a'))

    expect(spawnCalls[0]?.options.env).toEqual({ PATH: '/usr/bin', TERM: 'xterm-256color' })
  })

  it('forwards data and exit events tagged with the session id', () => {
    const { host, ptys, events } = setup()
    host.handleMessage(spawnRequest('a'))
    host.handleMessage(spawnRequest('b'))

    ptys[1]?.emitData('from b')
    ptys[0]?.emitData('from a')
    ptys[0]?.emitExit(0, 0)
    ptys[1]?.emitExit(1, 15)

    expect(events.slice(2)).toEqual([
      { type: 'data', id: 'a', data: 'from a' },
      { type: 'exit', id: 'a', exitCode: 0, signal: null },
      { type: 'data', id: 'b', data: 'from b' },
      { type: 'exit', id: 'b', exitCode: 1, signal: 15 }
    ])
  })

  it('coalesces output per pty and posts it after the flush interval', () => {
    vi.useFakeTimers()
    const { host, ptys, events } = setup({ outputFlushMs: 5 })
    host.handleMessage(spawnRequest('a'))
    host.handleMessage(spawnRequest('b'))

    ptys[0]?.emitData('one ')
    ptys[1]?.emitData('other')
    ptys[0]?.emitData('two')
    expect(events).toHaveLength(2)
    vi.advanceTimersByTime(5)

    expect(events.slice(2)).toEqual([
      { type: 'data', id: 'a', data: 'one two' },
      { type: 'data', id: 'b', data: 'other' }
    ])
  })

  it('posts output at once when the pending output reaches the size threshold', () => {
    vi.useFakeTimers()
    const { host, ptys, events } = setup({ outputFlushChars: 8 })
    host.handleMessage(spawnRequest('a'))

    ptys[0]?.emitData('1234')
    ptys[0]?.emitData('5678')
    ptys[0]?.emitData('9')

    expect(events.slice(1)).toEqual([{ type: 'data', id: 'a', data: '12345678' }])
    vi.runAllTimers()
    expect(events.slice(1)).toEqual([
      { type: 'data', id: 'a', data: '12345678' },
      { type: 'data', id: 'a', data: '9' }
    ])
  })

  it('posts pending output before the exit event', () => {
    vi.useFakeTimers()
    const { host, ptys, events } = setup()
    host.handleMessage(spawnRequest('a'))

    ptys[0]?.emitData('last words')
    ptys[0]?.emitExit(0)
    vi.runAllTimers()

    expect(events.slice(1)).toEqual([
      { type: 'data', id: 'a', data: 'last words' },
      { type: 'exit', id: 'a', exitCode: 0, signal: null }
    ])
  })

  it('routes write, resize and kill to the matching pty', () => {
    const { host, ptys } = setup({ platform: 'darwin' })
    host.handleMessage(spawnRequest('a'))
    host.handleMessage(spawnRequest('b'))

    host.handleMessage({ type: 'write', id: 'b', data: 'ls\r' })
    host.handleMessage({ type: 'resize', id: 'a', cols: 80, rows: 24 })
    host.handleMessage({ type: 'kill', id: 'b', signal: 'SIGTERM' })
    host.handleMessage({ type: 'kill', id: 'a' })

    expect(ptys[0]?.writes).toEqual([])
    expect(ptys[1]?.writes).toEqual(['ls\r'])
    expect(ptys[0]?.resizes).toEqual([[80, 24]])
    expect(ptys[1]?.kills).toEqual(['SIGTERM'])
    expect(ptys[0]?.kills).toEqual([undefined])
  })

  it('drops the POSIX signal on Windows, where node-pty rejects one', () => {
    const { host, ptys } = setup({ platform: 'win32' })
    host.handleMessage(spawnRequest('a'))

    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGKILL' })

    expect(ptys[0]?.kills).toEqual([undefined])
  })

  it('signals the whole process group for a group kill on POSIX', () => {
    const signalProcess = vi.fn()
    const { host, ptys } = setup({ platform: 'darwin', signalProcess })
    host.handleMessage(spawnRequest('a'))

    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGTERM', group: true })
    host.handleMessage({ type: 'kill', id: 'a', group: true })

    expect(signalProcess.mock.calls).toEqual([
      [-100, 'SIGTERM'],
      [-100, 'SIGTERM']
    ])
    expect(ptys[0]?.kills).toEqual([])
  })

  it('still reaches the group of a pty that exited moments ago, not later', () => {
    const signalProcess = vi.fn()
    let now = 0
    const { host, ptys } = setup({ platform: 'linux', signalProcess, now: () => now })
    host.handleMessage(spawnRequest('a'))
    ptys[0]?.emitExit(0)

    now = 9_999
    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGKILL', group: true })
    now = 10_001
    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGKILL', group: true })

    expect(signalProcess.mock.calls).toEqual([[-100, 'SIGKILL']])
  })

  it('ignores a group that is already gone and reports other failures', () => {
    const signalProcess = vi
      .fn()
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
      })
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
      })
    const { host, events } = setup({ platform: 'darwin', signalProcess })
    host.handleMessage(spawnRequest('a'))

    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGTERM', group: true })
    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGTERM', group: true })

    expect(events.filter((event) => event.type === 'error')).toEqual([
      { type: 'error', id: 'a', message: 'kill EPERM' }
    ])
  })

  it('kills the pty itself for a group kill on Windows', () => {
    const signalProcess = vi.fn()
    const { host, ptys } = setup({ platform: 'win32', signalProcess })
    host.handleMessage(spawnRequest('a'))

    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGTERM', group: true })
    ptys[0]?.emitExit(0)
    host.handleMessage({ type: 'kill', id: 'a', signal: 'SIGKILL', group: true })

    expect(ptys[0]?.kills).toEqual([undefined])
    expect(signalProcess).not.toHaveBeenCalled()
  })

  it('ignores requests for sessions that already exited', () => {
    const { host, ptys, events } = setup()
    host.handleMessage(spawnRequest('a'))
    ptys[0]?.emitExit(0)

    host.handleMessage({ type: 'write', id: 'a', data: 'late' })
    host.handleMessage({ type: 'resize', id: 'a', cols: 80, rows: 24 })
    host.handleMessage({ type: 'kill', id: 'a' })

    expect(ptys[0]?.writes).toEqual([])
    expect(ptys[0]?.resizes).toEqual([])
    expect(ptys[0]?.kills).toEqual([])
    expect(events.at(-1)).toEqual({ type: 'exit', id: 'a', exitCode: 0, signal: null })
  })

  it('reports a failed spawn as an error for that session', () => {
    const { host, events } = setup()

    host.handleMessage(spawnRequest('a', { file: '/missing' }))

    expect(events).toEqual([{ type: 'error', id: 'a', message: 'posix_spawnp failed.' }])
  })

  it('reports a pty module that fails to load as a spawn error, and retries the load later', () => {
    const { host, events, loadPty } = setup()
    loadPty.mockImplementationOnce(() => {
      throw new Error('Failed to load native module: pty.node')
    })

    host.handleMessage(spawnRequest('a'))
    host.handleMessage(spawnRequest('b'))

    expect(events).toEqual([
      { type: 'error', id: 'a', message: 'Failed to load native module: pty.node' },
      { type: 'spawned', id: 'b', pid: 100 }
    ])
    expect(loadPty).toHaveBeenCalledTimes(2)
  })

  it('rejects a duplicate session id without touching the live session', () => {
    const { host, ptys, events } = setup()
    host.handleMessage(spawnRequest('a'))

    host.handleMessage(spawnRequest('a'))

    expect(ptys).toHaveLength(1)
    expect(events.at(-1)).toEqual({
      type: 'error',
      id: 'a',
      message: 'A pty session with id "a" already exists.'
    })
  })

  it('reports a pty call that throws as an error for that session', () => {
    const { host, ptys, events } = setup()
    host.handleMessage(spawnRequest('a'))
    vi.spyOn(ptys[0] as FakePty, 'resize').mockImplementation(() => {
      throw new Error('ioctl(2) failed, EBADF')
    })

    host.handleMessage({ type: 'resize', id: 'a', cols: 80, rows: 24 })

    expect(events.at(-1)).toEqual({ type: 'error', id: 'a', message: 'ioctl(2) failed, EBADF' })
  })

  it('reports malformed requests without an id', () => {
    const { host, events, loadPty } = setup()

    host.handleMessage({ type: 'spawn', id: 'a', file: '/bin/sh' })
    host.handleMessage('not a request')

    expect(events).toEqual([
      { type: 'error', message: 'Ignored a malformed pty host request.' },
      { type: 'error', message: 'Ignored a malformed pty host request.' }
    ])
    expect(loadPty).not.toHaveBeenCalled()
  })

  it('kills every live pty on dispose and stops forwarding their events', () => {
    const { host, ptys, events } = setup()
    host.handleMessage(spawnRequest('a'))
    host.handleMessage(spawnRequest('b'))
    host.handleMessage(spawnRequest('c'))
    ptys[2]?.emitExit(0)
    const eventCount = events.length

    host.dispose()
    ptys[0]?.emitData('late')
    ptys[0]?.emitExit(129)

    expect(ptys[0]?.kills).toEqual([undefined])
    expect(ptys[1]?.kills).toEqual([undefined])
    expect(ptys[2]?.kills).toEqual([])
    expect(events).toHaveLength(eventCount)
  })

  it('kills the groups of ptys that exited moments ago on dispose', () => {
    const signalProcess = vi.fn()
    let now = 0
    const { host, ptys } = setup({ platform: 'darwin', signalProcess, now: () => now })
    host.handleMessage(spawnRequest('old'))
    host.handleMessage(spawnRequest('recent'))
    host.handleMessage(spawnRequest('live'))
    ptys[0]?.emitExit(0)
    now = 5_000
    ptys[1]?.emitExit(0)

    now = 11_000
    host.dispose()

    // The live pty is killed directly; only the recently exited group is still safe to signal.
    expect(signalProcess.mock.calls).toEqual([[-101, 'SIGKILL']])
    expect(ptys[2]?.kills).toEqual([undefined])
  })

  it('refuses new sessions after dispose', () => {
    const { host, ptys, events } = setup()
    host.dispose()

    host.handleMessage(spawnRequest('a'))

    expect(ptys).toHaveLength(0)
    expect(events).toEqual([{ type: 'error', id: 'a', message: 'The pty host is shutting down.' }])
  })
})
