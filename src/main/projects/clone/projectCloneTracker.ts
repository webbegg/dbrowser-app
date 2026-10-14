// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Runs Git URL clones in the background and tracks their progress, so the
 * palette can close right away and the renderer shows progress in a toast.
 * Snapshots are memory only: a done clone is dropped after a grace window,
 * a failed or cancelled one stays until it is retried or dismissed.
 *
 * Each clone runs `git clone --progress -- <url> <repo>` in the parent
 * folder with `GIT_TERMINAL_PROMPT=0` (git fails instead of waiting on a
 * credential prompt nobody can answer), after the login-shell PATH is in.
 * Progress lines become snapshot updates (throttled); the last four other
 * lines of stderr, with URL credentials removed, explain a failure.
 *
 * dbrowser changes from the upstream tracker:
 * - Lifecycle: the project is added only after git succeeds (upstream adds it
 *   first, pointing at the empty folder). dbrowser has no "still cloning"
 *   guard for project features, and a failed or cancelled clone would leave
 *   an empty project behind, so a clone is keyed by its own `cloneId` and
 *   `projectId` is set once the folder is added.
 * - Cancel removes a destination the clone created (no project owns it) and
 *   empties one that existed before; files without a `.git` are never touched.
 * - Plain promises and a child process instead of Effect fibers.
 */
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'

import type { AddProjectResult } from '@shared/contracts/project'
import {
  PROJECT_CLONE_DETAIL_MAX_LENGTH,
  PROJECT_CLONE_ERROR_MAX_LENGTH,
  type ProjectClonePhase,
  type ProjectCloneSnapshot,
  type ProjectCloneStartInput
} from '@shared/contracts/projectClone'
import { redactUrlCredentials } from '@shared/cloneUrl'
import { parseCloneUrlInput } from '@shared/cloneUrlInput'
import {
  WorkspaceRootNotDirectoryError,
  WorkspaceRootNotExistsError,
  normalizeWorkspaceRoot
} from '../../workspace/workspacePaths'
import { discardCloneDestination, prepareCloneDestination } from './cloneDestination'
import { parseGitCloneProgressLine } from './gitCloneProgress'
import { spawnGitClone, type GitCloneRun, type GitCloneRunner } from './gitCloneRunner'

export interface ProjectCloneTrackerOptions {
  /** Adds the cloned folder through the project service (dedupe, persist, change push). */
  readonly addProject: (workspaceRoot: string) => Promise<AddProjectResult>
  readonly runGitClone?: GitCloneRunner
  /** The environment `git` runs with; defaults to `process.env` at call time. */
  readonly gitEnv?: () => NodeJS.ProcessEnv
  /** Settles once PATH is repaired from the login shell; clones wait for it. */
  readonly gitReady?: Promise<unknown>
  readonly homeDirectory?: string
  readonly now?: () => Date
  readonly createId?: () => string
  /** Progress snapshots are published at most this often (phase changes go out at once). */
  readonly progressThrottleMs?: number
  /** How long a done clone stays listed so late subscribers see the outcome. */
  readonly doneRetentionMs?: number
  readonly discardRetryDelayMs?: number
}

export interface ProjectCloneTracker {
  /**
   * Validates the URL and destination and starts the clone in the background.
   * Rejects before cloning when either is unusable, so the caller can report
   * it inline.
   */
  start(input: ProjectCloneStartInput): Promise<ProjectCloneSnapshot>
  /** Ends a running clone and removes its partial checkout; `false` when not running. */
  cancel(cloneId: string): Promise<boolean>
  /** Re-runs a failed or cancelled clone with the same request; `false` otherwise. */
  retry(cloneId: string): Promise<boolean>
  /** Forgets a clone that is not running; `false` otherwise. */
  dismiss(cloneId: string): boolean
  list(): ProjectCloneSnapshot[]
  /** Called with every tracked clone after each change; returns the unsubscribe function. */
  subscribe(listener: (clones: ProjectCloneSnapshot[]) => void): () => void
  /** Resolves when the clone's current run has finished. */
  whenSettled(cloneId: string): Promise<void>
  /** Ends every running clone (app quit). */
  dispose(): void
}

