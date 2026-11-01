/**
 * The throttle behind the live logs (`GuestConsoles`, `GuestNetwork`): a
 * project's changes go to the app windows in one batch per project at most
 * every `intervalMs`, so a chatty page cannot flood IPC.
 *
 * `schedule` asks for the project's next batch; the batch is taken (`take`)
 * only when it is due, and an empty one is not sent. `restart` says the log
 * started over (a replaced or closed guest): the next batch carries `reset`,
 * and goes out even when it has nothing else to say.
 */

/** What every pushed batch carries. */
export interface ThrottledBatch {
  /** The log started over: entries before this batch are gone. */
  readonly reset: boolean
  readonly entries: readonly unknown[]
  /** Entries lost before a batch could carry them. */
  readonly dropped: number
}

export interface ThrottledPushOptions<B extends ThrottledBatch> {
  /** The shortest time between two batches of a project. */
  readonly intervalMs: number
  /** The project's batch, when it is due; `reset` when the log started over since the last one. */
  readonly take: (projectId: string, reset: boolean) => B
  readonly emit: (batch: B) => void
}

export interface ThrottledPush {
  /** Sends the project's next batch within `intervalMs`, unless one is due already. */
  schedule(projectId: string): void
  /** The project's log started over: its next batch says so. */
  restart(projectId: string): void
  /** Cancels every due batch. */
  dispose(): void
}

interface ProjectPush {
  timer: ReturnType<typeof setTimeout> | null
  /** The next batch must say the log started over. */
  reset: boolean
}

export function createThrottledPush<B extends ThrottledBatch>(
  options: ThrottledPushOptions<B>
): ThrottledPush {
  const projects = new Map<string, ProjectPush>()

  const flush = (projectId: string, project: ProjectPush): void => {
    project.timer = null
    const reset = project.reset
    project.reset = false
    const batch = options.take(projectId, reset)
    if (!batch.reset && batch.entries.length === 0 && batch.dropped === 0) return
    options.emit(batch)
  }

  const projectOf = (projectId: string): ProjectPush => {
    let project = projects.get(projectId)
    if (!project) {
      project = { timer: null, reset: false }
      projects.set(projectId, project)
    }
    return project
  }

  const schedule = (projectId: string): void => {
    const project = projectOf(projectId)
    if (project.timer !== null) return
    project.timer = setTimeout(() => flush(projectId, project), options.intervalMs)
  }

  return {
    schedule,

    restart: (projectId) => {
      projectOf(projectId).reset = true
      schedule(projectId)
    },

    dispose: () => {
      for (const project of projects.values()) {
        if (project.timer !== null) clearTimeout(project.timer)
        project.timer = null
      }
    }
  }
}
