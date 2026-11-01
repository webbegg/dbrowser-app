/**
 * Agent automation sessions: one Playwright connection per project over the
 * loopback CDP endpoint (`cdpEndpoint.ts`), shared by every MCP tool call.
 * The MCP server builds a fresh `McpServer` per request, so sessions live
 * here, in a module main creates once:
 *
 * - a session connects on a project's first tool call, never before, and is
 *   reused by the next calls;
 * - calls of one project run one at a time (a per-project promise queue);
 *   different projects run independently;
 * - a session is dropped when its browser disconnects (the lease ended:
 *   DevTools opened, the guest was replaced or destroyed) and the next call
 *   connects again, asking the endpoint for a fresh URL;
 * - a session closes after `idleMs` without calls, so the debugger detaches
 *   from idle guests, and every session closes on `closeAll` (quit);
 * - each call is bounded: past its timeout the session is dropped (which
 *   aborts the stuck action) and the queue moves on.
 *
 * "Driving" means a session is connected; `onDrivingChange` receives the
 * driving projects on every change. Playwright stays behind `connect`, so
 * tests use fakes.
 */

/** A live connection to one project's page. */
export interface AutomationConnection<TPage> {
  readonly page: TPage
  /** Disconnects from the page (the page itself stays open). */
  close(): Promise<void>
  /** Registers the callback for the connection going away, whatever the cause. */
  onDisconnect(listener: () => void): void
}

export interface AutomationSessionsOptions<TPage> {
  /** Connects to the project's page; rejects when it cannot be driven now. */
  readonly connect: (projectId: string) => Promise<AutomationConnection<TPage>>
  /** How long a session stays open without calls; 60 s by default. */
  readonly idleMs?: number
  /** Receives the driving projects (sorted) on every change. */
  readonly onDrivingChange?: (projectIds: readonly string[]) => void
  readonly warn?: (message: string, cause?: unknown) => void
}

export interface AutomationRunOptions {
  /** The call's hard bound, connection excluded; 15 s by default. */
  readonly timeoutMs?: number
}

export interface AutomationSessions<TPage> {
  /** Runs `action` on the project's page, after the project's earlier calls. */
  run<T>(
    projectId: string,
    action: (page: TPage) => Promise<T>,
    options?: AutomationRunOptions
  ): Promise<T>
  /** The projects with a connected session, sorted. */
  drivingProjectIds(): string[]
  /** Closes the project's session, if any (its workspace was left); later calls reconnect. */
  closeProject(projectId: string): Promise<void>
  /** Closes every session and refuses later calls (the app is quitting). */
  closeAll(): Promise<void>
}

/** A call ran past its bound; its session was dropped. */
export class AutomationTimeoutError extends Error {
  override readonly name = 'AutomationTimeoutError'

  constructor(readonly timeoutMs: number) {
    super(`The browser did not finish within ${timeoutMs} ms.`)
  }
}

const DEFAULT_IDLE_MS = 60_000
const DEFAULT_RUN_TIMEOUT_MS = 15_000
/** How long closing a connection may take before it is given up. */
const CLOSE_TIMEOUT_MS = 5_000

export interface KeyedQueue {
  /** Runs `task` once every earlier task of `key` settled. */
  enqueue<T>(key: string, task: () => Promise<T>): Promise<T>
  /** How many keys have pending tasks. */
  size(): number
}

/** Promise queues by key: tasks of one key run in order, keys run independently. */
export function createKeyedQueue(): KeyedQueue {
  const tails = new Map<string, Promise<unknown>>()
  return {
    enqueue: (key, task) => {
      // Tails never reject, so the next task starts whatever this one does.
      const previous = tails.get(key) ?? Promise.resolve()
      const result = previous
        .then(() => task())
        .finally(() => {
          if (tails.get(key) === tail) tails.delete(key)
        })
      const tail: Promise<void> = result.then(
        () => undefined,
        () => undefined
      )
      tails.set(key, tail)
      return result
    },
    size: () => tails.size
  }
}

interface Session<TPage> {
  readonly connection: AutomationConnection<TPage>
  idleTimer: ReturnType<typeof setTimeout> | null
}

export function createAutomationSessions<TPage>(
  options: AutomationSessionsOptions<TPage>
): AutomationSessions<TPage> {
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS
  const queue = createKeyedQueue()
  const sessions = new Map<string, Session<TPage>>()
  let closed = false

  const drivingProjectIds = (): string[] => [...sessions.keys()].sort()
  const emit = (): void => options.onDrivingChange?.(drivingProjectIds())

  const clearIdle = (session: Session<TPage>): void => {
    if (session.idleTimer !== null) clearTimeout(session.idleTimer)
    session.idleTimer = null
  }

  const closeConnection = async (connection: AutomationConnection<TPage>): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        connection.close(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, CLOSE_TIMEOUT_MS)
        })
      ])
    } catch (cause) {
      warn('Could not close an automation session.', cause)
    } finally {
      clearTimeout(timer)
    }
  }

  /** Forgets the project's session if it is still `session`, then closes it. */
  const drop = (projectId: string, session: Session<TPage>): Promise<void> => {
    clearIdle(session)
    if (sessions.get(projectId) === session) {
      sessions.delete(projectId)
      emit()
    }
    return closeConnection(session.connection)
  }

  const sessionFor = async (projectId: string): Promise<Session<TPage>> => {
    const existing = sessions.get(projectId)
    if (existing) return existing
    const connection = await options.connect(projectId)
    const session: Session<TPage> = { connection, idleTimer: null }
    if (closed) {
      await closeConnection(connection)
      throw new Error('Agent automation is closed.')
    }
    sessions.set(projectId, session)
    emit()
    // Registered last: a connection already gone calls back at once.
    connection.onDisconnect(() => {
      clearIdle(session)
      if (sessions.get(projectId) !== session) return
      sessions.delete(projectId)
      emit()
    })
    return session
  }

  const scheduleIdle = (projectId: string): void => {
    const session = sessions.get(projectId)
    if (!session) return
    clearIdle(session)
    session.idleTimer = setTimeout(() => void drop(projectId, session), idleMs)
  }

  return {
    run: (projectId, action, runOptions = {}) => {
      if (closed) return Promise.reject(new Error('Agent automation is closed.'))
      const timeoutMs = runOptions.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS
      return queue.enqueue(projectId, async () => {
        const current = sessions.get(projectId)
        if (current) clearIdle(current)
        try {
          const session = await sessionFor(projectId)
          let timer: ReturnType<typeof setTimeout> | undefined
          const running = action(session.connection.page)
          // A call that lost the race may still settle; nobody awaits it.
          running.catch(() => undefined)
          try {
            return await Promise.race([
              running,
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                  void drop(projectId, session)
                  reject(new AutomationTimeoutError(timeoutMs))
                }, timeoutMs)
              })
            ])
          } finally {
            clearTimeout(timer)
          }
        } finally {
          if (!closed) scheduleIdle(projectId)
        }
      })
    },

    drivingProjectIds,

    closeProject: async (projectId) => {
      const session = sessions.get(projectId)
      if (session) await drop(projectId, session)
    },

    closeAll: async () => {
      closed = true
      const open = [...sessions.entries()]
      await Promise.all(open.map(([projectId, session]) => drop(projectId, session)))
    }
  }
}
