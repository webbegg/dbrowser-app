// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * A pull request's changes, as files: the unified diff GitHub serves with
 * `application/vnd.github.diff` split into one section per file, and the
 * paged `pulls/{n}/files` answer turned into the same sections (that API
 * returns hunks with no `diff --git` header, so the header is written here).
 * Ported from the upstream files decoder and git patch path quoting as pure
 * functions; the splitting parser is new.
 */
import type {
  PullRequestDiffFile,
  PullRequestDiffFileStatus
} from '@shared/contracts/pullRequestDiff'

const FILE_STATUSES: ReadonlySet<string> = new Set<PullRequestDiffFileStatus>([
  'added',
  'modified',
  'removed',
  'renamed',
  'copied',
  'changed',
  'unchanged'
])
const MAX_PATH_LENGTH = 4096
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu

/** What git escapes by name in a quoted path, and the byte each escape stands for. */
const ESCAPE_BY_CHARACTER = new Map([
  ['"', '\\"'],
  ['\\', '\\\\'],
  ['\u0007', '\\a'],
  ['\b', '\\b'],
  ['\t', '\\t'],
  ['\n', '\\n'],
  ['\v', '\\v'],
  ['\f', '\\f'],
  ['\r', '\\r']
])
const BYTE_BY_ESCAPE: Readonly<Record<string, number>> = {
  '"': 0x22,
  '\\': 0x5c,
  a: 0x07,
  b: 0x08,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b
}

/**
 * A name as a patch header carries it: itself where that is unambiguous, and
 * git's C-style quoted form when it holds a quote, a backslash or a control
 * character. The `a/` or `b/` side prefix belongs inside the quotes.
 */
export function quoteGitPatchPath(path: string): string {
  let body = ''
  let quoting = false
  for (const character of path) {
    const escape = ESCAPE_BY_CHARACTER.get(character)
    if (escape !== undefined) {
      body += escape
      quoting = true
      continue
    }
    const code = character.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f) {
      body += `\\${code.toString(8).padStart(3, '0')}`
      quoting = true
      continue
    }
    body += character
  }
  return quoting ? `"${body}"` : path
}

