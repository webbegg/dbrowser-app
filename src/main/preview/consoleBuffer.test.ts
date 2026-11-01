import { describe, expect, it } from 'vitest'

import { createConsoleBuffer, type ConsoleMessageInput } from './consoleBuffer'

function message(text: string, level: ConsoleMessageInput['level'] = 'info'): ConsoleMessageInput {
  return { level, text, source: 'http://127.0.0.1:5173/app.js', line: 3, timestamp: 1_000 }
}

describe('createConsoleBuffer', () => {
  it('numbers entries and reads them oldest first after a cursor', () => {
    const buffer = createConsoleBuffer({ capacity: 10 })
    buffer.push(message('one'))
    buffer.push(message('two', 'warning'))
    buffer.push(message('three', 'error'))

    const all = buffer.read({})
    expect(all.entries.map((entry) => [entry.seq, entry.level, entry.text])).toEqual([
      [1, 'info', 'one'],
      [2, 'warning', 'two'],
      [3, 'error', 'three']
    ])
    expect(all).toMatchObject({ cursor: 3, dropped: 0, more: false })
    expect(all.entries[0]).toEqual({
      seq: 1,
      level: 'info',
      text: 'one',
      source: 'http://127.0.0.1:5173/app.js',
      line: 3,
      timestamp: 1_000
    })

    expect(buffer.read({ since: 2 }).entries.map((entry) => entry.text)).toEqual(['three'])
    expect(buffer.read({ since: 3 })).toMatchObject({ entries: [], cursor: 3, more: false })
  })

  it('pages with a limit and says when more entries wait', () => {
    const buffer = createConsoleBuffer({ capacity: 10 })
    for (const text of ['a', 'b', 'c', 'd', 'e']) buffer.push(message(text))
    const first = buffer.read({ limit: 2 })
    expect(first.entries.map((entry) => entry.text)).toEqual(['a', 'b'])
    expect(first).toMatchObject({ cursor: 2, more: true })
    const second = buffer.read({ since: first.cursor, limit: 2 })
    expect(second.entries.map((entry) => entry.text)).toEqual(['c', 'd'])
    const last = buffer.read({ since: second.cursor, limit: 2 })
    expect(last.entries.map((entry) => entry.text)).toEqual(['e'])
    expect(last).toMatchObject({ cursor: 5, more: false })
  })

  it('filters by minimum level and moves the cursor past skipped entries', () => {
    const buffer = createConsoleBuffer({ capacity: 10 })
    buffer.push(message('debug', 'debug'))
    buffer.push(message('warn', 'warning'))
    buffer.push(message('info', 'info'))
    buffer.push(message('error', 'error'))
    buffer.push(message('late info', 'info'))
    const read = buffer.read({ level: 'warning' })
    expect(read.entries.map((entry) => entry.text)).toEqual(['warn', 'error'])
    expect(read.cursor).toBe(5)
    expect(buffer.read({ level: 'debug' }).entries).toHaveLength(5)
  })

  it('drops the oldest entries past its capacity and counts what a cursor missed', () => {
    const buffer = createConsoleBuffer({ capacity: 3 })
    for (const text of ['1', '2', '3', '4', '5']) buffer.push(message(text))
    const read = buffer.read({})
    expect(read.entries.map((entry) => entry.seq)).toEqual([3, 4, 5])
    expect(read.dropped).toBe(2)
    expect(buffer.read({ since: 1 }).dropped).toBe(1)
    expect(buffer.read({ since: 2 }).dropped).toBe(0)
    expect(buffer.read({ since: 4 }).dropped).toBe(0)
  })

  it('clears without counting cleared entries as dropped, and keeps numbering', () => {
    const buffer = createConsoleBuffer({ capacity: 3 })
    for (const text of ['1', '2', '3', '4']) buffer.push(message(text))
    buffer.clear()
    expect(buffer.read({})).toMatchObject({ entries: [], cursor: 4, dropped: 0 })
    buffer.push(message('5'))
    const read = buffer.read({})
    expect(read.entries.map((entry) => entry.seq)).toEqual([5])
    expect(read.dropped).toBe(0)
    for (const text of ['6', '7', '8']) buffer.push(message(text))
    expect(buffer.read({}).dropped).toBe(1)
  })

  it('clears only up to a sequence number, keeping newer entries', () => {
    const buffer = createConsoleBuffer({ capacity: 10 })
    for (const text of ['1', '2', '3', '4']) buffer.push(message(text))
    expect(buffer.clear({ through: 2 })).toBe(2)
    expect(buffer.read({}).entries.map((entry) => entry.seq)).toEqual([3, 4])
    expect(buffer.read({}).dropped).toBe(0)
    expect(buffer.clear({ through: 2 })).toBe(0)
  })

  it('clears only entries at or above a level, keeping the ones a filtered read skipped', () => {
    const buffer = createConsoleBuffer({ capacity: 10 })
    buffer.push(message('noise', 'debug'))
    buffer.push(message('bad', 'error'))
    buffer.push(message('careful', 'warning'))
    buffer.push(message('worse', 'error'))
    const errors = buffer.read({ level: 'error' })
    expect(buffer.clear({ through: errors.cursor, level: 'error' })).toBe(2)
    expect(buffer.read({}).entries.map((entry) => entry.text)).toEqual(['noise', 'careful'])
  })

  it('counts drops exactly around partial clears', () => {
    const buffer = createConsoleBuffer({ capacity: 2 })
    buffer.push(message('1', 'debug'))
    buffer.push(message('2', 'error'))
    buffer.clear({ through: 2, level: 'error' })
    for (const text of ['3', '4']) buffer.push(message(text))
    // 1 was dropped (it was kept by the clear), 2 was cleared.
    expect(buffer.read({}).entries.map((entry) => entry.seq)).toEqual([3, 4])
    expect(buffer.read({}).dropped).toBe(1)
    // Clearing every level through 4 also forgets that 1 was dropped.
    buffer.clear({ through: 4 })
    for (const text of ['5', '6', '7']) buffer.push(message(text))
    expect(buffer.read({}).dropped).toBe(1)
    expect(buffer.read({ since: 1 }).dropped).toBe(1)
    expect(buffer.read({ since: 5 }).dropped).toBe(0)
  })

  it('counts only the dropped entries at or above the level when asked', () => {
    const buffer = createConsoleBuffer({ capacity: 2 })
    // 1 info, 2 error, 3 info, 4 warning, 5 debug, 6 error, 7 error
    for (const level of ['info', 'error', 'info', 'warning', 'debug', 'error', 'error'] as const) {
      buffer.push(message(level, level))
    }
    // Dropped: 1 info, 2 error, 3 info, 4 warning, 5 debug.
    expect(buffer.read({ level: 'warning' }).dropped).toBe(5)
    expect(buffer.read({ level: 'warning', droppedAtLevel: true })).toMatchObject({
      dropped: 2,
      entries: [expect.objectContaining({ seq: 6 }), expect.objectContaining({ seq: 7 })]
    })
    expect(buffer.read({ since: 2, level: 'warning', droppedAtLevel: true }).dropped).toBe(1)
    expect(buffer.read({ since: 4, level: 'warning', droppedAtLevel: true }).dropped).toBe(0)
    expect(buffer.read({ level: 'error', droppedAtLevel: true }).dropped).toBe(1)
    expect(buffer.read({ droppedAtLevel: true }).dropped).toBe(5)

    // A clear of every level settles the drops up to it, at every level.
    buffer.clear({ through: 2 })
    expect(buffer.read({ level: 'warning', droppedAtLevel: true }).dropped).toBe(1)
    expect(buffer.read({ level: 'warning' }).dropped).toBe(3)
    buffer.clear()
    expect(buffer.read({ level: 'warning', droppedAtLevel: true }).dropped).toBe(0)
  })

  it('keeps level drop counts exact from the start however the levels interleave', () => {
    const buffer = createConsoleBuffer({ capacity: 1 })
    for (let i = 0; i < 2_000; i += 1) buffer.push(message(`m${i}`, i % 2 === 0 ? 'error' : 'info'))
    buffer.push(message('last', 'error'))
    expect(buffer.read({ level: 'warning', droppedAtLevel: true }).dropped).toBe(1_000)
    expect(buffer.read({ since: 1_990, level: 'warning', droppedAtLevel: true }).dropped).toBe(5)
  })

  it('caps long text and sources', () => {
    const buffer = createConsoleBuffer({ capacity: 3, maxTextLength: 10 })
    buffer.push({ ...message('x'.repeat(50)), source: 's'.repeat(5_000) })
    const [entry] = buffer.read({}).entries
    expect(entry?.text).toBe(`${'x'.repeat(10)}… [40 more characters]`)
    expect(entry?.source.length).toBeLessThanOrEqual(2_001)
  })
})
