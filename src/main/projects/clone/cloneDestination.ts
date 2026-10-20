/**
 * The clone destination rules, following the upstream clone service: the
 * destination must be missing (git creates it) or an empty directory, and
 * after a cancelled or failed clone only what git left behind is removed.
 *
 * dbrowser change: a destination the clone created is removed entirely (no
 * project points at it, because the project is only added after a
 * successful clone); one that existed before is emptied and kept. Either way
 * a folder holding files without a `.git` is never touched.
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

export class CloneDestinationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'CloneDestinationError'
  }
}

export interface PreparedCloneDestination {
  readonly destinationPath: string
  /** `false` when git will create the folder; a cancel then removes it again. */
  readonly existedBefore: boolean
}

function errorCode(cause: unknown): string | undefined {
  return (cause as NodeJS.ErrnoException | undefined)?.code
}

/** Rejects with a `CloneDestinationError` unless the destination is missing or an empty directory. */
export async function prepareCloneDestination(
  destinationPath: string
): Promise<PreparedCloneDestination> {
  let isDirectory: boolean
  try {
    isDirectory = (await stat(destinationPath)).isDirectory()
  } catch (cause) {
    if (errorCode(cause) === 'ENOENT') return { destinationPath, existedBefore: false }
    throw new CloneDestinationError(
      `The clone destination could not be inspected: ${destinationPath}`,
      {
        cause
      }
    )
  }
  if (!isDirectory) {
    throw new CloneDestinationError(
      `Destination already exists and is not a directory: ${destinationPath}`
    )
  }
  const entries = await readdir(destinationPath)
  if (entries.length > 0) {
    throw new CloneDestinationError(
      `Destination already exists and is not empty: ${destinationPath}`
    )
  }
  return { destinationPath, existedBefore: true }
}

export type DiscardCloneOutcome = 'removed' | 'emptied' | 'missing' | 'kept'

const DISCARD_ATTEMPTS = 5

async function withRetries(run: () => Promise<void>, delayMs: number): Promise<void> {
  // An interrupted git may still be closing files, so removal retries briefly.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await run()
      return
    } catch (cause) {
      if (attempt >= DISCARD_ATTEMPTS) throw cause
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

/**
 * Removes a partial clone so the destination is as it was before. Never
 * throws: a destination that cannot be read, or that holds files without a
 * `.git` (someone else's), is kept.
 */
export async function discardCloneDestination(
  destinationPath: string,
  options: { readonly existedBefore: boolean; readonly retryDelayMs?: number }
): Promise<DiscardCloneOutcome> {
  let entries: string[]
  try {
    entries = await readdir(destinationPath)
  } catch (cause) {
    return errorCode(cause) === 'ENOENT' ? 'missing' : 'kept'
  }
  if (entries.length > 0 && !entries.includes('.git')) return 'kept'
  const retryDelayMs = options.retryDelayMs ?? 200
  try {
    if (options.existedBefore) {
      await withRetries(async () => {
        const remaining = await readdir(destinationPath)
        await Promise.all(
          remaining.map((entry) =>
            rm(join(destinationPath, entry), { recursive: true, force: true })
          )
        )
      }, retryDelayMs)
      return 'emptied'
    }
    await withRetries(() => rm(destinationPath, { recursive: true, force: true }), retryDelayMs)
    return 'removed'
  } catch (cause) {
    console.warn('Could not remove a partial clone.', cause)
    return 'kept'
  }
}
