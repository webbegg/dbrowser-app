// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The retained output of one terminal session, replayed when a renderer
 * re-attaches. It is bounded by lines and by UTF-8 bytes, evicting whole
 * lines from the front, so a noisy dev server cannot grow it without limit.
 *
 * Output is stored without terminal query/response traffic (device
 * attributes, cursor position reports, color queries and the like): a
 * terminal replaying a stored query answers it again, and the shell then
 * echoes that answer as junk at the prompt. The filter runs as output is
 * appended, keeping an incomplete sequence back until its end arrives, so a
 * replay costs nothing more than joining the chunks.
 *
 * dbrowser changes from upstream: history is memory only (no persistence),
 * a line longer than the byte cap is the only case cut mid-line, and an
 * incomplete sequence that grows past a bound is dropped.
 */

export interface TerminalHistoryLimits {
  /** Most lines kept; a line in progress (no trailing newline) counts as one. */
  readonly maxLines: number
  /** Most UTF-8 bytes kept. */
  readonly maxBytes: number
}

interface HistoryChunk {
  data: string
  bytes: number
  lineBreaks: number
}

/** Small appends are merged into chunks of up to this many characters. */
const MAX_MERGED_CHUNK_LENGTH = 16 * 1024
/** An unterminated sequence longer than this is not a query; it is dropped. */
const MAX_PENDING_SEQUENCE_LENGTH = 64 * 1024

function utf8Length(codePoint: number): number {
  return codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
}

function countLineBreaks(data: string): number {
  let count = 0
  for (let index = data.indexOf('\n'); index !== -1; index = data.indexOf('\n', index + 1)) {
    count += 1
  }
  return count
}

/** The character offset just past the first `bytes` UTF-8 bytes (rounded up to a code point). */
function offsetAfterBytes(data: string, bytes: number): number {
  let offset = 0
  let counted = 0
  while (counted < bytes && offset < data.length) {
    const codePoint = data.codePointAt(offset) ?? 0
    counted += utf8Length(codePoint)
    offset += codePoint > 0xffff ? 2 : 1
  }
  return offset
}

export class TerminalHistory {
  private readonly chunks: HistoryChunk[] = []
  private bytes = 0
  private lineBreaks = 0
  private pendingControlSequence = ''

  constructor(private readonly limits: TerminalHistoryLimits) {}

  /** Retained UTF-8 bytes. */
  get byteLength(): number {
    return this.bytes
  }

  /** Appends raw pty output: queries are dropped, then the limits are applied. */
  append(output: string): void {
    const { visibleText, pendingControlSequence } = sanitizeTerminalOutput(
      this.pendingControlSequence,
      output
    )
    this.pendingControlSequence =
      pendingControlSequence.length > MAX_PENDING_SEQUENCE_LENGTH ? '' : pendingControlSequence
    if (visibleText.length === 0) return
    this.push(visibleText)
    this.trimLines()
    this.trimBytes()
  }

  toString(): string {
    return this.chunks.map((chunk) => chunk.data).join('')
  }

  private push(data: string): void {
    const bytes = Buffer.byteLength(data)
    const lineBreaks = countLineBreaks(data)
    const last = this.chunks.at(-1)
    if (last && last.data.length + data.length <= MAX_MERGED_CHUNK_LENGTH) {
      last.data += data
      last.bytes += bytes
      last.lineBreaks += lineBreaks
    } else {
      this.chunks.push({ data, bytes, lineBreaks })
    }
    this.bytes += bytes
    this.lineBreaks += lineBreaks
  }

  private endsWithLineBreak(): boolean {
    return this.chunks.at(-1)?.data.endsWith('\n') ?? false
  }

  private lineCount(): number {
    if (this.chunks.length === 0) return 0
    return this.lineBreaks + (this.endsWithLineBreak() ? 0 : 1)
  }

  private dropFirstChunk(): void {
    const first = this.chunks.shift()
    if (!first) return
    this.bytes -= first.bytes
    this.lineBreaks -= first.lineBreaks
  }

  /** Drops the first `offset` characters of the first chunk. */
  private cutFirstChunk(offset: number): void {
    const first = this.chunks[0]
    if (!first) return
    if (offset >= first.data.length) {
      this.dropFirstChunk()
      return
    }
    const dropped = first.data.slice(0, offset)
    const bytes = Buffer.byteLength(dropped)
    const lineBreaks = countLineBreaks(dropped)
    first.data = first.data.slice(offset)
    first.bytes -= bytes
    first.lineBreaks -= lineBreaks
    this.bytes -= bytes
    this.lineBreaks -= lineBreaks
  }

