/**
 * The active workspace: the one project dbrowser runs at a time. This
 * service is the only code that changes it. A switch stops everything the
 * previous workspace runs (its injected teardown steps, in a fixed order),
 * then makes the target active, persists it and tells subscribers.
 *
 * What a switch would stop comes from injected "running" readers; busy work
 * (a dev server, a busy terminal, an agent driving the browser) makes the
 * preview ask first. On launch the persisted workspace is restored with
 * nothing started, and cleared when its project no longer exists.
 *
 * Removing the active workspace's project switches to none first, so its
 * work stops before the project's own removal cleanup runs; no other
 * workspace becomes active.
 */
import {
  WORKSPACE_TEARDOWN_STEPS,
  type ActiveWorkspaceBusyReading,
  type WorkspaceBusy,
  type WorkspaceCloses,
  type WorkspaceSwitchPreview,
  type WorkspaceSwitchResult,
  type WorkspaceTeardownFailure,
  type WorkspaceTeardownStep
} from '@shared/contracts/activeWorkspace'

/** Where the active workspace id is kept between launches (the app's settings). */
export interface ActiveWorkspaceStorage {
  load(): Promise<string | null>
  save(projectId: string | null): Promise<void>
}

/** A workspace's terminal sessions, split by whether one runs a command. */
export interface WorkspaceTerminals {
  readonly busy: number
  readonly idle: number
}

/** Reads what a workspace runs now, for the switch preview. */
export interface WorkspaceRunningReaders {
  devServerRunning(projectId: string): Promise<boolean> | boolean
  /**
   * Terminal sessions, split by whether one runs a command: an idle shell
   * (at its prompt) stops without asking.
   */
  terminals(projectId: string): Promise<WorkspaceTerminals> | WorkspaceTerminals
  agentDriving(projectId: string): boolean
  browserOpen(projectId: string): boolean
  /** A pull request review held unsent in a window; it closes without asking. */
  prReviewOpen(projectId: string): boolean
}

export interface ActiveWorkspaceServiceOptions {
  readonly storage: ActiveWorkspaceStorage
  readonly projectExists: (projectId: string) => Promise<boolean>
  /** Removes a project from the list (and starts its cleanup); `false` for an unknown id. */
  readonly removeProject: (projectId: string) => Promise<boolean>
  readonly running: WorkspaceRunningReaders
  /** Stops one kind of work of a workspace; a missing step is skipped. */
  readonly teardown: Partial<
    Record<WorkspaceTeardownStep, (projectId: string) => Promise<void> | void>
  >
  readonly warn?: (message: string, cause?: unknown) => void
}

export interface ActiveWorkspaceService {
  /** The active workspace (`null` for none), once the persisted one was restored. */
  get(): Promise<string | null>
  /** The busy work the active workspace runs now (the rail's running dot); stops nothing. */
  busy(): Promise<ActiveWorkspaceBusyReading>
  /** What switching to `to` (a project, or `null` for none) would stop. */
  preview(to: string | null): Promise<WorkspaceSwitchPreview>
  /**
   * Stops everything the active workspace runs, then makes `to` active and
   * persists it. A failed teardown step is reported, never thrown: the
   * target still ends up the only active workspace.
   */
  switchTo(to: string | null): Promise<WorkspaceSwitchResult>
  /**
   * Removes a project. When it is the active workspace, first switches to
   * none (its teardown finishes, the persisted id is cleared), then removes
   * it. An inactive project is removed with the active workspace untouched.
   */
  removeWorkspace(projectId: string): Promise<boolean>
  /**
   * Runs `run` when `projectId` is the active workspace, with no switch or
   * removal in between: it waits for one in flight, and holds the next one
   * until `run` settles. Resolves `null`, running nothing, for any other
   * workspace. For work a switch's teardown must stop, such as a new shell.
   */
  whileActive<T>(projectId: string, run: () => Promise<T>): Promise<T | null>
  /** Calls `listener` with the new active workspace after each change. */
  subscribe(listener: (projectId: string | null) => void): () => void
}

