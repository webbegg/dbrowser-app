import { describe, expect, it } from 'vitest'

import type { TerminalSnapshot, TerminalSummary } from '@shared/contracts/terminal'
import {
  applyTerminalEvent,
  applyTerminalSnapshot,
  clampDrawerHeight,
  DEFAULT_DRAWER_HEIGHT,
  MIN_DRAWER_HEIGHT,
  mergeListedTerminals,
  nextActiveAfterClose,
  nextTerminalTitle,
  splitTerminalWrite,
  type TerminalTab
} from './terminalStore.logic'

function tab(terminalId: string, overrides: Partial<TerminalTab> = {}): TerminalTab {
  return {
    terminalId,
    title: `Terminal ${terminalId}`,
    status: 'running',
    exitCode: null,
    error: null,
    generation: 0,
    ...overrides
  }
}

function summary(terminalId: string, overrides: Partial<TerminalSummary> = {}): TerminalSummary {
  return {
    terminalId,
    projectId: 'project-1',
    status: 'running',
    pid: 100,
    shell: '/bin/zsh',
    exitCode: null,
    signal: null,
    createdAt: '2026-10-19T12:00:00.000Z',
    ...overrides
  }
}

function snapshot(overrides: Partial<TerminalSnapshot> = {}): TerminalSnapshot {
  return { ...summary('a'), history: '', ...overrides }
}

describe('nextTerminalTitle', () => {
  it('numbers the first terminal 1', () => {
    expect(nextTerminalTitle([])).toBe('Terminal 1')
  })

  it('takes the lowest number no open tab uses', () => {
    const tabs = [tab('a', { title: 'Terminal 1' }), tab('b', { title: 'Terminal 3' })]

    expect(nextTerminalTitle(tabs)).toBe('Terminal 2')
  })

  it('continues after the highest when there is no gap', () => {
    const tabs = [tab('a', { title: 'Terminal 1' }), tab('b', { title: 'Terminal 2' })]

    expect(nextTerminalTitle(tabs)).toBe('Terminal 3')
  })
})

describe('nextActiveAfterClose', () => {
  const tabs = [tab('a'), tab('b'), tab('c')]

  it('keeps the active tab when another one closes', () => {
    expect(nextActiveAfterClose(tabs, 'a', 'b')).toBe('b')
  })

  it('activates the tab to the right of the closed active one', () => {
    expect(nextActiveAfterClose(tabs, 'b', 'b')).toBe('c')
  })

  it('activates the tab to the left when the last one closes', () => {
    expect(nextActiveAfterClose(tabs, 'c', 'c')).toBe('b')
  })

  it('has no active tab once the only one closes', () => {
    expect(nextActiveAfterClose([tab('a')], 'a', 'a')).toBeNull()
  })
})

describe('mergeListedTerminals', () => {
  it("adds main's sessions in creation order, numbered after the open tabs", () => {
    const merged = mergeListedTerminals(
      [],
      [summary('x'), summary('y', { status: 'exited', pid: null, exitCode: 2 })]
    )

    expect(merged).toEqual([
      tab('x', { title: 'Terminal 1', status: 'running' }),
      tab('y', { title: 'Terminal 2', status: 'exited', exitCode: 2 })
    ])
  })

  it('keeps known tabs, their titles and tabs still starting', () => {
    const known = tab('x', { title: 'Terminal 4' })
    const starting = tab('new', { title: 'Terminal 5', status: 'starting' })

    const merged = mergeListedTerminals([known, starting], [summary('x'), summary('y')])

    expect(merged.map((entry) => [entry.terminalId, entry.title])).toEqual([
      ['x', 'Terminal 4'],
      ['new', 'Terminal 5'],
      ['y', 'Terminal 1']
    ])
  })

  it('drops started tabs main does not know any more', () => {
    const merged = mergeListedTerminals([tab('gone')], [summary('x')])

    expect(merged.map((entry) => entry.terminalId)).toEqual(['x'])
  })

  it('keeps tabs opened after the list was requested, even when it lacks them', () => {
    const merged = mergeListedTerminals([tab('fresh'), tab('gone')], [], {
      openedSince: new Set(['fresh'])
    })

    expect(merged.map((entry) => entry.terminalId)).toEqual(['fresh'])
  })

  it('does not re-add tabs closed after the list was requested', () => {
    const merged = mergeListedTerminals([], [summary('closed'), summary('x')], {
      closedSince: new Set(['closed'])
    })

    expect(merged.map((entry) => entry.terminalId)).toEqual(['x'])
  })

  it('updates a known tab that exited meanwhile', () => {
    const merged = mergeListedTerminals(
      [tab('x')],
      [summary('x', { status: 'exited', pid: null, exitCode: 0 })]
    )

    expect(merged[0]).toMatchObject({ status: 'exited', exitCode: 0 })
  })
})