/** A quoted name's escapes undone; octal escapes are UTF-8 bytes, rejoined before decoding. */
function unquoteGitPatchPath(token: string): string {
  if (!(token.length >= 2 && token.startsWith('"') && token.endsWith('"'))) return token
  const body = token.slice(1, -1)
  const bytes: number[] = []
  const encoder = new TextEncoder()
  let at = 0
  while (at < body.length) {
    const character = body.charAt(at)
    if (character !== '\\') {
      const code = body.codePointAt(at) ?? 0
      const literal = String.fromCodePoint(code)
      bytes.push(...encoder.encode(literal))
      at += literal.length
      continue
    }
    const escaped = body.charAt(at + 1)
    const named = BYTE_BY_ESCAPE[escaped]
    const octal = body.slice(at + 1, at + 4)
    if (named !== undefined) {
      bytes.push(named)
      at += 2
    } else if (/^[0-7]{3}$/u.test(octal)) {
      bytes.push(Number.parseInt(octal, 8))
      at += 4
    } else {
      bytes.push(0x5c)
      at += 1
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/** A `---`/`+++` name: null for `/dev/null`, else without its side prefix or git's trailing tab. */
function sideName(raw: string): string | null {
  const token = raw.startsWith('"') ? raw : raw.replace(/\t+$/u, '')
  if (token === '/dev/null') return null
  return stripSide(unquoteGitPatchPath(token))
}

function stripSide(name: string): string {
  return /^[ab]\//u.test(name) ? name.slice(2) : name
}

/** The two names of a `diff --git a/<old> b/<new>` line, which only splits cleanly when quoted or equal. */
function headerNames(rest: string): { old: string; new: string } | null {
  if (rest.startsWith('"')) {
    // The first name ends at the first quote no backslash escapes.
    let at = 1
    while (at < rest.length && rest.charAt(at) !== '"') at += rest.charAt(at) === '\\' ? 2 : 1
    if (at >= rest.length) return null
    return {
      old: stripSide(unquoteGitPatchPath(rest.slice(0, at + 1))),
      new: stripSide(unquoteGitPatchPath(rest.slice(at + 2)))
    }
  }
  if (rest.endsWith('"')) {
    const open = rest.lastIndexOf(' "')
    if (open < 0) return null
    return {
      old: stripSide(rest.slice(0, open)),
      new: stripSide(unquoteGitPatchPath(rest.slice(open + 1)))
    }
  }
  // `a/<p> b/<p>`: the same name twice, so the line's middle is the split.
  if ((rest.length - 1) % 2 === 0) {
    const half = (rest.length - 1) / 2
    const first = rest.slice(0, half)
    const second = rest.slice(half + 1)
    if (first.slice(2) === second.slice(2) && rest.charAt(half) === ' ') {
      return { old: stripSide(first), new: stripSide(second) }
    }
  }
  const split = rest.indexOf(' b/')
  return split < 0
    ? null
    : { old: stripSide(rest.slice(0, split)), new: stripSide(rest.slice(split + 1)) }
}

/**
 * A copy of a name cut from the diff. A substring can keep the whole string
 * it was cut from alive (V8 slices point into their parent), so a name kept
 * in an answer would hold the entire unified diff in memory.
 */
function detach(name: string): string {
  return ` ${name}`.slice(1)
}

function detachOrNull(name: string | null): string | null {
  return name === null ? null : detach(name)
}

function parseSection(lines: ReadonlyArray<string>): PullRequestDiffFile | null {
  const header = headerNames(lines[0]!.slice('diff --git '.length))
  let oldName: string | null | undefined
  let newName: string | null | undefined
  let renameFrom: string | undefined
  let renameTo: string | undefined
  let copyFrom: string | undefined
  let copyTo: string | undefined
  let added = false
  let removed = false
  let binary = false
  let hunks = false
  let additions = 0
  let deletions = 0
  for (const line of lines.slice(1)) {
    if (hunks) {
      if (line.startsWith('+')) additions += 1
      else if (line.startsWith('-')) deletions += 1
      continue
    }
    if (line.startsWith('@@')) hunks = true
    else if (line.startsWith('--- ')) oldName = sideName(line.slice(4))
    else if (line.startsWith('+++ ')) newName = sideName(line.slice(4))
    else if (line.startsWith('new file mode')) added = true
    else if (line.startsWith('deleted file mode')) removed = true
    else if (line.startsWith('rename from ')) renameFrom = unquoteGitPatchPath(line.slice(12))
    else if (line.startsWith('rename to ')) renameTo = unquoteGitPatchPath(line.slice(10))
    else if (line.startsWith('copy from ')) copyFrom = unquoteGitPatchPath(line.slice(10))
    else if (line.startsWith('copy to ')) copyTo = unquoteGitPatchPath(line.slice(8))
    else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) binary = true
  }
  const found = newName ?? renameTo ?? copyTo ?? oldName ?? header?.new
  if (found === undefined || found === null || found.length === 0) return null
  const path = detach(found)
  const status: PullRequestDiffFileStatus = removed
    ? 'removed'
    : added
      ? 'added'
      : renameFrom !== undefined
        ? 'renamed'
        : copyFrom !== undefined
          ? 'copied'
          : hunks || binary
            ? 'modified'
            : 'changed'
  return {
    path,
    previousPath: detachOrNull(
      status === 'renamed' ? (renameFrom ?? null) : status === 'copied' ? (copyFrom ?? null) : null
    ),
    status,
    additions,
    deletions,
    patch: hunks ? `${lines.join('\n')}\n` : null,
    binary,
    patchMissing: false
  }
}

/**
 * A git unified diff split into its files, each keeping its own section as
 * the patch. Nothing returned refers back to `text`, so it can be dropped.
 */
export function parseUnifiedDiff(text: string): PullRequestDiffFile[] {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const files: PullRequestDiffFile[] = []
  let section: string[] | null = null
  const flush = (): void => {
    if (section === null) return
    const file = parseSection(section)
    if (file !== null) files.push(file)
  }
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flush()
      section = [line]
    } else if (section !== null) {
      section.push(line)
    }
  }
  flush()
  return files
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function toFile(entry: unknown): PullRequestDiffFile | null {
  if (!isRecord(entry)) return null
  const { filename, previous_filename: previous, patch } = entry
  if (typeof filename !== 'string' || filename.length === 0 || filename.length > MAX_PATH_LENGTH) {
    return null
  }
  const raw = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : ''
  const status = (FILE_STATUSES.has(raw) ? raw : 'modified') as PullRequestDiffFileStatus
  const additions = count(entry.additions)
  const deletions = count(entry.deletions)
  const moved = status === 'renamed' || status === 'copied'
  const oldPath =
    moved &&
    typeof previous === 'string' &&
    previous.length > 0 &&
    previous.length <= MAX_PATH_LENGTH
      ? previous
      : filename
  const hunks = typeof patch === 'string' ? patch : ''
  // No hunks: a pure rename or mode change has none to give; otherwise GitHub
  // withheld lines it counted (too large) or the file is binary.
  const withheld = hunks.length === 0 && additions + deletions > 0
  const binary =
    hunks.length === 0 &&
    !withheld &&
    (status === 'added' || status === 'removed' || status === 'modified')
  const header = [
    `diff --git ${quoteGitPatchPath(`a/${oldPath}`)} ${quoteGitPatchPath(`b/${filename}`)}`,
    // The files API reports no file mode, so the ordinary one stands in.
    ...(status === 'added' ? ['new file mode 100644'] : []),
    ...(status === 'removed' ? ['deleted file mode 100644'] : []),
    ...(moved
      ? [
          `${status === 'renamed' ? 'rename' : 'copy'} from ${quoteGitPatchPath(oldPath)}`,
          `${status === 'renamed' ? 'rename' : 'copy'} to ${quoteGitPatchPath(filename)}`
        ]
      : []),
    `--- ${status === 'added' ? '/dev/null' : quoteGitPatchPath(`a/${oldPath}`)}`,
    `+++ ${status === 'removed' ? '/dev/null' : quoteGitPatchPath(`b/${filename}`)}`
  ].join('\n')
  return {
    path: filename,
    previousPath: moved && oldPath !== filename ? oldPath : null,
    status,
    additions,
    deletions,
    patch: hunks.length === 0 ? null : `${header}\n${hunks.replace(/\n?$/u, '\n')}`,
    binary,
    patchMissing: withheld
  }
}

/**
 * One page of `pulls/{n}/files`. `rawCount` is every entry GitHub returned,
 * counted before decoding, so the caller pages on even when some are refused.
 * Null when the body is not a JSON list.
 */
export function decodePullRequestFilesPage(
  body: string
): { readonly files: PullRequestDiffFile[]; readonly rawCount: number } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const files = parsed.flatMap((entry) => {
    const file = toFile(entry)
    return file === null ? [] : [file]
  })
  return { files, rawCount: parsed.length }
}

/** The head and base commits and the changed file count from `GET pulls/{n}`; null where absent. */
export function decodePullRequestRefs(body: string): {
  readonly headSha: string | null
  readonly baseSha: string | null
  readonly changedFiles: number | null
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    parsed = null
  }
  const record = isRecord(parsed) ? parsed : {}
  const sha = (side: unknown): string | null => {
    const value = isRecord(side) ? side.sha : undefined
    return typeof value === 'string' && SHA.test(value) ? value.toLowerCase() : null
  }
  const changed = record.changed_files
  return {
    headSha: sha(record.head),
    baseSha: sha(record.base),
    changedFiles:
      typeof changed === 'number' && Number.isSafeInteger(changed) && changed >= 0 ? changed : null
  }
}
