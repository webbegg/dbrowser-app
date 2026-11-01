import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import {
  AutomationTimeoutError,
  createAutomationSessions,
  createKeyedQueue,
  type AutomationConnection,
  type AutomationSessions
} from './automationSessions'

interface FakePage {
  readonly id: number
}

interface FakeConnection extends AutomationConnection<FakePage> {
  readonly projectId: string
  closed: boolean
  /** Simulates the browser going away (lease ended with 1001). */
  disconnect(): void
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (cause: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface Harness {
  readonly sessions: AutomationSessions<FakePage>
  readonly connect: Mock<(projectId: string) => Promise<FakeConnection>>
  readonly connections: FakeConnection[]
  readonly driving: string[][]
}

function setup(options: { idleMs?: number } = {}): Harness {
  const connections: FakeConnection[] = []
  const driving: string[][] = []
  let nextId = 1
  const connect = vi.fn(async (projectId: string): Promise<FakeConnection> => {
    let listener: (() => void) | null = null
    const connection: FakeConnection = {
      projectId,
      page: { id: nextId++ },
      closed: false,
      close: async () => {
        if (connection.closed) return
        connection.closed = true
        listener?.()
      },
      onDisconnect: (callback) => {
        listener = callback
      },
      disconnect: () => {
        connection.closed = true
        listener?.()
      }
    }
    connections.push(connection)
    return connection
  })
  const sessions = createAutomationSessions<FakePage>({
    connect,
    idleMs: options.idleMs ?? 60_000,
    onDrivingChange: (projectIds) => driving.push([...projectIds]),
    warn: () => undefined
  })
  return { sessions, connect, connections, driving }
}

describe('createKeyedQueue', () => {
  it('runs tasks of one key in order, one at a time', async () => {
    const queue = createKeyedQueue()
    const log: string[] = []
    const first = deferred<void>()
    const a = queue.enqueue('p', async () => {
      log.push('a:start')
      await first.promise
      log.push('a:end')
      return 'a'
    })
    const b = queue.enqueue('p', async () => {
      log.push('b')
      return 'b'
    })
    await Promise.resolve()
    expect(log).toEqual(['a:start'])
    first.resolve()
    await expect(a).resolves.toBe('a')
    await expect(b).resolves.toBe('b')
    expect(log).toEqual(['a:start', 'a:end', 'b'])
  })

  it('keeps going after a task rejects', async () => {
    const queue = createKeyedQueue()
    const failed = queue.enqueue('p', async () => {
      throw new Error('boom')
    })
    const next = queue.enqueue('p', async () => 'next')
    await expect(failed).rejects.toThrow('boom')
    await expect(next).resolves.toBe('next')
  })

  it('runs different keys independently', async () => {
    const queue = createKeyedQueue()
    const blocked = deferred<void>()
    const slow = queue.enqueue('p1', () => blocked.promise.then(() => 'slow'))
    await expect(queue.enqueue('p2', async () => 'fast')).resolves.toBe('fast')
    blocked.resolve()
    await expect(slow).resolves.toBe('slow')
  })

  it('forgets a key once its tasks are done', async () => {
    const queue = createKeyedQueue()
    await queue.enqueue('p', async () => undefined)
    expect(queue.size()).toBe(0)
  })
})

describe('createAutomationSessions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('connects lazily on the first call and reuses the session', async () => {
    const { sessions, connect, driving } = setup()
    expect(connect).not.toHaveBeenCalled()
    const first = await sessions.run('p1', async (page) => page.id)
    const second = await sessions.run('p1', async (page) => page.id)
    expect(first).toBe(second)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(sessions.drivingProjectIds()).toEqual(['p1'])
    expect(driving).toEqual([['p1']])
  })

  it('keeps one session per project', async () => {
    const { sessions, connect } = setup()
    await sessions.run('p1', async () => undefined)
    await sessions.run('p2', async () => undefined)
    expect(connect.mock.calls.map(([projectId]) => projectId)).toEqual(['p1', 'p2'])
    expect(sessions.drivingProjectIds()).toEqual(['p1', 'p2'])
  })

