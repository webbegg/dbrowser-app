import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  createPtyHostClient,
  type PtyHostClient,
  type PtyExit,
  type PtyHostChild
} from './ptyHostClient'
import type { PtyHostEvent, PtyHostRequest } from './ptyHostProtocol'

class FakeChild implements PtyHostChild {
  readonly sent: PtyHostRequest[] = []
  killed = false
  private messageListeners: Array<(message: unknown) => void> = []
  private exitListeners: Array<(code: number) => void> = []

  postMessage(message: unknown): void {
    this.sent.push(message as PtyHostRequest)
  }

  onMessage(listener: (message: unknown) => void): void {
    this.messageListeners.push(listener)
  }

  onExit(listener: (code: number) => void): void {
    this.exitListeners.push(listener)
  }

  kill(): void {
    this.killed = true
  }

  emit(event: PtyHostEvent | unknown): void {
    for (const listener of this.messageListeners) listener(event)
  }

  exit(code: number): void {
    for (const listener of this.exitListeners) listener(code)
  }

  /** Answers the latest spawn request with `spawned`. */
  acceptLastSpawn(pid: number): string {
    const request = this.sent.filter((message) => message.type === 'spawn').at(-1)
    if (!request) throw new Error('no spawn request')
    this.emit({ type: 'spawned', id: request.id, pid })
    return request.id
  }
}

const spawnOptions = {
  file: '/bin/sh',
  args: ['-l'],
  cwd: '/tmp/project',
  env: { PATH: '/usr/bin' },
  cols: 120,
  rows: 30
}

interface ClientSetup {
  readonly client: PtyHostClient
  readonly fork: Mock<() => FakeChild>
  readonly children: FakeChild[]
  readonly onHostError: Mock<(message: string, id?: string) => void>
}

