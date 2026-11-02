/**
 * Counts an untracked file as git would show it added: one addition per
 * line (a last line without a newline counts), or binary with no counts
 * when its first 8000 bytes hold a NUL (git's own heuristic). The file is
 * read as a stream, so a large one never sits in memory whole.
 *
 * A symbolic link is never followed: git shows it as one line (its
 * target), and following it could read outside the project. Anything that
 * is not a regular file or a link, or that vanished since git listed it,
 * is skipped or counted as empty.
 */
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'

import type { LocalChangedFile } from '@shared/contracts/localChanges'

const BINARY_PROBE_BYTES = 8000
const NEWLINE = 0x0a

async function countLines(path: string): Promise<{ lines: number; binary: boolean }> {
  let lines = 0
  let seen = 0
  let last = -1
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    if (seen < BINARY_PROBE_BYTES && chunk.subarray(0, BINARY_PROBE_BYTES - seen).includes(0)) {
      return { lines: 0, binary: true }
    }
    seen += chunk.length
    for (const byte of chunk) if (byte === NEWLINE) lines += 1
    last = chunk[chunk.length - 1] ?? last
  }
  if (seen > 0 && last !== NEWLINE) lines += 1
  return { lines, binary: false }
}

export async function countUntrackedFile(
  root: string,
  path: string
): Promise<LocalChangedFile | null> {
  const added = (additions: number, binary: boolean): LocalChangedFile => ({
    path,
    previousPath: null,
    status: 'added',
    additions,
    deletions: 0,
    binary
  })
  const full = join(root, path)
  try {
    const stats = await lstat(full)
    if (stats.isSymbolicLink()) return added(1, false)
    if (!stats.isFile()) return added(0, false)
    const { lines, binary } = await countLines(full)
    return added(lines, binary)
  } catch {
    // Removed (or unreadable) since git listed it.
    return null
  }
}