  /** Drops everything up to and including the `count`-th line break. */
  private dropLines(count: number): void {
    let remaining = count
    while (remaining > 0 && this.chunks.length > 0) {
      const first = this.chunks[0] as HistoryChunk
      if (first.lineBreaks < remaining) {
        remaining -= first.lineBreaks
        this.dropFirstChunk()
        continue
      }
      let offset = 0
      for (let line = 0; line < remaining; line += 1) {
        offset = first.data.indexOf('\n', offset) + 1
      }
      this.cutFirstChunk(offset)
      remaining = 0
    }
  }

  private trimLines(): void {
    const excess = this.lineCount() - this.limits.maxLines
    if (excess > 0) this.dropLines(excess)
  }

  private trimBytes(): void {
    let excess = this.bytes - this.limits.maxBytes
    if (excess <= 0) return
    let lastDropped = ''
    while (excess > 0 && this.chunks.length > 0) {
      const first = this.chunks[0] as HistoryChunk
      if (first.bytes <= excess) {
        excess -= first.bytes
        lastDropped = first.data.at(-1) ?? ''
        this.dropFirstChunk()
        continue
      }
      const offset = offsetAfterBytes(first.data, excess)
      lastDropped = first.data.slice(0, offset).at(-1) ?? ''
      this.cutFirstChunk(offset)
      excess = 0
    }
    // Round the cut up to the next line start, unless only one (too long)
    // line is left: then its tail is all that fits.
    const completeLinesLeft = this.lineBreaks - (this.endsWithLineBreak() ? 1 : 0)
    if (lastDropped !== '\n' && completeLinesLeft > 0) this.dropLines(1)
  }
}

// --- Query/response filtering (from upstream `sanitizeTerminalHistoryChunk`) ---

function isCsiFinalByte(codePoint: number): boolean {
  return codePoint >= 0x40 && codePoint <= 0x7e
}

function shouldStripCsiSequence(body: string, finalByte: string): boolean {
  // Device status reports and their replies (DSR, CPR).
  if (finalByte === 'n') return true
  if (finalByte === 'R' && /^[0-9;?]*$/.test(body)) return true
  // Device attributes queries and replies (DA1/DA2/DA3).
  if (finalByte === 'c' && /^[>0-9;?]*$/.test(body)) return true
  // DECRQM mode queries (…$p) and DECRPM replies (…$y). The `$` guard keeps
  // setters like DECSTR (!p) and DECSCL ("p) intact.
  if ((finalByte === 'p' || finalByte === 'y') && /^[0-9;?]*\$$/.test(body)) return true
  // XTVERSION query (>q). DECSCUSR (space-intermediate q) stays.
  if (finalByte === 'q' && /^>[0-9;]*$/.test(body)) return true
  // Kitty keyboard protocol query/reply (?u). Restore-cursor (bare u) stays.
  if (finalByte === 'u' && body.startsWith('?')) return true
  return false
}

// DECRQSS ($q) and XTGETTCAP (+q) queries plus their replies ([01]$r / [01]+r).
function shouldStripDcsSequence(content: string): boolean {
  return /^[01]?[$+][qr]/.test(content)
}

// OSC 10/11/12 foreground, background and cursor color queries and replies.
function shouldStripOscSequence(content: string): boolean {
  return /^(10|11|12);(?:\?|rgb:)/.test(content)
}

function stripStringTerminator(value: string): string {
  if (value.endsWith('\u001b\\')) return value.slice(0, -2)
  const lastCharacter = value.at(-1)
  if (lastCharacter === '\u0007' || lastCharacter === '\u009c') return value.slice(0, -1)
  return value
}

function findStringTerminatorIndex(input: string, start: number): number | null {
  for (let index = start; index < input.length; index += 1) {
    const codePoint = input.charCodeAt(index)
    if (codePoint === 0x07 || codePoint === 0x9c) return index + 1
    if (codePoint === 0x1b && input.charCodeAt(index + 1) === 0x5c) return index + 2
  }
  return null
}

function isEscapeIntermediateByte(codePoint: number): boolean {
  return codePoint >= 0x20 && codePoint <= 0x2f
}

function isEscapeFinalByte(codePoint: number): boolean {
  return codePoint >= 0x30 && codePoint <= 0x7e
}