const CLONE_ENV = {
  // `--progress` forces the transfer counters through the pipe; the delay env
  // makes the checkout counter start immediately. No tty means a credential
  // prompt would hang forever, so tell git to fail instead. English output
  // keeps the progress parser working.
  GIT_PROGRESS_DELAY: '0',
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C'
} satisfies NodeJS.ProcessEnv

const STDERR_TAIL_LINES = 4
const CLONE_FAILED = 'The repository could not be cloned.'
const GIT_MISSING = 'Git is not installed. Install Git and try again.'

interface TrackedClone {
  snapshot: ProjectCloneSnapshot
  /** What git is given; may carry credentials and never leaves the main process. */
  readonly cloneUrl: string
  readonly parentDirectory: string
  readonly directoryName: string
  existedBefore: boolean
  run: GitCloneRun | null
  cancelRequested: boolean
  /** Git finished; only adding the project is left (a retry skips the clone). */
  cloned: boolean
  /** A start/retry/cancel step is in flight. */
  busy: boolean
  settled: Promise<void>
}

function clampText(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`
}

function errorCode(cause: unknown): string | undefined {
  return (cause as NodeJS.ErrnoException | undefined)?.code
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message.trim().length > 0 ? cause.message : String(cause)
}

export function createProjectCloneTracker(
  options: ProjectCloneTrackerOptions
): ProjectCloneTracker {
  const runGitClone = options.runGitClone ?? spawnGitClone
  const now = options.now ?? (() => new Date())
  const createId = options.createId ?? randomUUID
  const throttleMs = options.progressThrottleMs ?? 100
  const doneRetentionMs = options.doneRetentionMs ?? 30_000
  const clones = new Map<string, TrackedClone>()
  const listeners = new Set<(clones: ProjectCloneSnapshot[]) => void>()
  const retentionTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Destinations being validated by a `start` that has not registered yet. */
  const claimedDestinations = new Set<string>()
  let sequence = 0
  let publishTimer: ReturnType<typeof setTimeout> | null = null

  const list = (): ProjectCloneSnapshot[] =>
    Array.from(clones.values(), (tracked) => tracked.snapshot)

  const publishNow = (): void => {
    if (publishTimer !== null) {
      clearTimeout(publishTimer)
      publishTimer = null
    }
    const snapshots = list()
    for (const listener of listeners) listener(snapshots)
  }

  const schedulePublish = (): void => {
    if (throttleMs <= 0) {
      publishNow()
      return
    }
    publishTimer ??= setTimeout(publishNow, throttleMs)
  }

  const update = (tracked: TrackedClone, patch: Partial<ProjectCloneSnapshot>): void => {
    tracked.snapshot = { ...tracked.snapshot, ...patch, sequence: ++sequence }
  }

  const clearRetention = (cloneId: string): void => {
    const timer = retentionTimers.get(cloneId)
    if (timer !== undefined) clearTimeout(timer)
    retentionTimers.delete(cloneId)
  }

  const finish = (
    tracked: TrackedClone,
    phase: Exclude<ProjectClonePhase, 'running'>,
    patch: { readonly error?: string; readonly projectId?: string } = {}
  ): void => {
    tracked.run = null
    update(tracked, {
      phase,
      endedAt: now().toISOString(),
      percent: phase === 'done' ? 100 : tracked.snapshot.percent,
      error:
        patch.error === undefined ? null : clampText(patch.error, PROJECT_CLONE_ERROR_MAX_LENGTH),
      ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {})
    })
    publishNow()
    if (phase === 'done') {
      const { cloneId } = tracked.snapshot
      clearRetention(cloneId)
      const timer = setTimeout(() => {
        retentionTimers.delete(cloneId)
        if (clones.get(cloneId)?.snapshot.phase !== 'done') return
        clones.delete(cloneId)
        publishNow()
      }, doneRetentionMs)
      timer.unref?.()
      retentionTimers.set(cloneId, timer)
    }
  }

  const addClonedProject = async (tracked: TrackedClone): Promise<void> => {
    try {
      const { project } = await options.addProject(tracked.snapshot.destinationPath)
      finish(tracked, 'done', { projectId: project.id })
    } catch (cause) {
      finish(tracked, 'failed', {
        error: `Cloned into ${tracked.snapshot.destinationPath}, but it could not be added as a project: ${errorMessage(cause)}`
      })
    }
  }

  const discard = (tracked: TrackedClone): Promise<unknown> =>
    discardCloneDestination(tracked.snapshot.destinationPath, {
      existedBefore: tracked.existedBefore,
      ...(options.discardRetryDelayMs !== undefined
        ? { retryDelayMs: options.discardRetryDelayMs }
        : {})
    })

  /** Why the spawn failed: a missing `git`, or the parent folder vanished (also `ENOENT`). */
  const describeSpawnFailure = async (tracked: TrackedClone, cause: unknown): Promise<string> => {
    if (errorCode(cause) !== 'ENOENT') return errorMessage(cause)
    const parentExists = await stat(tracked.parentDirectory).then(
      (stats) => stats.isDirectory(),
      () => false
    )
    return parentExists ? GIT_MISSING : `Folder does not exist: ${tracked.parentDirectory}`
  }

  /** One git run, from spawn to the recorded outcome. */
  const runClone = async (tracked: TrackedClone): Promise<void> => {
    await Promise.resolve(options.gitReady).catch(() => undefined)
    if (tracked.cancelRequested) {
      await discard(tracked)
      finish(tracked, 'cancelled')
      return
    }

    // Git interleaves progress redraws with its real messages on stderr. The
    // last non-progress lines explain a failure ("Repository not found",
    // "Permission denied"), so they are kept for the error.
    const stderrTail: string[] = []
    const onStderrLine = (line: string): void => {
      if (tracked.snapshot.phase !== 'running') return
      const parsed = parseGitCloneProgressLine(line)
      if (parsed) {
        const detail =
          parsed.detail === null ? null : clampText(parsed.detail, PROJECT_CLONE_DETAIL_MAX_LENGTH)
        const { stage, percent } = tracked.snapshot
        if (
          stage === parsed.stage &&
          percent === parsed.percent &&
          tracked.snapshot.detail === detail
        ) {
          return
        }
        update(tracked, { stage: parsed.stage, percent: parsed.percent, detail })
        schedulePublish()
        return
      }
      const trimmed = line.trim()
      if (trimmed.length === 0 || trimmed.startsWith('Cloning into')) return
      // Git echoes the remote in some failures; the tail becomes user-facing text.
      stderrTail.push(redactUrlCredentials(trimmed))
      if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift()
    }

    let exitCode: number | null
    try {
      const run = runGitClone({
        cwd: tracked.parentDirectory,
        args: ['clone', '--progress', '--', tracked.cloneUrl, tracked.directoryName],
        env: { ...(options.gitEnv?.() ?? process.env), ...CLONE_ENV },
        onStderrLine
      })
      tracked.run = run
      exitCode = (await run.exit).code
    } catch (cause) {
      tracked.run = null
      await discard(tracked)
      finish(tracked, 'failed', { error: await describeSpawnFailure(tracked, cause) })
      return
    }

    // Git finished in the window before a cancel landed: keep the checkout.
    if (exitCode === 0) {
      tracked.cloned = true
      await addClonedProject(tracked)
      return
    }
    tracked.run = null
    await discard(tracked)
    if (tracked.cancelRequested) {
      finish(tracked, 'cancelled')
    } else {
      finish(tracked, 'failed', {
        error: stderrTail.length > 0 ? stderrTail.join(' ') : CLONE_FAILED
      })
    }
  }

  const launch = (tracked: TrackedClone, body: () => Promise<void>): void => {
    tracked.settled = body().catch((cause: unknown) => {
      console.error('A clone ended unexpectedly.', cause)
      if (tracked.snapshot.phase === 'running') finish(tracked, 'failed', { error: CLONE_FAILED })
    })
  }

  const resolveParentDirectory = async (parentPath: string): Promise<string> => {
    if (parentPath.trim().length === 0) throw new Error('Choose a folder to clone into.')
    try {
      return await normalizeWorkspaceRoot(parentPath, {
        ...(options.homeDirectory !== undefined ? { homeDirectory: options.homeDirectory } : {})
      })
    } catch (cause) {
      if (cause instanceof WorkspaceRootNotExistsError) {
        throw new Error(`Folder does not exist: ${cause.normalizedWorkspaceRoot}`)
      }
      if (cause instanceof WorkspaceRootNotDirectoryError) {
        throw new Error(`Not a folder: ${cause.normalizedWorkspaceRoot}`)
      }
      throw cause
    }
  }

  const isDestinationTaken = (destinationPath: string): boolean =>
    claimedDestinations.has(destinationPath) ||
    list().some(
      (snapshot) => snapshot.phase === 'running' && snapshot.destinationPath === destinationPath
    )

  return {
    start: async (input) => {
      const parsed = parseCloneUrlInput(input.remoteUrl)
      if (parsed.kind === 'empty') throw new Error('Enter a Git clone URL.')
      if (parsed.kind === 'invalid') throw new Error(parsed.error)
      const parentDirectory = await resolveParentDirectory(input.parentPath)
      const destinationPath = join(parentDirectory, parsed.directoryName)

      // A second start into a destination another clone owns must not race
      // two gits into one directory.
      if (isDestinationTaken(destinationPath)) {
        throw new Error('A clone into this destination is already in progress.')
      }
      claimedDestinations.add(destinationPath)
      let existedBefore: boolean
      try {
        ;({ existedBefore } = await prepareCloneDestination(destinationPath))
      } finally {
        claimedDestinations.delete(destinationPath)
      }

      // A failed or cancelled clone into the same folder is superseded.
      for (const [cloneId, tracked] of clones) {
        if (tracked.snapshot.destinationPath === destinationPath) {
          clearRetention(cloneId)
          clones.delete(cloneId)
        }
      }
      const tracked: TrackedClone = {
        snapshot: {
          cloneId: createId(),
          remoteUrl: parsed.displayUrl,
          destinationPath,
          phase: 'running',
          stage: 'connecting',
          percent: null,
          detail: null,
          error: null,
          projectId: null,
          startedAt: now().toISOString(),
          endedAt: null,
          sequence: ++sequence
        },
        cloneUrl: parsed.remoteUrl,
        parentDirectory,
        directoryName: parsed.directoryName,
        existedBefore,
        run: null,
        cancelRequested: false,
        cloned: false,
        busy: false,
        settled: Promise.resolve()
      }
      clones.set(tracked.snapshot.cloneId, tracked)
      publishNow()
      launch(tracked, () => runClone(tracked))
      return tracked.snapshot
    },

    cancel: async (cloneId) => {
      const tracked = clones.get(cloneId)
      if (!tracked || tracked.snapshot.phase !== 'running' || tracked.cancelRequested) return false
      tracked.cancelRequested = true
      tracked.run?.kill()
      await tracked.settled
      return true
    },

    retry: async (cloneId) => {
      const tracked = clones.get(cloneId)
      const phase = tracked?.snapshot.phase
      if (!tracked || tracked.busy || (phase !== 'failed' && phase !== 'cancelled')) return false
      tracked.busy = true
      try {
        if (!tracked.cloned) {
          const destinationPath = tracked.snapshot.destinationPath
          if (isDestinationTaken(destinationPath)) {
            throw new Error('A clone into this destination is already in progress.')
          }
          // Claim it like start() does, so a new clone cannot slip in while
          // the destination is being prepared.
          claimedDestinations.add(destinationPath)
          try {
            ;({ existedBefore: tracked.existedBefore } =
              await prepareCloneDestination(destinationPath))
          } finally {
            claimedDestinations.delete(destinationPath)
          }
        }
        clearRetention(cloneId)
        tracked.cancelRequested = false
        update(tracked, {
          phase: 'running',
          stage: tracked.cloned ? 'checkout' : 'connecting',
          percent: null,
          detail: null,
          error: null,
          startedAt: now().toISOString(),
          endedAt: null
        })
        publishNow()
        launch(tracked, () => (tracked.cloned ? addClonedProject(tracked) : runClone(tracked)))
        return true
      } finally {
        tracked.busy = false
      }
    },

    dismiss: (cloneId) => {
      const tracked = clones.get(cloneId)
      if (!tracked || tracked.snapshot.phase === 'running') return false
      clearRetention(cloneId)
      clones.delete(cloneId)
      publishNow()
      return true
    },

    list,

    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    whenSettled: async (cloneId) => {
      await clones.get(cloneId)?.settled
    },

    dispose: () => {
      for (const tracked of clones.values()) {
        if (tracked.snapshot.phase !== 'running') continue
        tracked.cancelRequested = true
        tracked.run?.kill()
      }
      for (const timer of retentionTimers.values()) clearTimeout(timer)
      retentionTimers.clear()
      if (publishTimer !== null) clearTimeout(publishTimer)
      publishTimer = null
    }
  }
}