function setup(options: { spawnTimeoutMs?: number; queryTimeoutMs?: number } = {}): ClientSetup {
  const children: FakeChild[] = []
  const fork = vi.fn(() => {
    const child = new FakeChild()
    children.push(child)
    return child
  })
  const onHostError = vi.fn()
  const client = createPtyHostClient({ fork, onHostError, ...options })
  return { client, fork, children, onHostError }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('createPtyHostClient', () => {
  it('forks the host lazily on the first spawn and reuses it afterwards', async () => {
    const { client, fork, children } = setup()
    expect(fork).not.toHaveBeenCalled()

    const first = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const second = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(11)

    await expect(first).resolves.toMatchObject({ pid: 10 })
    await expect(second).resolves.toMatchObject({ pid: 11 })
    expect(fork).toHaveBeenCalledTimes(1)
  })

  it('sends a spawn request with a unique id and the requested shape', async () => {
    const { client, children } = setup()

    const pending = client.spawn(spawnOptions)
    const id = children[0]?.acceptLastSpawn(10)
    const handle = await pending

    expect(handle.id).toBe(id)
    expect(children[0]?.sent).toEqual([{ type: 'spawn', id, ...spawnOptions }])
  })

  it('routes data and exit events to the session with the matching id', async () => {
    const { client, children } = setup()
    const pendingA = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const pendingB = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(11)
    const [a, b] = await Promise.all([pendingA, pendingB])
    const dataA: string[] = []
    const dataB: string[] = []
    const exitsA: PtyExit[] = []
    a.onData((data) => dataA.push(data))
    b.onData((data) => dataB.push(data))
    a.onExit((exit) => exitsA.push(exit))

    children[0]?.emit({ type: 'data', id: b.id, data: 'to b' })
    children[0]?.emit({ type: 'data', id: a.id, data: 'to a' })
    children[0]?.emit({ type: 'exit', id: a.id, exitCode: 0, signal: null })
    children[0]?.emit({ type: 'data', id: 'unknown', data: 'nobody' })

    expect(dataA).toEqual(['to a'])
    expect(dataB).toEqual(['to b'])
    expect(exitsA).toEqual([{ exitCode: 0, signal: null }])
  })

  it('replays the exit to listeners attached after the session ended', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    children[0]?.emit({ type: 'exit', id: handle.id, exitCode: 2, signal: null })
    const late = vi.fn()
    handle.onExit(late)

    expect(late).toHaveBeenCalledWith({ exitCode: 2, signal: null })
  })

  it('stops calling a listener after it unsubscribes', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending
    const listener = vi.fn()
    const unsubscribe = handle.onData(listener)

    unsubscribe()
    children[0]?.emit({ type: 'data', id: handle.id, data: 'ignored' })

    expect(listener).not.toHaveBeenCalled()
  })

  it('sends write, resize and kill requests for the session', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    handle.write('ls\r')
    handle.resize(80, 24)
    handle.kill('SIGTERM')
    handle.kill()

    expect(children[0]?.sent.slice(1)).toEqual([
      { type: 'write', id: handle.id, data: 'ls\r' },
      { type: 'resize', id: handle.id, cols: 80, rows: 24 },
      { type: 'kill', id: handle.id, signal: 'SIGTERM' },
      { type: 'kill', id: handle.id }
    ])
  })

  it('sends group kills, also after the session exited', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    handle.killGroup('SIGTERM')
    children[0]?.emit({ type: 'exit', id: handle.id, exitCode: 0, signal: null })
    handle.killGroup('SIGKILL')

    expect(children[0]?.sent.slice(1)).toEqual([
      { type: 'kill', id: handle.id, signal: 'SIGTERM', group: true },
      { type: 'kill', id: handle.id, signal: 'SIGKILL', group: true }
    ])
  })

  it('stops sending requests once the session exited', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending
    children[0]?.emit({ type: 'exit', id: handle.id, exitCode: 0, signal: null })

    handle.write('late')
    handle.kill()

    expect(children[0]?.sent).toHaveLength(1)
  })

  it("asks the host for the session's foreground process and answers with its reply", async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    const first = handle.foregroundProcess()
    const second = handle.foregroundProcess()
    children[0]?.emit({ type: 'foreground', id: handle.id, process: 'vim' })

    await expect(first).resolves.toBe('vim')
    await expect(second).resolves.toBe('vim')
    // Concurrent askers share one request.
    expect(children[0]?.sent.slice(1)).toEqual([{ type: 'foreground', id: handle.id }])
  })

  it('answers no foreground process for an exited session, without asking the host', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending
    const asked = handle.foregroundProcess()
    children[0]?.emit({ type: 'exit', id: handle.id, exitCode: 0, signal: null })

    await expect(asked).resolves.toBeNull()
    await expect(handle.foregroundProcess()).resolves.toBeNull()
    expect(children[0]?.sent).toHaveLength(2)
  })

  it('answers no foreground process when the host does not reply in time or crashes', async () => {
    vi.useFakeTimers()
    const { client, children } = setup({ queryTimeoutMs: 300 })
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    const unanswered = handle.foregroundProcess()
    vi.advanceTimersByTime(300)
    await expect(unanswered).resolves.toBeNull()

    const crashed = handle.foregroundProcess()
    children[0]?.exit(1)
    await expect(crashed).resolves.toBeNull()
  })

  it('rejects the spawn when the host reports an error for it', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    const id = children[0]?.sent[0]?.id

    children[0]?.emit({ type: 'error', id, message: 'posix_spawnp failed.' })

    await expect(pending).rejects.toThrow('posix_spawnp failed.')
  })

  it('passes errors that end no spawn, and malformed events, to onHostError', async () => {
    const { client, children, onHostError } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    children[0]?.emit({ type: 'error', id: handle.id, message: 'ioctl(2) failed' })
    children[0]?.emit({ type: 'error', message: 'Ignored a malformed pty host request.' })
    children[0]?.emit({ type: 'data', id: handle.id })

    expect(onHostError.mock.calls).toEqual([
      ['ioctl(2) failed', handle.id],
      ['Ignored a malformed pty host request.', undefined],
      ['Ignored a malformed pty host event.']
    ])
  })

  it('ends every live session and rejects pending spawns when the host crashes', async () => {
    const { client, children } = setup()
    const pendingLive = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const live = await pendingLive
    const exits: PtyExit[] = []
    live.onExit((exit) => exits.push(exit))
    const pendingSpawn = client.spawn(spawnOptions)

    children[0]?.exit(9)

    expect(exits).toEqual([
      { exitCode: null, signal: null, error: 'The pty host exited unexpectedly (code 9).' }
    ])
    await expect(pendingSpawn).rejects.toThrow('The pty host exited unexpectedly (code 9).')
  })

  it('forks a fresh host on the next spawn after a crash', async () => {
    const { client, fork, children } = setup()
    const first = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    await first
    children[0]?.exit(1)

    const second = client.spawn(spawnOptions)
    children[1]?.acceptLastSpawn(20)

    await expect(second).resolves.toMatchObject({ pid: 20 })
    expect(fork).toHaveBeenCalledTimes(2)
  })

  it('rejects the spawn when forking the host throws', async () => {
    const { client, fork } = setup()
    fork.mockImplementationOnce(() => {
      throw new Error('fork failed')
    })

    await expect(client.spawn(spawnOptions)).rejects.toThrow('fork failed')
  })

  it('kills the host on dispose, ends live sessions and refuses new spawns', async () => {
    const { client, children } = setup()
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending
    const exits: PtyExit[] = []
    handle.onExit((exit) => exits.push(exit))

    client.dispose()
    children[0]?.exit(0)

    expect(children[0]?.killed).toBe(true)
    expect(exits).toEqual([{ exitCode: null, signal: null, error: 'The pty host was disposed.' }])
    await expect(client.spawn(spawnOptions)).rejects.toThrow('The pty host was disposed.')
  })

  it('rejects a spawn the host never answers and kills the pty if it starts later', async () => {
    vi.useFakeTimers()
    const { client, children } = setup({ spawnTimeoutMs: 500 })
    const pending = client.spawn(spawnOptions)
    const rejection = expect(pending).rejects.toThrow('The pty host did not start the pty in time.')
    const id = children[0]?.sent[0]?.id

    vi.advanceTimersByTime(500)
    await rejection
    children[0]?.emit({ type: 'spawned', id, pid: 10 })

    expect(children[0]?.sent.slice(1)).toEqual([
      { type: 'kill', id, signal: 'SIGKILL' },
      { type: 'kill', id, signal: 'SIGKILL' }
    ])
  })

  it('does not time out a spawn the host answered', async () => {
    vi.useFakeTimers()
    const { client, children } = setup({ spawnTimeoutMs: 500 })
    const pending = client.spawn(spawnOptions)
    children[0]?.acceptLastSpawn(10)
    const handle = await pending

    vi.advanceTimersByTime(1_000)

    expect(handle.pid).toBe(10)
    expect(children[0]?.sent).toHaveLength(1)
  })

  it('rejects the spawn when the host answers it with a malformed spawned event', async () => {
    const { client, children, onHostError } = setup()
    const pending = client.spawn(spawnOptions)
    const id = children[0]?.sent[0]?.id

    children[0]?.emit({ type: 'spawned', id, pid: -1 })

    await expect(pending).rejects.toThrow('The pty host sent a malformed spawn reply.')
    expect(children[0]?.sent.at(-1)).toEqual({ type: 'kill', id, signal: 'SIGKILL' })
    expect(onHostError).not.toHaveBeenCalled()
  })

  it('kills a pty the host reports for a spawn nobody waits for', () => {
    const { client, children } = setup()
    void client.spawn(spawnOptions).catch(() => undefined)

    children[0]?.emit({ type: 'spawned', id: 'pty-unknown', pid: 10 })

    expect(children[0]?.sent.at(-1)).toEqual({
      type: 'kill',
      id: 'pty-unknown',
      signal: 'SIGKILL'
    })
  })

  it('does not fork on dispose when it never spawned', () => {
    const { client, fork } = setup()

    client.dispose()

    expect(fork).not.toHaveBeenCalled()
  })
})
