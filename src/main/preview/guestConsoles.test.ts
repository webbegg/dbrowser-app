import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createGuestConsoles, isElectronInternalMessage, type ConsoleBatch } from './guestConsoles'

class FakeGuest extends EventEmitter {
  destroyed = false
  isDestroyed(): boolean {
    return this.destroyed
  }
  /** What Electron 44 emits: the details event first, then deprecated positional values. */
  log(level: string, message: string, line = 1, sourceId = 'http://127.0.0.1:5173/'): void {
    this.emit('console-message', { level, message, lineNumber: line, sourceId }, 0, message)
  }
}

function setup(): {
  consoles: ReturnType<typeof createGuestConsoles>
  guests: Map<string, FakeGuest>
} {
  const guests = new Map<string, FakeGuest>()
  const consoles = createGuestConsoles({
    guestFor: (projectId) => (guests.get(projectId) ?? null) as unknown as WebContents | null,
    now: () => 42
  })
  return { consoles, guests }
}

const texts = (read: { entries: ReadonlyArray<{ text: string }> }): string[] =>
  read.entries.map((entry) => entry.text)

const ELECTRON_SOURCE = 'node:electron/js2c/sandbox_bundle'

describe('isElectronInternalMessage', () => {
  it('is true only for a source id under node:electron/', () => {
    expect(isElectronInternalMessage({ sourceId: ELECTRON_SOURCE })).toBe(true)
    expect(isElectronInternalMessage({ sourceId: 'http://127.0.0.1:5173/app.js' })).toBe(false)
    expect(isElectronInternalMessage({ sourceId: 'https://example.com/' })).toBe(false)
    expect(isElectronInternalMessage({ sourceId: '' })).toBe(false)
    expect(isElectronInternalMessage({ sourceId: 7 })).toBe(false)
    expect(isElectronInternalMessage({})).toBe(false)
  })
})

describe('createGuestConsoles', () => {
  it('records a registered guest’s console messages with level, source and time', () => {
    const { consoles, guests } = setup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log('info', 'hello', 7, 'http://127.0.0.1:5173/app.js')
    guest.log('error', 'Uncaught Error: boom')

    const read = consoles.read('project-1', {})
    expect(read.entries).toEqual([
      {
        seq: 1,
        level: 'info',
        text: 'hello',
        source: 'http://127.0.0.1:5173/app.js',
        line: 7,
        timestamp: 42
      },
      {
        seq: 2,
        level: 'error',
        text: 'Uncaught Error: boom',
        source: 'http://127.0.0.1:5173/',
        line: 1,
        timestamp: 42
      }
    ])
  })

  it('does not record Electron’s own warnings, only the page’s messages', () => {
    const { consoles, guests } = setup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log('warning', 'Electron Security Warning', 1, ELECTRON_SOURCE)
    guest.log('info', 'from http', 3, 'https://example.com/app.js')
    guest.log('info', 'from nowhere', 0, '')
    expect(texts(consoles.read('project-1', {}))).toEqual(['from http', 'from nowhere'])
  })

  it('records a styled message without its %c markers and CSS arguments', () => {
    const { consoles, guests } = setup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log(
      'info',
      '%cReady color: green; font-weight: bold user=ana',
      3,
      'https://example.com/app.js'
    )
    expect(texts(consoles.read('project-1', {}))).toEqual(['Ready user=ana'])
  })

  it('maps unknown levels to info', () => {
    const { consoles, guests } = setup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log('verbose', 'odd')
    expect(consoles.read('project-1', {}).entries[0]?.level).toBe('info')
  })

  it('clears the log and moves to the new guest when the guest is replaced', () => {
    const { consoles, guests } = setup()
    const first = new FakeGuest()
    guests.set('project-1', first)
    consoles.guestChanged('project-1')
    first.log('info', 'old page')

    const second = new FakeGuest()
    guests.set('project-1', second)
    consoles.guestChanged('project-1')
    first.log('info', 'ignored')
    second.log('info', 'new page')
    const read = consoles.read('project-1', {})
    expect(texts(read)).toEqual(['new page'])
    expect(read.entries[0]?.seq).toBe(2)
    expect(first.listenerCount('console-message')).toBe(0)
  })

  it('keeps the log on the same guest and detaches when the guest goes away', () => {
    const { consoles, guests } = setup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log('info', 'kept')
    consoles.guestChanged('project-1')
    expect(texts(consoles.read('project-1', {}))).toEqual(['kept'])
    expect(guest.listenerCount('console-message')).toBe(1)

    guests.delete('project-1')
    consoles.guestChanged('project-1')
    expect(guest.listenerCount('console-message')).toBe(0)
    expect(texts(consoles.read('project-1', {}))).toEqual([])
  })

  it('reads an empty log for a project it never saw and clears on request', () => {
    const { consoles, guests } = setup()
    expect(consoles.read('unknown', {})).toEqual({
      entries: [],
      cursor: 0,
      more: false,
      dropped: 0
    })
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log('warning', 'once')
    guest.log('warning', 'twice')
    expect(consoles.clear('project-1', { through: 1 })).toBe(1)
    expect(texts(consoles.read('project-1', {}))).toEqual(['twice'])
    expect(consoles.clear('unknown', { through: 9 })).toBe(0)
  })

  it('detaches from every guest on dispose', () => {
    const { consoles, guests } = setup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    consoles.dispose()
    expect(guest.listenerCount('console-message')).toBe(0)
  })
})