function findEscapeSequenceEndIndex(input: string, start: number): number | null {
  let cursor = start
  while (cursor < input.length && isEscapeIntermediateByte(input.charCodeAt(cursor))) {
    cursor += 1
  }
  if (cursor >= input.length) return null
  return isEscapeFinalByte(input.charCodeAt(cursor)) ? cursor + 1 : start + 1
}

// eslint-disable-next-line no-control-regex -- Terminal sequence introducers must reach the parser.
const SEQUENCE_START = /[\u001b\u0090\u009b\u009d\u009e\u009f]/

function isSequenceIntroducer(codePoint: number): boolean {
  return (
    codePoint === 0x1b ||
    codePoint === 0x90 ||
    codePoint === 0x9b ||
    codePoint === 0x9d ||
    codePoint === 0x9e ||
    codePoint === 0x9f
  )
}

export interface SanitizedTerminalOutput {
  /** Output to keep. */
  readonly visibleText: string
  /** An incomplete sequence at the end, to prepend to the next chunk. */
  readonly pendingControlSequence: string
}

/**
 * Removes query/response sequences from `data`, continuing the incomplete
 * sequence `pendingControlSequence` left by the previous chunk.
 */
export function sanitizeTerminalOutput(
  pendingControlSequence: string,
  data: string
): SanitizedTerminalOutput {
  // Plain output has nothing to filter. A pending sequence still needs the
  // parser even when this chunk only holds its final bytes.
  if (pendingControlSequence.length === 0 && !SEQUENCE_START.test(data)) {
    return { visibleText: data, pendingControlSequence: '' }
  }

  const input = `${pendingControlSequence}${data}`
  let visibleText = ''
  let index = 0

  /** Handles a CSI whose body starts at `bodyStart`; `false` when it is incomplete. */
  const consumeCsi = (bodyStart: number): boolean => {
    let cursor = bodyStart
    while (cursor < input.length) {
      if (isCsiFinalByte(input.charCodeAt(cursor))) {
        const body = input.slice(bodyStart, cursor)
        if (!shouldStripCsiSequence(body, input[cursor] ?? '')) {
          visibleText += input.slice(index, cursor + 1)
        }
        index = cursor + 1
        return true
      }
      cursor += 1
    }
    return false
  }

  /** Handles an OSC/DCS/SOS/PM/APC string; `false` when it is incomplete. */
  const consumeString = (contentStart: number, kind: 'osc' | 'dcs' | 'other'): boolean => {
    const terminatorIndex = findStringTerminatorIndex(input, contentStart)
    if (terminatorIndex === null) return false
    const content = stripStringTerminator(input.slice(contentStart, terminatorIndex))
    const strip =
      (kind === 'osc' && shouldStripOscSequence(content)) ||
      (kind === 'dcs' && shouldStripDcsSequence(content))
    if (!strip) visibleText += input.slice(index, terminatorIndex)
    index = terminatorIndex
    return true
  }

  const pending = (): SanitizedTerminalOutput => ({
    visibleText,
    pendingControlSequence: input.slice(index)
  })

  while (index < input.length) {
    const codePoint = input.charCodeAt(index)

    if (codePoint === 0x1b) {
      const next = input.charCodeAt(index + 1)
      if (Number.isNaN(next)) return pending()
      if (next === 0x5b) {
        if (!consumeCsi(index + 2)) return pending()
        continue
      }
      if (next === 0x5d || next === 0x50 || next === 0x5e || next === 0x5f) {
        const kind = next === 0x5d ? 'osc' : next === 0x50 ? 'dcs' : 'other'
        if (!consumeString(index + 2, kind)) return pending()
        continue
      }
      const end = findEscapeSequenceEndIndex(input, index + 1)
      if (end === null) return pending()
      visibleText += input.slice(index, end)
      index = end
      continue
    }

    // 8-bit C1 introducers.
    if (codePoint === 0x9b) {
      if (!consumeCsi(index + 1)) return pending()
      continue
    }
    if (codePoint === 0x9d || codePoint === 0x90 || codePoint === 0x9e || codePoint === 0x9f) {
      const kind = codePoint === 0x9d ? 'osc' : codePoint === 0x90 ? 'dcs' : 'other'
      if (!consumeString(index + 1, kind)) return pending()
      continue
    }

    // Plain text up to the next introducer.
    let end = index + 1
    while (end < input.length && !isSequenceIntroducer(input.charCodeAt(end))) end += 1
    visibleText += input.slice(index, end)
    index = end
  }

  return { visibleText, pendingControlSequence: '' }
}
