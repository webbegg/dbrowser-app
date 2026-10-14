// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Workspace root normalization and validation: expand `~`, resolve to an
 * absolute path, and require a directory. With `createIfMissing` a missing
 * root is created first (`mkdir -p`), which is how adding a typed path that
 * does not exist yet works. No git or package.json check is made.
 *
 * The upstream Effect service is rewritten as plain async functions; the
 * file system and home directory are injectable for tests.
 */
import * as nodeFs from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * Expand a leading `~` (or `~/…`, `~\…`) to `home`. Spawned processes and
 * `fs` calls get no shell expansion. Returns other input unchanged and does
 * not handle `~user`.
 */
export function expandHomePath(value: string, home: string): string {
  if (!value) return value
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return join(home, value.slice(2))
  }
  return value
}

export class WorkspaceRootNotExistsError extends Error {
  readonly _tag = 'WorkspaceRootNotExistsError'
  constructor(
    readonly workspaceRoot: string,
    readonly normalizedWorkspaceRoot: string
  ) {
    super(`Workspace root does not exist: ${normalizedWorkspaceRoot}`)
    this.name = 'WorkspaceRootNotExistsError'
  }
}

export class WorkspaceRootCreateFailedError extends Error {
  readonly _tag = 'WorkspaceRootCreateFailedError'
  constructor(
    readonly workspaceRoot: string,
    readonly normalizedWorkspaceRoot: string,
    cause: unknown
  ) {
    super(`Failed to create workspace root: ${normalizedWorkspaceRoot}`, { cause })
    this.name = 'WorkspaceRootCreateFailedError'
  }
}

export class WorkspaceRootStatFailedError extends Error {
  readonly _tag = 'WorkspaceRootStatFailedError'
  constructor(
    readonly workspaceRoot: string,
    readonly normalizedWorkspaceRoot: string,
    readonly phase: 'validate-existing' | 'verify-created',
    cause: unknown
  ) {
    super(`Failed to stat workspace root '${normalizedWorkspaceRoot}' during '${phase}'.`, {
      cause
    })
    this.name = 'WorkspaceRootStatFailedError'
  }
}

export class WorkspaceRootNotDirectoryError extends Error {
  readonly _tag = 'WorkspaceRootNotDirectoryError'
  constructor(
    readonly workspaceRoot: string,
    readonly normalizedWorkspaceRoot: string
  ) {
    super(`Workspace root is not a directory: ${normalizedWorkspaceRoot}`)
    this.name = 'WorkspaceRootNotDirectoryError'
  }
}

export type WorkspacePathsError =
  | WorkspaceRootNotExistsError
  | WorkspaceRootCreateFailedError
  | WorkspaceRootStatFailedError
  | WorkspaceRootNotDirectoryError

export interface WorkspacePathsFileSystem {
  stat(path: string): Promise<{ isDirectory(): boolean }>
  mkdir(path: string, options: { recursive: true }): Promise<unknown>
}

export interface NormalizeWorkspaceRootOptions {
  readonly createIfMissing?: boolean
  readonly homeDirectory?: string
  readonly fs?: WorkspacePathsFileSystem
}

function isNotFound(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

/** Normalize a user-provided workspace root and verify it exists as a directory. */
export async function normalizeWorkspaceRoot(
  workspaceRoot: string,
  options: NormalizeWorkspaceRootOptions = {}
): Promise<string> {
  const fs = options.fs ?? nodeFs
  const normalizedWorkspaceRoot = resolve(
    expandHomePath(workspaceRoot.trim(), options.homeDirectory ?? homedir())
  )

  const statWorkspaceRoot = async (
    phase: WorkspaceRootStatFailedError['phase']
  ): Promise<{ isDirectory(): boolean } | null> => {
    try {
      return await fs.stat(normalizedWorkspaceRoot)
    } catch (cause) {
      if (isNotFound(cause)) return null
      throw new WorkspaceRootStatFailedError(workspaceRoot, normalizedWorkspaceRoot, phase, cause)
    }
  }

  let workspaceStat = await statWorkspaceRoot('validate-existing')
  if (!workspaceStat && options.createIfMissing) {
    try {
      await fs.mkdir(normalizedWorkspaceRoot, { recursive: true })
    } catch (cause) {
      throw new WorkspaceRootCreateFailedError(workspaceRoot, normalizedWorkspaceRoot, cause)
    }
    workspaceStat = await statWorkspaceRoot('verify-created')
  }
  if (!workspaceStat) {
    throw new WorkspaceRootNotExistsError(workspaceRoot, normalizedWorkspaceRoot)
  }
  if (!workspaceStat.isDirectory()) {
    throw new WorkspaceRootNotDirectoryError(workspaceRoot, normalizedWorkspaceRoot)
  }
  return normalizedWorkspaceRoot
}
