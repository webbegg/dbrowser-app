// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Directory browsing for the add-project folder browser. A typed path is
 * resolved (`~`, absolute, or relative to `cwd`); a trailing separator lists
 * that directory, otherwise its parent is listed and the last segment is a
 * case-insensitive name prefix. Only directories are returned, sorted by
 * name, with dot-directories hidden unless the path ends with a separator or
 * the prefix starts with `.`. A permission error yields an empty listing.
 *
 * The upstream Effect service is rewritten as a plain async function; the
 * platform, home directory and `readdir` are injectable for tests.
 */
import * as nodeFs from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import type {
  FilesystemBrowseEntry,
  FilesystemBrowseInput,
  FilesystemBrowseResult
} from '@shared/contracts/filesystem'
import { isExplicitRelativePath, isWindowsAbsolutePath } from '@shared/path'
import { expandHomePath } from './workspacePaths'

export class WorkspaceEntriesWindowsPathUnsupportedError extends Error {
  readonly _tag = 'WorkspaceEntriesWindowsPathUnsupportedError'
  constructor(
    readonly partialPath: string,
    readonly platform: string,
    readonly cwd?: string
  ) {
    const from = cwd ? ` from '${cwd}'` : ''
    super(`Windows-style workspace path '${partialPath}' is not supported on '${platform}'${from}.`)
    this.name = 'WorkspaceEntriesWindowsPathUnsupportedError'
  }
}

export class WorkspaceEntriesCurrentProjectRequiredError extends Error {
  readonly _tag = 'WorkspaceEntriesCurrentProjectRequiredError'
  constructor(readonly partialPath: string) {
    super(`A current project is required to browse relative workspace path '${partialPath}'.`)
    this.name = 'WorkspaceEntriesCurrentProjectRequiredError'
  }
}

export class WorkspaceEntriesReadDirectoryError extends Error {
  readonly _tag = 'WorkspaceEntriesReadDirectoryError'
  constructor(
    readonly partialPath: string,
    readonly parentPath: string,
    cause: unknown,
    readonly cwd?: string
  ) {
    const from = cwd ? ` from '${cwd}'` : ''
    super(`Failed to read directory '${parentPath}' for '${partialPath}'${from}.`, { cause })
    this.name = 'WorkspaceEntriesReadDirectoryError'
  }
}

export type WorkspaceEntriesBrowseError =
  | WorkspaceEntriesWindowsPathUnsupportedError
  | WorkspaceEntriesCurrentProjectRequiredError
  | WorkspaceEntriesReadDirectoryError

interface DirectoryEntry {
  readonly name: string
  isDirectory(): boolean
}

export interface BrowseWorkspaceEntriesOptions {
  readonly platform?: NodeJS.Platform
  readonly homeDirectory?: string
  readonly readdir?: (path: string) => Promise<ReadonlyArray<DirectoryEntry>>
}

function resolveBrowseTarget(
  input: FilesystemBrowseInput,
  platform: NodeJS.Platform,
  home: string
): string {
  if (platform !== 'win32' && isWindowsAbsolutePath(input.partialPath)) {
    throw new WorkspaceEntriesWindowsPathUnsupportedError(input.partialPath, platform, input.cwd)
  }

  if (!isExplicitRelativePath(input.partialPath)) {
    return resolve(expandHomePath(input.partialPath, home))
  }

  if (!input.cwd) {
    throw new WorkspaceEntriesCurrentProjectRequiredError(input.partialPath)
  }
  return resolve(expandHomePath(input.cwd, home), input.partialPath)
}

const readDirectoryEntries = (path: string): Promise<ReadonlyArray<DirectoryEntry>> =>
  nodeFs.readdir(path, { withFileTypes: true })

export async function browseWorkspaceEntries(
  input: FilesystemBrowseInput,
  options: BrowseWorkspaceEntriesOptions = {}
): Promise<FilesystemBrowseResult> {
  const readdir = options.readdir ?? readDirectoryEntries
  const resolvedInputPath = resolveBrowseTarget(
    input,
    options.platform ?? process.platform,
    options.homeDirectory ?? homedir()
  )
  const endsWithSeparator = /[\\/]$/.test(input.partialPath) || input.partialPath === '~'
  const parentPath = endsWithSeparator ? resolvedInputPath : dirname(resolvedInputPath)
  const prefix = endsWithSeparator ? '' : basename(resolvedInputPath)

  let dirents: ReadonlyArray<DirectoryEntry>
  try {
    dirents = await readdir(parentPath)
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException | undefined)?.code
    if (code === 'EACCES' || code === 'EPERM') {
      dirents = []
    } else {
      throw new WorkspaceEntriesReadDirectoryError(input.partialPath, parentPath, cause, input.cwd)
    }
  }

  const showHidden = endsWithSeparator || prefix.startsWith('.')
  const lowerPrefix = prefix.toLowerCase()
  const entries: FilesystemBrowseEntry[] = []
  for (const dirent of dirents) {
    if (
      dirent.isDirectory() &&
      dirent.name.toLowerCase().startsWith(lowerPrefix) &&
      (showHidden || !dirent.name.startsWith('.'))
    ) {
      entries.push({ name: dirent.name, fullPath: join(parentPath, dirent.name) })
    }
  }

  return {
    parentPath,
    entries: entries.toSorted((left, right) => left.name.localeCompare(right.name))
  }
}
