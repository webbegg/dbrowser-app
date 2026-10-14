import { describe, expect, it } from 'vitest'

import { createStderrLineSplitter } from './gitCloneRunner'

describe('createStderrLineSplitter', () => {
  it('treats every carriage-return redraw and newline as its own line', () => {
    const lines: string[] = []
    const splitter = createStderrLineSplitter((line) => lines.push(line))

    splitter.push("Cloning into 'app'...\nReceiving objects:  10% (1/10)\rReceiving obj")
    splitter.push('ects:  20% (2/10)\r\nfatal: early EOF')
    expect(lines).toEqual([
      "Cloning into 'app'...",
      'Receiving objects:  10% (1/10)',
      'Receiving objects:  20% (2/10)'
    ])

    splitter.flush()
    expect(lines.at(-1)).toBe('fatal: early EOF')
  })

  it('hands over an endless line in bounded pieces', () => {
    const lines: string[] = []
    const splitter = createStderrLineSplitter((line) => lines.push(line), 8)
    splitter.push('abcdefghijkl')
    expect(lines).toEqual(['abcdefghijkl'])
    splitter.flush()
    expect(lines).toEqual(['abcdefghijkl'])
  })
})
