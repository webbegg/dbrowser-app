/**
 * `.env` files as text that round-trips: parsing keeps every line as it was
 * (comments, blank lines, order, quoting, `export ` prefixes, line breaks,
 * and lines dotenv ignores), so serializing an unedited document gives the
 * same bytes back, and an edit rewrites only the lines of its key.
 *
 * Values are read the way dotenv (which Vite uses) reads them:
 * `KEY=value`, `KEY: value` and `export KEY=value`; single, double and
 * backtick quotes, which may span lines; `\n` and `\r` escapes inside double
 * quotes only; an unquoted value ends at `#` and is trimmed; the last of a
 * repeated key wins. `$VAR` references are kept as written: Vite expands
 * them itself.
 */

export interface EnvFileEntry {
  readonly key: string
  readonly value: string
}

/** One logical line: an entry with a quoted value may span several physical lines. */
interface EnvLine {
  /** The line's text without its final line break (inner line breaks included). */
  readonly text: string
  readonly eol: '' | '\n' | '\r\n'
  readonly entry: ParsedEntry | null
}

interface ParsedEntry {
  readonly key: string
  readonly value: string
  /** Everything before the value: indentation, `export `, the key and the separator. */
  readonly head: string
  /** Everything after the value: spaces and a comment. */
  readonly tail: string
}

export interface EnvDocument {
  readonly lines: readonly EnvLine[]
}

export class EnvValueNotRepresentableError extends Error {
  readonly code = 'ENV_VALUE_NOT_REPRESENTABLE'
  constructor() {
    // Never echoes the value: it may be a secret.
    super('This value cannot be written to a .env file: it mixes every kind of quote.')
    this.name = 'EnvValueNotRepresentableError'
  }
}

/** Indentation (a BOM included, as dotenv's `\s`), `export `, the key and `=` or `: `. */
const ENTRY_HEAD =
  /^([^\S\r\n]*(?:export[^\S\r\n]+)?([\w.-]+)(?:[^\S\r\n]*=[^\S\r\n]*|:[^\S\r\n]+))/
/** What may follow a quoted value on its closing line. */
const QUOTED_TAIL = /^[^\S\r\n]*(?:#.*)?$/
const QUOTES = new Set(["'", '"', '`'])

interface PhysicalLine {
  readonly text: string
  readonly eol: '' | '\n' | '\r\n'
}

function splitPhysicalLines(content: string): PhysicalLine[] {
  const lines: PhysicalLine[] = []
  const breaks = /\r\n|\n/g
  let start = 0
  for (let match = breaks.exec(content); match; match = breaks.exec(content)) {
    lines.push({ text: content.slice(start, match.index), eol: match[0] as '\n' | '\r\n' })
    start = match.index + match[0].length
  }
  if (start < content.length) lines.push({ text: content.slice(start), eol: '' })
  return lines
}

/** The index of the closing `quote` in `text` from `from`, skipping escaped ones; -1 if none. */
function findClosingQuote(text: string, quote: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === '\\' && text[index + 1] === quote) {
      index += 1
      continue
    }
    if (text[index] === quote) return index
  }
  return -1
}

/**
 * A quoted value starting at `lines[index]`, possibly spanning the next
 * lines; `null` when it never closes or garbage follows the closing quote
 * (dotenv then reads the first line as an unquoted value).
 */
function parseQuoted(
  lines: readonly PhysicalLine[],
  index: number,
  head: string,
  key: string
): { line: EnvLine; next: number } | null {
  const first = lines[index]!
  const quote = first.text[head.length]!
  let text = first.text
  let eol = first.eol
  let next = index + 1
  let close = findClosingQuote(text, quote, head.length + 1)
  while (close < 0 && next < lines.length) {
    const scannedFrom = text.length + eol.length
    text = `${text}${eol}${lines[next]!.text}`
    eol = lines[next]!.eol
    next += 1
    close = findClosingQuote(text, quote, scannedFrom)
  }
  if (close < 0) return null
  const tail = text.slice(close + 1)
  if (/[\r\n]/.test(tail) || !QUOTED_TAIL.test(tail)) return null
  let value = text.slice(head.length + 1, close).replace(/\r\n/g, '\n')
  if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r')
  return { line: { text, eol, entry: { key, value, head, tail } }, next }
}