describe('applyTerminalSnapshot', () => {
  it('stays starting for a fresh shell with no output yet', () => {
    expect(applyTerminalSnapshot(tab('a', { status: 'starting' }), snapshot())).toMatchObject({
      status: 'starting'
    })
  })

  it('is running once the history has output', () => {
    const next = applyTerminalSnapshot(
      tab('a', { status: 'starting' }),
      snapshot({ history: '$ ' })
    )

    expect(next.status).toBe('running')
  })

  it('takes the exit of an exited session', () => {
    const next = applyTerminalSnapshot(
      tab('a', { status: 'starting' }),
      snapshot({ status: 'exited', exitCode: 1, history: 'bye' })
    )

    expect(next).toMatchObject({ status: 'exited', exitCode: 1 })
  })
})

describe('applyTerminalEvent', () => {
  it('marks a starting tab running on its first output', () => {
    const next = applyTerminalEvent(tab('a', { status: 'starting' }), {
      type: 'output',
      terminalId: 'a',
      data: '$ '
    })

    expect(next.status).toBe('running')
  })

  it('returns the same tab for output of a running one', () => {
    const running = tab('a')

    expect(applyTerminalEvent(running, { type: 'output', terminalId: 'a', data: 'x' })).toBe(
      running
    )
  })

  it('records the exit code', () => {
    const next = applyTerminalEvent(tab('a'), {
      type: 'exited',
      terminalId: 'a',
      exitCode: 130,
      signal: null
    })

    expect(next).toMatchObject({ status: 'exited', exitCode: 130 })
  })

  it('records an error message', () => {
    const next = applyTerminalEvent(tab('a'), {
      type: 'error',
      terminalId: 'a',
      message: 'The pty host exited unexpectedly (code 9).'
    })

    expect(next.error).toBe('The pty host exited unexpectedly (code 9).')
  })
})

describe('clampDrawerHeight', () => {
  it('keeps a height inside the bounds', () => {
    expect(clampDrawerHeight(300, 1_000)).toBe(300)
  })

  it('stays at least the minimum height', () => {
    expect(clampDrawerHeight(20, 1_000)).toBe(MIN_DRAWER_HEIGHT)
  })

  it('leaves room for the page above', () => {
    expect(clampDrawerHeight(900, 1_000)).toBe(750)
  })

  it('falls back to the default for a non-number', () => {
    expect(clampDrawerHeight(Number.NaN, 1_000)).toBe(DEFAULT_DRAWER_HEIGHT)
  })
})

describe('splitTerminalWrite', () => {
  it('keeps a small write whole', () => {
    expect(splitTerminalWrite('ls\r', 10)).toEqual(['ls\r'])
  })

  it('splits a large paste into bounded chunks', () => {
    expect(splitTerminalWrite('abcdefg', 3)).toEqual(['abc', 'def', 'g'])
  })

  it('never splits a surrogate pair', () => {
    const chunks = splitTerminalWrite('ab😀cd', 3)

    expect(chunks).toEqual(['ab', '😀c', 'd'])
    expect(chunks.join('')).toBe('ab😀cd')
  })
})