  it('serializes calls of one project', async () => {
    const { sessions } = setup()
    const log: string[] = []
    const gate = deferred<void>()
    const a = sessions.run('p1', async () => {
      log.push('a:start')
      await gate.promise
      log.push('a:end')
    })
    const b = sessions.run('p1', async () => {
      log.push('b')
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(log).toEqual(['a:start'])
    gate.resolve()
    await Promise.all([a, b])
    expect(log).toEqual(['a:start', 'a:end', 'b'])
  })

  it('drops a disconnected session and reconnects on the next call', async () => {
    const { sessions, connect, connections, driving } = setup()
    const first = await sessions.run('p1', async (page) => page.id)
    connections[0]?.disconnect()
    expect(sessions.drivingProjectIds()).toEqual([])
    const second = await sessions.run('p1', async (page) => page.id)
    expect(second).not.toBe(first)
    expect(connect).toHaveBeenCalledTimes(2)
    expect(driving).toEqual([['p1'], [], ['p1']])
  })

  it('closes a session after the idle period without calls', async () => {
    const { sessions, connections, driving } = setup({ idleMs: 1_000 })
    await sessions.run('p1', async () => undefined)
    await vi.advanceTimersByTimeAsync(999)
    expect(connections[0]?.closed).toBe(false)
    await sessions.run('p1', async () => undefined)
    await vi.advanceTimersByTimeAsync(999)
    expect(connections[0]?.closed).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(connections[0]?.closed).toBe(true)
    expect(sessions.drivingProjectIds()).toEqual([])
    expect(driving).toEqual([['p1'], []])
  })

  it('does not count a running call as idle', async () => {
    const { sessions, connections } = setup({ idleMs: 1_000 })
    const gate = deferred<void>()
    const call = sessions.run('p1', () => gate.promise, { timeoutMs: 10_000 })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(connections[0]?.closed).toBe(false)
    gate.resolve()
    await call
    await vi.advanceTimersByTimeAsync(1_000)
    expect(connections[0]?.closed).toBe(true)
  })

  it('times a call out, drops its session and frees the queue', async () => {
    const { sessions, connections } = setup()
    const stuck = sessions.run('p1', () => new Promise<never>(() => undefined), {
      timeoutMs: 500
    })
    const next = sessions.run('p1', async (page) => page.id)
    const expectation = expect(stuck).rejects.toBeInstanceOf(AutomationTimeoutError)
    await vi.advanceTimersByTimeAsync(500)
    await expectation
    expect(connections[0]?.closed).toBe(true)
    await expect(next).resolves.toBe(2)
  })

  it('passes connection failures to the caller without a session', async () => {
    const { sessions, connect, driving } = setup()
    connect.mockRejectedValueOnce(new Error('DevTools are open'))
    await expect(sessions.run('p1', async () => undefined)).rejects.toThrow('DevTools are open')
    expect(sessions.drivingProjectIds()).toEqual([])
    expect(driving).toEqual([])
    await expect(sessions.run('p1', async () => 'ok')).resolves.toBe('ok')
  })

  it('keeps the session when an action throws', async () => {
    const { sessions, connect } = setup()
    await expect(
      sessions.run('p1', async () => {
        throw new Error('no such element')
      })
    ).rejects.toThrow('no such element')
    await sessions.run('p1', async () => undefined)
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it("closes one project's session and keeps serving the others", async () => {
    const { sessions, connections, driving } = setup()
    await sessions.run('p1', async () => undefined)
    await sessions.run('p2', async () => undefined)

    await sessions.closeProject('p1')

    expect(connections.map((connection) => connection.closed)).toEqual([true, false])
    expect(sessions.drivingProjectIds()).toEqual(['p2'])
    expect(driving.at(-1)).toEqual(['p2'])
    await sessions.closeProject('p1')
    await expect(sessions.run('p1', async (page) => page.id)).resolves.toBe(3)
  })

  it('closes every session on closeAll and refuses later calls', async () => {
    const { sessions, connections, driving } = setup()
    await sessions.run('p1', async () => undefined)
    await sessions.run('p2', async () => undefined)
    await sessions.closeAll()
    expect(connections.every((connection) => connection.closed)).toBe(true)
    expect(sessions.drivingProjectIds()).toEqual([])
    expect(driving.at(-1)).toEqual([])
    await expect(sessions.run('p1', async () => undefined)).rejects.toThrow(/closed/)
  })
})
