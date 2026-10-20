/**
 * A project's `.env*` files on disk. Only bare names matching
 * `isEnvFileName` are ever touched, and only directly in the project folder:
 * a name has no separators, so it can never point elsewhere.
 *
 * Symlinks are never followed: listing skips them, reading opens with
 * `O_NOFOLLOW`, and editing refuses anything but a regular file. An edit
 * writes a temporary file next to the original (created exclusively, so a
 * planted link is not followed either) and renames it over the original,
 * keeping its mode; a rename replaces a link instead of writing through it.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { MAX_ENV_FILE_BYTES, MAX_ENV_FILES, isEnvFileName } from '@shared/contracts/projectEnv'
import type { RunCommand } from '../providers/runCommand'

export class EnvFileTooLargeError extends Error {
  readonly code = 'ENV_FILE_TOO_LARGE'
  constructor(name: string) {
    super(`${name} is too large to edit here (over ${MAX_ENV_FILE_BYTES / 1024} KiB).`)
    this.name = 'EnvFileTooLargeError'
  }
}

export class EnvFileNotRegularError extends Error {
  readonly code = 'ENV_FILE_NOT_REGULAR'
  constructor(name: string) {
    super(`${name} is not a regular file (a link or a folder), so dbrowser does not edit it.`)
    this.name = 'EnvFileNotRegularError'
  }
}

/** `O_NOFOLLOW` where the platform has it (not on Windows, which has no such links here). */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0

function requireEnvFileName(name: string): void {
  if (!isEnvFileName(name)) throw new TypeError('Invalid env file name')
}

function isMissing(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

/** The regular `.env*` files directly in `root`, sorted by name. */
export async function listEnvFileNames(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && isEnvFileName(entry.name))
    .map((entry) => entry.name)
    .sort()
    .slice(0, MAX_ENV_FILES)
}

/**
 * The file's text, or `null` when it does not exist. Rejects for a link
 * (`ELOOP`), anything but a regular file, and a file over `MAX_ENV_FILE_BYTES`.
 */
export async function readEnvFile(root: string, name: string): Promise<string | null> {
  requireEnvFileName(name)
  let handle
  try {
    handle = await open(join(root, name), constants.O_RDONLY | NO_FOLLOW)
  } catch (cause) {
    if (isMissing(cause)) return null
    if ((cause as NodeJS.ErrnoException).code === 'ELOOP') throw new EnvFileNotRegularError(name)
    throw cause
  }
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) throw new EnvFileNotRegularError(name)
    if (stats.size > MAX_ENV_FILE_BYTES) throw new EnvFileTooLargeError(name)
    // Read at most one byte past the limit, in case it grew since the stat.
    const buffer = Buffer.alloc(MAX_ENV_FILE_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (bytesRead > MAX_ENV_FILE_BYTES) throw new EnvFileTooLargeError(name)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

/**
 * Replaces the file's text with what `edit` makes of the current one
 * (`null` when the file is missing). `edit` returning `null` writes nothing.
 */
export async function updateEnvFile(
  root: string,
  name: string,
  edit: (current: string | null) => string | null
): Promise<void> {
  requireEnvFileName(name)
  const path = join(root, name)
  let mode: number | undefined
  try {
    const stats = await lstat(path)
    if (!stats.isFile()) throw new EnvFileNotRegularError(name)
    mode = stats.mode & 0o777
  } catch (cause) {
    if (!isMissing(cause)) throw cause
  }
  const next = edit(await readEnvFile(root, name))
  if (next === null) return
  // Not an `.env*` name, so a listing never shows it.
  const tempPath = join(
    root,
    `.dbrowser-${name}-${process.pid}-${randomBytes(6).toString('hex')}.tmp`
  )
  try {
    await writeFile(tempPath, next, { flag: 'wx', ...(mode === undefined ? {} : { mode }) })
    await rename(tempPath, path)
  } catch (cause) {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw cause
  }
}

/**
 * Which of `names` git ignores in `root`: `git check-ignore` prints the
 * ignored ones (exit 0) or none (exit 1). Tracked files are never reported
 * ignored, which is right: a committed file is not protected by a pattern.
 * Every name is `null` (unknown) outside a repository, without git, or when
 * git fails. One short-lived git process per snapshot keeps this simple
 * and exact (nested `.gitignore`s, global excludes, negations) without
 * reimplementing gitignore matching.
 */
export async function checkGitIgnored(
  root: string,
  names: readonly string[],
  deps: {
    readonly runCommand: RunCommand
    readonly env: () => NodeJS.ProcessEnv
    /** Settles once PATH is repaired from the login shell, so `git` is found. */
    readonly ready: Promise<unknown>
  }
): Promise<Map<string, boolean | null>> {
  const unknown = new Map(names.map((name) => [name, null]))
  if (names.length === 0) return unknown
  await deps.ready
  try {
    const result = await deps.runCommand('git', ['check-ignore', '--', ...names], {
      cwd: root,
      env: deps.env(),
      timeoutMs: 5_000
    })
    if (result.code !== 0 && result.code !== 1) return unknown
    const ignored = new Set(result.stdout.split(/\r?\n/).map((line) => line.trim()))
    return new Map(names.map((name) => [name, ignored.has(name)]))
  } catch {
    return unknown
  }
}
