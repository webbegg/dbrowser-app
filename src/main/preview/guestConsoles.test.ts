import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it } from 'vitest'

import { createGuestConsoles } from './guestConsoles'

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
