import { describe, expect, it } from 'vitest'

import { TerminalHistory, sanitizeTerminalOutput } from './terminalHistory'

const ESC = '\u001b'
const BEL = '\u0007'

function history(maxLines = 1_000, maxBytes = 1_000_000): TerminalHistory {
  return new TerminalHistory({ maxLines, maxBytes })
}

describe('TerminalHistory', () => {
  it('returns appended output in order', () => {
    const buffer = history()

    buffer.append('$ ls\r\n')
    buffer.append('README.md\r\n$ ')

    expect(buffer.toString()).toBe('$ ls\r\nREADME.md\r\n$ ')
  })

  it('keeps at most maxLines lines, dropping whole lines from the front', () => {
    const buffer = history(3)

    buffer.append('a\nb\nc\n')
    buffer.append('d\ne')

    expect(buffer.toString()).toBe('c\nd\ne')
  })

  it('counts a trailing newline as the end of the last line', () => {
    const buffer = history(2)

    buffer.append('a\nb\nc\n')

    expect(buffer.toString()).toBe('b\nc\n')
  })

  it('keeps at most maxBytes of UTF-8, dropping whole lines from the front', () => {
    const buffer = history(1_000, 12)

    buffer.append('aaaa\nbbbb\n')
    buffer.append('cccc\n')

    expect(buffer.toString()).toBe('bbbb\ncccc\n')
    expect(buffer.byteLength).toBe(10)
  })

  it('cuts a single line longer than the byte cap on a code point boundary', () => {
    const buffer = history(1_000, 4)

    buffer.append('aa€€')
    expect(buffer.toString()).toBe('€')

    buffer.append('😀')
    expect(buffer.toString()).toBe('😀')
  })

  it('keeps the tail of a too-long last line ending in a newline', () => {
    const buffer = history(1_000, 3)

    buffer.append('abcd\n')

    expect(buffer.toString()).toBe('cd\n')
  })

  it('drops every line before a long last line when the cap needs it', () => {
    const buffer = history(1_000, 6)

    buffer.append('a\nb\n')
    buffer.append('cccccc')

    expect(buffer.toString()).toBe('cccccc')
  })

  it('stores output without terminal queries, so a replay does not answer them again', () => {
    const buffer = history()

    buffer.append(`a${ESC}[6nb${ESC}[c${ESC}]11;?${BEL}${ESC}[31mred${ESC}[0m`)

    expect(buffer.toString()).toBe(`ab${ESC}[31mred${ESC}[0m`)
  })

  it('holds back a sequence split across chunks until it is complete', () => {
    const buffer = history()

    buffer.append(`prompt ${ESC}[`)
    expect(buffer.toString()).toBe('prompt ')
    buffer.append('12;40Rafter')

    expect(buffer.toString()).toBe('prompt after')
  })

  it('drops an unterminated sequence that grows past 64 KiB, then keeps later output', () => {
    const buffer = history()

    buffer.append(`before ${ESC}]0;${'x'.repeat(64 * 1024)}`)
    expect(buffer.toString()).toBe('before ')
    buffer.append('after')

    expect(buffer.toString()).toBe('before after')
  })
})

describe('sanitizeTerminalOutput', () => {
  it('passes plain output through untouched', () => {
    expect(sanitizeTerminalOutput('', 'hello\r\n')).toEqual({
      visibleText: 'hello\r\n',
      pendingControlSequence: ''
    })
  })

  it('strips device, cursor and color queries and their replies', () => {
    const input = [
      `${ESC}[c`,
      `${ESC}[>0;276;0c`,
      `${ESC}[5n`,
      `${ESC}[?6n`,
      `${ESC}[24;80R`,
      `${ESC}[?2026$p`,
      `${ESC}[>q`,
      `${ESC}[?u`,
      `${ESC}]10;?${BEL}`,
      `${ESC}]11;rgb:0000/0000/0000${ESC}\\`,
      `${ESC}]12;?${BEL}`,
      `${ESC}P$qm${ESC}\\`
    ].join('')

    expect(sanitizeTerminalOutput('', input).visibleText).toBe('')
  })

  it('keeps sequences that draw: colors, titles, cursor moves and modes', () => {
    const input = `${ESC}[1;32m${ESC}]0;title${BEL}${ESC}[2J${ESC}[H${ESC}[?25l${ESC}[ q${ESC}[u${ESC}7`

    expect(sanitizeTerminalOutput('', input).visibleText).toBe(input)
  })

  it('returns an incomplete sequence as pending', () => {
    expect(sanitizeTerminalOutput('', `ok${ESC}]11;`)).toEqual({
      visibleText: 'ok',
      pendingControlSequence: `${ESC}]11;`
    })
    expect(sanitizeTerminalOutput(`${ESC}]11;`, `?${BEL}done`)).toEqual({
      visibleText: 'done',
      pendingControlSequence: ''
    })
  })
})