const BUSY: ReadonlySet<WorkspaceCloses> = new Set<WorkspaceBusy>([
  'devServer',
  'busyTerminal',
  'agentDriving'
])

function isBusy(closes: WorkspaceCloses): closes is WorkspaceBusy {
  return BUSY.has(closes)
}

export function createActiveWorkspaceService(
  options: ActiveWorkspaceServiceOptions
): ActiveWorkspaceService {
  const { running } = options
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const listeners = new Set<(projectId: string | null) => void>()
  let active: string | null = null
  let restoring: Promise<string | null> | null = null
  // Switches run one after another, each from the workspace the last one left.
  let switching: Promise<unknown> = Promise.resolve()

  const persist = async (projectId: string | null): Promise<void> => {
    try {
      await options.storage.save(projectId)
    } catch (cause) {
      warn('Could not remember the active workspace.', cause)
    }
  }

  const restore = (): Promise<string | null> => {
    restoring ??= (async () => {
      const persisted = await options.storage.load()
      if (persisted !== null && !(await options.projectExists(persisted))) {
        await persist(null)
        return active
      }
      active = persisted
      return active
    })()
    return restoring
  }

  const stop = async (projectId: string): Promise<WorkspaceTeardownFailure[]> => {
    const failures: WorkspaceTeardownFailure[] = []
    for (const step of WORKSPACE_TEARDOWN_STEPS) {
      const run = options.teardown[step]
      if (!run) continue
      try {
        await run(projectId)
      } catch (cause) {
        warn(`Could not stop the workspace's ${step}.`, cause)
        failures.push({ step, message: cause instanceof Error ? cause.message : String(cause) })
      }
    }
    return failures
  }

  const commit = async (to: string | null): Promise<WorkspaceSwitchResult> => {
    await restore()
    const from = active
    if (from === to) return { activeProjectId: to, failures: [] }
    if (to !== null && !(await options.projectExists(to))) {
      throw new Error('Project not found')
    }
    const failures = from === null ? [] : await stop(from)
    active = to
    await persist(to)
    for (const listener of listeners) listener(to)
    return { activeProjectId: to, failures }
  }

  const closesOf = async (projectId: string): Promise<WorkspaceCloses[]> => {
    const closes: WorkspaceCloses[] = []
    if (await running.devServerRunning(projectId)) closes.push('devServer')
    const terminals = await running.terminals(projectId)
    if (terminals.busy > 0) closes.push('busyTerminal')
    if (terminals.idle > 0) closes.push('idleTerminals')
    if (running.agentDriving(projectId)) closes.push('agentDriving')
    if (running.browserOpen(projectId)) closes.push('browser')
    if (running.prReviewOpen(projectId)) closes.push('prReview')
    return closes
  }

  /** Runs `run` after every earlier switch, removal or `whileActive` work has settled. */
  const queued = <T>(run: () => Promise<T>): Promise<T> => {
    const result = switching.then(run)
    switching = result.catch(() => undefined)
    return result
  }

  return {
    get: () => restore().then(() => active),
    busy: async () => {
      await restore()
      const activeProjectId = active
      if (activeProjectId === null) return { activeProjectId, busy: [] }
      return { activeProjectId, busy: (await closesOf(activeProjectId)).filter(isBusy) }
    },
    preview: async (to) => {
      await restore()
      const from = active
      const closes = from === null || from === to ? [] : await closesOf(from)
      const blockers = closes.filter(isBusy)
      return { from, to, closes, blockers, needsConfirm: blockers.length > 0 }
    },
    switchTo: (to) => queued(() => commit(to)),
    removeWorkspace: (projectId) =>
      queued(async () => {
        await restore()
        if (active === projectId) await commit(null)
        return options.removeProject(projectId)
      }),
    whileActive: (projectId, run) =>
      queued(async () => {
        await restore()
        return active === projectId ? run() : null
      }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
