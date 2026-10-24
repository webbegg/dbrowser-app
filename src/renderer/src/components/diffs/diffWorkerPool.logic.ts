// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The diff worker pool's lifetime, apart from React: one pool shared by every
 * diff viewer on screen, created when the first one mounts and terminated
 * once the last has been gone for a while, so closing and reopening a panel
 * does not pay for new workers. Upstream keeps the same counting inline in
 * its provider.
 */

/** Half the cores, between two and six workers; four cores when the count is unknown. */
export function diffWorkerPoolSize(hardwareConcurrency: number | undefined): number {
  const cores = Math.max(1, hardwareConcurrency || 4)
  return Math.max(2, Math.min(6, Math.floor(cores / 2)))
}

export interface DiffWorkerPoolRegistry<Pool, Input> {
  /**
   * The shared pool, created from `input` on first use (a later input does
   * not replace a live pool); cancels a pending teardown.
   */
  acquire(input: Input): Pool
  /** One viewer is gone; the last one starts the idle countdown. */
  release(): void
  /** The pool alive now, if any. */
  current(): Pool | undefined
}

export function createDiffWorkerPoolRegistry<Pool extends { terminate(): void }, Input>(options: {
  readonly create: (input: Input) => Pool
  readonly idleMs: number
}): DiffWorkerPoolRegistry<Pool, Input> {
  let entry:
    | {
        readonly pool: Pool
        consumers: number
        idleTimer: ReturnType<typeof setTimeout> | undefined
      }
    | undefined

  return {
    acquire: (input) => {
      entry ??= { pool: options.create(input), consumers: 0, idleTimer: undefined }
      clearTimeout(entry.idleTimer)
      entry.idleTimer = undefined
      entry.consumers += 1
      return entry.pool
    },
    release: () => {
      const held = entry
      if (held === undefined) return
      held.consumers = Math.max(0, held.consumers - 1)
      if (held.consumers !== 0) return
      held.idleTimer = setTimeout(() => {
        held.idleTimer = undefined
        held.pool.terminate()
        if (entry === held) entry = undefined
      }, options.idleMs)
    },
    current: () => entry?.pool
  }
}
