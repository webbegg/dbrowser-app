/**
 * Reads one file of a project for the All files tab, read only, and never
 * outside the project's folder.
 *
 * The renderer's path is checked twice. First by its spelling: an absolute
 * path or a `..` segment (with either slash) is refused outright. Then
 * against the disk: the project's folder and the file both go through
 * `realpath`, so a symbolic link anywhere on the way (the file itself or a
 * folder above it) is followed to where it really leads, and a target
 * outside the folder is refused. A link that stays inside is fine.
 *
 * The file is opened without following a final link and checked again once
 * it is open: its real path must still be the one approved, and the open
 * file must be that same file on disk. So swapping a folder for a link
 * between the check and the open cannot slip a file from outside through.
 *
 * Files over `MAX_PROJECT_FILE_BYTES` are not read; a NUL byte in the first
 * 8000 bytes (git's heuristic) marks a file binary, and its bytes are not
 * sent.
 */
import { constants, type Stats } from 'node:fs'
import { open, realpath, stat, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join, relative, sep, win32 } from 'node:path'

import {
  MAX_PROJECT_FILE_BYTES,
  type ProjectFileContent,
  type ProjectFileError,
  type ProjectFileResponse
} from '@shared/contracts/projectFiles'

const BINARY_PROBE_BYTES = 8000

class ReadRefusal extends Error {
  constructor(readonly error: ProjectFileError) {
    super(error.message)
  }
}

function refuse(kind: ProjectFileError['kind'], message: string): never {
  throw new ReadRefusal({ kind, message })
}

const OUTSIDE = 'The path leads outside the project folder.'

/** Absolute paths and `..` segments, judged by spelling alone. */
function checkSpelling(path: string): void {
  if (isAbsolute(path) || win32.isAbsolute(path)) refuse('outside_workspace', OUTSIDE)
  if (path.split(/[\\/]/).includes('..')) refuse('outside_workspace', OUTSIDE)
}

/** Whether `target` is `root` or sits under it; both are real paths. */
function isWithin(root: string, target: string): boolean {
  const between = relative(root, target)
  return (
    between === '' || (!isAbsolute(between) && between !== '..' && !between.startsWith(`..${sep}`))
  )
}

async function resolveReal(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') refuse('not_found', 'The file does not exist.')
    throw cause
  }
}

function sameFile(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino
}

async function readContent(file: FileHandle, size: number): Promise<ProjectFileContent> {
  if (size > MAX_PROJECT_FILE_BYTES) return { kind: 'too_large', limit: MAX_PROJECT_FILE_BYTES }
  // One byte past the limit tells a file that grew since `stat` from one that did not.
  const buffer = Buffer.alloc(MAX_PROJECT_FILE_BYTES + 1)
  let length = 0
  while (length < buffer.length) {
    const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
    if (bytesRead === 0) break
    length += bytesRead
  }
  if (length > MAX_PROJECT_FILE_BYTES) return { kind: 'too_large', limit: MAX_PROJECT_FILE_BYTES }
  const bytes = buffer.subarray(0, length)
  if (bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { kind: 'binary' }
  return { kind: 'text', text: bytes.toString('utf8') }
}

export async function readProjectFile(
  root: string,
  path: string,
  now: () => Date
): Promise<ProjectFileResponse> {
  try {
    checkSpelling(path)
    const realRoot = await resolveReal(root)
    const requested = join(realRoot, path)
    const realTarget = await resolveReal(requested)
    if (!isWithin(realRoot, realTarget)) refuse('outside_workspace', OUTSIDE)

    // O_NOFOLLOW is missing on Windows; the checks after the open still hold there.
    // O_NONBLOCK keeps a named pipe from blocking the open until a writer appears;
    // the isFile() check below then refuses it. It changes nothing for regular files.
    const file = await open(
      realTarget,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    )
    try {
      const opened = await file.stat()
      const [againReal, againStats] = await Promise.all([resolveReal(requested), stat(realTarget)])
      if (againReal !== realTarget || !sameFile(opened, againStats)) {
        refuse('outside_workspace', 'The file changed while it was opened; it was not read.')
      }
      if (!opened.isFile()) refuse('not_a_file', 'Only regular files can be shown.')
      const content = await readContent(file, opened.size)
      return { ok: true, path, size: opened.size, content, fetchedAt: now().toISOString() }
    } finally {
      await file.close()
    }
  } catch (cause) {
    if (cause instanceof ReadRefusal) return { ok: false, error: cause.error }
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ELOOP')
      return { ok: false, error: { kind: 'outside_workspace', message: OUTSIDE } }
    if (code === 'EISDIR') {
      return {
        ok: false,
        error: { kind: 'not_a_file', message: 'Only regular files can be shown.' }
      }
    }
    // Raw errno messages carry absolute paths; the renderer gets a generic message.
    return { ok: false, error: { kind: 'failed', message: 'Could not read the file.' } }
  }
}