/** An unquoted value ends at `#`; `head` already holds the spaces before it. */
function parseUnquoted(line: PhysicalLine, head: string, key: string): EnvLine {
  const rest = line.text.slice(head.length)
  const hash = rest.indexOf('#')
  const value = (hash < 0 ? rest : rest.slice(0, hash)).trimEnd()
  const entry = { key, value, head, tail: rest.slice(value.length) }
  return { text: line.text, eol: line.eol, entry }
}

export function parseEnvFile(content: string): EnvDocument {
  const physical = splitPhysicalLines(content)
  const lines: EnvLine[] = []
  let index = 0
  while (index < physical.length) {
    const line = physical[index]!
    const match = ENTRY_HEAD.exec(line.text)
    if (!match) {
      lines.push({ text: line.text, eol: line.eol, entry: null })
      index += 1
      continue
    }
    const [, head = '', key = ''] = match
    if (QUOTES.has(line.text[head.length] ?? '')) {
      const quoted = parseQuoted(physical, index, head, key)
      if (quoted) {
        lines.push(quoted.line)
        index = quoted.next
        continue
      }
    }
    lines.push(parseUnquoted(line, head, key))
    index += 1
  }
  return { lines }
}

export function serializeEnvFile(document: EnvDocument): string {
  return document.lines.map((line) => line.text + line.eol).join('')
}

/** Each key once, in the order it first appears, with its last (effective) value. */
export function envFileEntries(document: EnvDocument): EnvFileEntry[] {
  const values = new Map<string, string>()
  for (const { entry } of document.lines) {
    if (!entry) continue
    // Re-inserting would move the key; set keeps its first position.
    values.set(entry.key, entry.value)
  }
  return [...values].map(([key, value]) => ({ key, value }))
}

/**
 * `value` with every CRLF and lone CR turned into LF. dotenv (as Vite uses
 * it) does this to the whole file before parsing, so a carriage return
 * written in any quoting reaches the dev server as a line feed. Edits store
 * that value, so what dbrowser writes, shows and verifies is what Vite reads.
 */
export function normalizeEnvLineBreaks(value: string): string {
  return value.replace(/\r\n?/g, '\n')
}

/**
 * The shortest spelling dotenv reads back as `value`: bare when nothing in it
 * needs quoting, then single quotes (literal, may span lines), then double
 * quotes (newlines as `\n`; only without backslashes, which dotenv would
 * read as escapes), then backticks. Throws `EnvValueNotRepresentableError`
 * when none fits. `value` has LF line breaks only (`normalizeEnvLineBreaks`):
 * dotenv turns a carriage return in any of these spellings into a line feed.
 */
export function encodeEnvValue(value: string): string {
  const bare = !/[\r\n#]/.test(value) && value.trim() === value && !QUOTES.has(value[0] ?? '')
  if (bare) return value
  if (!value.includes("'")) return `'${value}'`
  if (!value.includes('"') && !value.includes('\\')) {
    return `"${value.replace(/\n/g, '\\n')}"`
  }
  if (!value.includes('`')) return `\`${value}\``
  throw new EnvValueNotRepresentableError()
}

/**
 * Sets `key` to `value` by rewriting only its last (effective) line, or
 * appends `KEY=value` when the key is new. `null` removes every line of the
 * key. Other lines are kept byte for byte. Line breaks in `value` are
 * written as LF (`normalizeEnvLineBreaks`), the value Vite reads.
 */
export function setEnvFileValue(
  document: EnvDocument,
  key: string,
  requested: string | null
): EnvDocument {
  const lines = [...document.lines]
  if (requested === null) {
    return { lines: lines.filter((line) => line.entry?.key !== key) }
  }
  const value = normalizeEnvLineBreaks(requested)
  const encoded = encodeEnvValue(value)
  const last = lines.findLastIndex((line) => line.entry?.key === key)
  if (last >= 0) {
    const line = lines[last]!
    const entry = line.entry!
    lines[last] = {
      text: `${entry.head}${encoded}${entry.tail}`,
      eol: line.eol,
      entry: { ...entry, value }
    }
    return { lines }
  }
  const eol = lines.find((line) => line.eol !== '')?.eol ?? '\n'
  const end = lines.at(-1)
  if (end && end.eol === '') lines[lines.length - 1] = { ...end, eol }
  const head = `${key}=`
  lines.push({ text: `${head}${encoded}`, eol, entry: { key, value, head, tail: '' } })
  return { lines }
}
