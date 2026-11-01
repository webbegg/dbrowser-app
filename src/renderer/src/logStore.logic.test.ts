import { describe, expect, it } from 'vitest'

import {
  applyLogBatch,
  applyLogRead,
  clearLogView,
  EMPTY_PROJECT_LOG,
  matchesLogQuery,
  visibleLog,
  type ProjectLog
} from './logStore.logic'

interface Item {
  readonly seq: number
  readonly text: string
}

const item = (seq: number, text = `entry ${seq}`): Item => ({ seq, text })
const empty = EMPTY_PROJECT_LOG as ProjectLog<Item>
const all = (): boolean => true

describe('applyLogRead', () => {
  it('keeps the read entries in order and marks the log loaded', () => {
    const log = applyLogRead(empty, { entries: [item(2), item(1)], dropped: 3 }, 10)
    expect(log.entries.map((entry) => entry.seq)).toEqual([1, 2])
    expect(log.dropped).toBe(3)
    expect(log.loaded).toBe(true)
  })

  it('merges with entries pushed before the read, without duplicates', () => {
    const pushed = applyLogBatch(empty, { reset: false, entries: [item(3)], dropped: 0 }, 10)
    const log = applyLogRead(pushed, { entries: [item(1), item(2), item(3)], dropped: 0 }, 10)
    expect(log.entries.map((entry) => entry.seq)).toEqual([1, 2, 3])
  })
})

describe('applyLogBatch', () => {
  it('adds pushed entries and counts what main dropped between pushes', () => {
    const first = applyLogBatch(empty, { reset: false, entries: [item(1)], dropped: 0 }, 10)
    const next = applyLogBatch(first, { reset: false, entries: [item(4)], dropped: 2 }, 10)
    expect(next.entries.map((entry) => entry.seq)).toEqual([1, 4])
    expect(next.dropped).toBe(2)
  })

  it('lets a later entry with the same sequence number replace the earlier one', () => {
    const first = applyLogBatch(
      empty,
      { reset: false, entries: [item(1, 'pending')], dropped: 0 },
      10
    )
    const next = applyLogBatch(first, { reset: false, entries: [item(1, 'done')], dropped: 0 }, 10)
    expect(next.entries).toEqual([item(1, 'done')])
  })

  it('keeps the newest entries up to the capacity, counting the rest as dropped', () => {
    const log = applyLogBatch(
      empty,
      { reset: false, entries: [item(1), item(2), item(3)], dropped: 0 },
      2
    )
    expect(log.entries.map((entry) => entry.seq)).toEqual([2, 3])
    expect(log.dropped).toBe(1)
  })

  it('starts over when the guest was replaced', () => {
    const before = applyLogBatch(empty, { reset: false, entries: [item(1)], dropped: 4 }, 10)
    const after = applyLogBatch(before, { reset: true, entries: [item(5)], dropped: 0 }, 10)
    expect(after.entries.map((entry) => entry.seq)).toEqual([5])
    expect(after.dropped).toBe(0)
  })
})

describe('clearLogView and visibleLog', () => {
  it('hides every entry logged before the clear, and the drops before it', () => {
    const log = applyLogBatch(empty, { reset: false, entries: [item(1), item(2)], dropped: 3 }, 10)
    const cleared = clearLogView(log)
    expect(visibleLog(cleared, all)).toEqual({ entries: [], dropped: 0 })

    const later = applyLogBatch(cleared, { reset: false, entries: [item(7)], dropped: 1 }, 10)
    expect(visibleLog(later, all)).toEqual({ entries: [item(7)], dropped: 1 })
  })

  it('keeps hiding the cleared entries after the guest was replaced', () => {
    const cleared = clearLogView(
      applyLogBatch(empty, { reset: false, entries: [item(1)], dropped: 0 }, 10)
    )
    const replaced = applyLogBatch(cleared, { reset: true, entries: [item(2)], dropped: 0 }, 10)
    expect(visibleLog(replaced, all).entries).toEqual([item(2)])
  })

  it('shows only the entries the filter keeps', () => {
    const log = applyLogBatch(empty, { reset: false, entries: [item(1), item(2)], dropped: 0 }, 10)
    expect(visibleLog(log, (entry) => entry.seq === 2).entries).toEqual([item(2)])
  })
})

describe('matchesLogQuery', () => {
  it('matches any field, ignoring case and surrounding spaces', () => {
    expect(matchesLogQuery('  TypeError ', ['Uncaught typeerror: x', 'app.js'])).toBe(true)
    expect(matchesLogQuery('app.js', ['boom', 'http://localhost/app.js'])).toBe(true)
    expect(matchesLogQuery('missing', ['boom', 'app.js'])).toBe(false)
  })

  it('matches everything for an empty query', () => {
    expect(matchesLogQuery('   ', ['boom'])).toBe(true)
  })
})
