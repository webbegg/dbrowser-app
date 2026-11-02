/**
 * Parses `git diff -z --name-status` and `git diff -z --numstat` output and
 * joins them into one entry per changed file. With `-z`, paths are never
 * quoted and every field ends with a NUL, so a listing cut short by the
 * runner's output cap ends in an incomplete field: it is dropped, and so is
 * any record missing a field.
 */
import type { LocalChangedFile, LocalChangeStatus } from '@shared/contracts/localChanges'

export interface NameStatusEntry {
  readonly path: string
  readonly previousPath: string | null
  readonly status: LocalChangeStatus
}

export interface NumstatEntry {
  readonly path: string
  readonly additions: number
  readonly deletions: number
  readonly binary: boolean
}

/** The NUL-terminated fields, without a trailing field that never got its NUL. */
function fields(output: string): string[] {
  const parts = output.split('\0')
  parts.pop()
  return parts
}

function toStatus(letter: string): LocalChangeStatus {
  switch (letter) {
    case 'A':
    case 'C':
      return 'added'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    default:
      // M, T (type change), U (unmerged) and anything newer read as modified.
      return 'modified'
  }
}

export function parseNameStatus(output: string): NameStatusEntry[] {
  const parts = fields(output)
  const entries: NameStatusEntry[] = []
  let index = 0
  while (index < parts.length) {
    const letter = parts[index]?.charAt(0) ?? ''
    const twoPaths = letter === 'R' || letter === 'C'
    const first = parts[index + 1]
    const second = twoPaths ? parts[index + 2] : undefined
    if (first === undefined || (twoPaths && second === undefined)) break
    const status = toStatus(letter)
    entries.push(
      twoPaths && second !== undefined
        ? { path: second, previousPath: status === 'renamed' ? first : null, status }
        : { path: first, previousPath: null, status }
    )
    index += twoPaths ? 3 : 2
  }
  return entries
}

export function parseNumstat(output: string): NumstatEntry[] {
  const parts = fields(output)
  const entries: NumstatEntry[] = []
  let index = 0
  while (index < parts.length) {
    const [added = '', deleted = '', ...rest] = (parts[index] ?? '').split('\t')
    let path = rest.join('\t')
    let consumed = 1
    if (path === '') {
      // A rename: the old and the new path follow as their own fields.
      const next = parts[index + 2]
      if (next === undefined) break
      path = next
      consumed = 3
    }
    const binary = added === '-' && deleted === '-'
    entries.push({
      path,
      additions: binary ? 0 : Number.parseInt(added, 10) || 0,
      deletions: binary ? 0 : Number.parseInt(deleted, 10) || 0,
      binary
    })
    index += consumed
  }
  return entries
}

/** One entry per name-status record, with its counts (0 when numstat has none). */
export function mergeDiffListing(
  nameStatus: readonly NameStatusEntry[],
  numstat: readonly NumstatEntry[]
): LocalChangedFile[] {
  const counts = new Map(numstat.map((entry) => [entry.path, entry]))
  return nameStatus.map((entry) => {
    const count = counts.get(entry.path)
    return {
      path: entry.path,
      previousPath: entry.previousPath,
      status: entry.status,
      additions: count?.additions ?? 0,
      deletions: count?.deletions ?? 0,
      binary: count?.binary ?? false
    }
  })
}
