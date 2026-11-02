import { describe, expect, it } from 'vitest'

import { createNetworkBuffer } from './networkBuffer'

function start(buffer: ReturnType<typeof createNetworkBuffer>, requestId: number): void {
  buffer.start({
    requestId,
    method: 'GET',
    url: `http://localhost:5173/${requestId}`,
    resourceType: 'xhr',
    startTime: 1_000
  })
}

describe('createNetworkBuffer', () => {
  it('counts the entries dropped after a cursor without reading the log', () => {
    const buffer = createNetworkBuffer({ capacity: 2 })
    for (const id of [1, 2, 3, 4, 5]) start(buffer, id)
    expect(buffer.droppedAfter(0)).toBe(3)
    expect(buffer.droppedAfter(2)).toBe(1)
    expect(buffer.droppedAfter(3)).toBe(0)
    expect(buffer.droppedAfter(0)).toBe(buffer.read({}).dropped)
    buffer.clear()
    expect(buffer.droppedAfter(0)).toBe(0)
  })

  it('updates a kept entry in place and keeps the log in sequence order', () => {
    const buffer = createNetworkBuffer({ capacity: 3 })
    for (const id of [1, 2, 3, 4]) start(buffer, id)
    expect(buffer.update(1, { pending: false })).toBeNull()
    expect(buffer.update(3, { pending: false, statusCode: 204 })).toMatchObject({
      seq: 3,
      pending: false,
      statusCode: 204
    })
    expect(buffer.read({}).entries.map((entry) => [entry.seq, entry.pending])).toEqual([
      [2, true],
      [3, false],
      [4, true]
    ])
    expect(buffer.pick(new Set([4, 2, 1])).map((entry) => entry.seq)).toEqual([2, 4])
  })
})