describe('createGuestConsoles push', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function pushSetup(): {
    consoles: ReturnType<typeof createGuestConsoles>
    guests: Map<string, FakeGuest>
    batches: ConsoleBatch[]
  } {
    const guests = new Map<string, FakeGuest>()
    const batches: ConsoleBatch[] = []
    const consoles = createGuestConsoles({
      guestFor: (projectId) => (guests.get(projectId) ?? null) as unknown as WebContents | null,
      now: () => 42,
      push: { level: 'warning', intervalMs: 100, emit: (batch) => batches.push(batch) }
    })
    return { consoles, guests, batches }
  }

  it('pushes the new warnings and errors of a project in one batch per interval', () => {
    const { consoles, guests, batches } = pushSetup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    batches.length = 0

    guest.log('warning', 'deprecated')
    guest.log('info', 'noise')
    guest.log('error', 'boom')
    expect(batches).toEqual([])
    vi.advanceTimersByTime(100)
    expect(batches).toEqual([
      {
        projectId: 'project-1',
        reset: false,
        cursor: 3,
        dropped: 0,
        entries: [
          expect.objectContaining({ seq: 1, level: 'warning', text: 'deprecated' }),
          expect.objectContaining({ seq: 3, level: 'error', text: 'boom' })
        ]
      }
    ])

    guest.log('error', 'again')
    vi.advanceTimersByTime(100)
    expect(batches.at(-1)?.entries.map((entry) => entry.text)).toEqual(['again'])
    expect(batches).toHaveLength(2)
  })

  it('pushes the page’s warnings but never Electron’s own', () => {
    const { consoles, guests, batches } = pushSetup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    batches.length = 0

    guest.log('warning', 'Electron Security Warning', 1, ELECTRON_SOURCE)
    guest.log('warning', 'from http', 3, 'https://example.com/app.js')
    guest.log('error', 'from nowhere', 0, '')
    vi.advanceTimersByTime(100)
    expect(batches).toHaveLength(1)
    expect(batches[0]?.entries.map((entry) => entry.text)).toEqual(['from http', 'from nowhere'])
    expect(batches[0]?.cursor).toBe(2)
    expect(
      batches.flatMap((batch) => batch.entries).some((entry) => entry.source === ELECTRON_SOURCE)
    ).toBe(false)
  })

  it('pushes nothing for messages below the level', () => {
    const { consoles, guests, batches } = pushSetup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    batches.length = 0
    guest.log('info', 'noise')
    vi.advanceTimersByTime(500)
    expect(batches).toEqual([])
  })

  it('pushes a reset when the guest is replaced or goes away', () => {
    const { consoles, guests, batches } = pushSetup()
    const first = new FakeGuest()
    guests.set('project-1', first)
    consoles.guestChanged('project-1')
    first.log('error', 'old page')
    vi.advanceTimersByTime(100)

    const second = new FakeGuest()
    guests.set('project-1', second)
    consoles.guestChanged('project-1')
    second.log('error', 'new page')
    vi.advanceTimersByTime(100)
    expect(batches.at(-1)).toEqual({
      projectId: 'project-1',
      reset: true,
      cursor: 2,
      dropped: 0,
      entries: [expect.objectContaining({ seq: 2, text: 'new page' })]
    })

    guests.delete('project-1')
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    expect(batches.at(-1)).toEqual({
      projectId: 'project-1',
      reset: true,
      cursor: 2,
      dropped: 0,
      entries: []
    })
  })

  it('reports the entries dropped between two pushes', () => {
    const guests = new Map<string, FakeGuest>()
    const batches: ConsoleBatch[] = []
    const consoles = createGuestConsoles({
      guestFor: (projectId) => (guests.get(projectId) ?? null) as unknown as WebContents | null,
      capacity: 2,
      push: { level: 'warning', intervalMs: 100, emit: (batch) => batches.push(batch) }
    })
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    for (const text of ['a', 'b', 'c']) guest.log('error', text)
    vi.advanceTimersByTime(100)
    expect(batches.at(-1)).toMatchObject({ dropped: 1, cursor: 3 })
    expect(batches.at(-1)?.entries.map((entry) => entry.text)).toEqual(['b', 'c'])
  })

  it('still pushes the entries an agent cleared before the batch went out', () => {
    const { consoles, guests, batches } = pushSetup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    batches.length = 0

    guest.log('error', 'boom')
    guest.log('warning', 'deprecated')
    // preview_console_clear, inside the throttle window.
    expect(consoles.clear('project-1', { through: consoles.newestSeq('project-1') })).toBe(2)
    vi.advanceTimersByTime(100)
    expect(batches).toEqual([
      {
        projectId: 'project-1',
        reset: false,
        cursor: 2,
        dropped: 0,
        entries: [
          expect.objectContaining({ seq: 1, text: 'boom' }),
          expect.objectContaining({ seq: 2, text: 'deprecated' })
        ]
      }
    ])
    expect(consoles.read('project-1', {}).entries).toEqual([])
  })

  it('counts only lost warnings and errors as dropped, in pushes and reads', () => {
    const guests = new Map<string, FakeGuest>()
    const batches: ConsoleBatch[] = []
    const consoles = createGuestConsoles({
      guestFor: (projectId) => (guests.get(projectId) ?? null) as unknown as WebContents | null,
      capacity: 2,
      push: { level: 'warning', intervalMs: 100, emit: (batch) => batches.push(batch) }
    })
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    vi.advanceTimersByTime(100)
    for (const [level, text] of [
      ['error', 'a'],
      ['info', 'x'],
      ['error', 'b'],
      ['debug', 'y'],
      ['error', 'c']
    ] as const) {
      guest.log(level, text)
    }
    vi.advanceTimersByTime(100)
    expect(batches.at(-1)).toMatchObject({ dropped: 1, cursor: 5 })
    expect(batches.at(-1)?.entries.map((entry) => entry.text)).toEqual(['b', 'c'])

    expect(consoles.read('project-1', { level: 'warning', droppedAtLevel: true })).toMatchObject({
      dropped: 2,
      entries: [expect.objectContaining({ text: 'c' })]
    })
    // What preview_console reads keeps counting every level.
    expect(consoles.read('project-1', { level: 'warning' }).dropped).toBe(3)
  })

  it('leaves what preview_console reads unchanged', () => {
    const { consoles, guests } = pushSetup()
    const guest = new FakeGuest()
    guests.set('project-1', guest)
    consoles.guestChanged('project-1')
    guest.log('info', 'one')
    guest.log('error', 'two')
    const before = consoles.read('project-1', {})
    vi.advanceTimersByTime(100)
    expect(consoles.read('project-1', {})).toEqual(before)
    expect(texts(before)).toEqual(['one', 'two'])
  })

  it('keeps projects apart and sends nothing after dispose', () => {
    const { consoles, guests, batches } = pushSetup()
    const one = new FakeGuest()
    const two = new FakeGuest()
    guests.set('project-1', one)
    guests.set('project-2', two)
    consoles.guestChanged('project-1')
    consoles.guestChanged('project-2')
    vi.advanceTimersByTime(100)
    batches.length = 0
    one.log('error', 'from one')
    two.log('error', 'from two')
    vi.advanceTimersByTime(100)
    expect(
      batches.map((batch) => [batch.projectId, batch.entries.map((entry) => entry.text)])
    ).toEqual([
      ['project-1', ['from one']],
      ['project-2', ['from two']]
    ])

    one.log('error', 'late')
    consoles.dispose()
    vi.advanceTimersByTime(500)
    expect(batches).toHaveLength(2)
  })
})
