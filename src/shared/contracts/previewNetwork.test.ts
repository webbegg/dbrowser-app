import { describe, expect, it } from 'vitest'

import {
  MAX_PREVIEW_NETWORK_HEADERS,
  MAX_PREVIEW_NETWORK_URL_LENGTH,
  PREVIEW_NETWORK_CAPACITY,
  decodePreviewNetworkBatch,
  decodePreviewNetworkEntry,
  decodePreviewNetworkRead,
  decodePreviewNetworkReadInput,
  isFailedNetworkEntry,
  type PreviewNetworkEntry
} from './previewNetwork'

describe('decodePreviewNetworkReadInput', () => {
  it('keeps the project id and the cursor, dropping unknown fields', () => {
    expect(decodePreviewNetworkReadInput({ projectId: 'p', since: 12, partition: 'x' })).toEqual({
      projectId: 'p',
      since: 12
    })
  })

  it('reads from the start without a cursor', () => {
    expect(decodePreviewNetworkReadInput({ projectId: 'p' })).toEqual({ projectId: 'p', since: 0 })
  })

  it.each([
    ['a missing project id', { since: 1 }],
    ['an empty project id', { projectId: '', since: 1 }],
    ['a long project id', { projectId: 'x'.repeat(201) }],
    ['a negative cursor', { projectId: 'p', since: -1 }],
    ['a fractional cursor', { projectId: 'p', since: 1.5 }],
    ['a string cursor', { projectId: 'p', since: '3' }],
    ['a non-record', 'p']
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewNetworkReadInput(value)).toBeNull()
  })
})

const ENTRY: PreviewNetworkEntry = {
  seq: 3,
  requestId: 41,
  method: 'GET',
  url: 'http://localhost:5173/api/todos',
  resourceType: 'xhr',
  startTime: 1_000,
  endTime: 1_250,
  pending: false,
  statusCode: 200,
  statusLine: 'HTTP/1.1 200 OK',
  fromCache: false,
  error: null,
  requestHeaders: [{ name: 'Accept', value: 'application/json' }],
  responseHeaders: [{ name: 'Content-Type', value: 'application/json' }]
}

const PENDING: PreviewNetworkEntry = {
  ...ENTRY,
  endTime: null,
  pending: true,
  statusCode: null,
  statusLine: '',
  responseHeaders: []
}

describe('isFailedNetworkEntry', () => {
  it('fails a status of 400 or above and a network error, nothing else', () => {
    expect(isFailedNetworkEntry({ statusCode: 200, error: null })).toBe(false)
    expect(isFailedNetworkEntry({ statusCode: 399, error: null })).toBe(false)
    expect(isFailedNetworkEntry({ statusCode: null, error: null })).toBe(false)
    expect(isFailedNetworkEntry({ statusCode: 400, error: null })).toBe(true)
    expect(isFailedNetworkEntry({ statusCode: 500, error: null })).toBe(true)
    expect(isFailedNetworkEntry({ statusCode: null, error: 'net::ERR_CONNECTION_REFUSED' })).toBe(
      true
    )
  })
})

describe('decodePreviewNetworkEntry', () => {
  it.each([
    ['a completed entry', ENTRY],
    ['a pending entry', PENDING],
    ['a failed entry', { ...PENDING, pending: false, endTime: 1_100, error: 'net::ERR_FAILED' }]
  ])('round-trips %s as a fresh copy', (_label, entry) => {
    const decoded = decodePreviewNetworkEntry(entry)
    expect(decoded).toEqual(entry)
    expect(decoded).not.toBe(entry)
  })

  it('drops unknown fields of the entry and of its headers', () => {
    expect(
      decodePreviewNetworkEntry({
        ...ENTRY,
        body: 'secret',
        requestHeaders: [{ name: 'Accept', value: 'application/json', raw: 'x' }]
      })
    ).toEqual(ENTRY)
  })

  it.each([
    ['a zero seq', { ...ENTRY, seq: 0 }],
    ['a fractional request id', { ...ENTRY, requestId: 1.5 }],
    ['a non-string url', { ...ENTRY, url: 7 }],
    ['an over-long url', { ...ENTRY, url: 'x'.repeat(MAX_PREVIEW_NETWORK_URL_LENGTH + 1) }],
    ['a non-finite start', { ...ENTRY, startTime: Number.NaN }],
    ['a string end', { ...ENTRY, endTime: '1' }],
    ['a non-boolean pending flag', { ...ENTRY, pending: 'no' }],
    ['a fractional status', { ...ENTRY, statusCode: 200.5 }],
    ['a non-string error', { ...ENTRY, error: 1 }],
    ['a malformed header', { ...ENTRY, responseHeaders: [{ name: 'X' }] }],
    ['headers that are not a list', { ...ENTRY, requestHeaders: { Accept: '*/*' } }],
    [
      'too many headers',
      {
        ...ENTRY,
        requestHeaders: Array.from({ length: MAX_PREVIEW_NETWORK_HEADERS + 1 }, (_, i) => ({
          name: `X-${i}`,
          value: 'v'
        }))
      }
    ],
    ['a non-record', 'entry']
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewNetworkEntry(value)).toBeNull()
  })
})

describe('decodePreviewNetworkRead', () => {
  it('keeps the entries, cursor, more flag and drop count', () => {
    const read = {
      projectId: 'p',
      entries: [PENDING, ENTRY],
      cursor: 9,
      more: true,
      dropped: 2,
      extra: 1
    }
    expect(decodePreviewNetworkRead(read)).toEqual({
      projectId: 'p',
      entries: [PENDING, ENTRY],
      cursor: 9,
      more: true,
      dropped: 2
    })
  })

  it.each([
    ['a missing project id', { entries: [], cursor: 0, more: false, dropped: 0 }],
    ['an empty project id', { projectId: '', entries: [], cursor: 0, more: false, dropped: 0 }],
    [
      'a malformed entry',
      { projectId: 'p', entries: [{ seq: 1 }], cursor: 1, more: false, dropped: 0 }
    ],
    ['a negative cursor', { projectId: 'p', entries: [], cursor: -1, more: false, dropped: 0 }],
    ['a missing more flag', { projectId: 'p', entries: [], cursor: 0, dropped: 0 }],
    [
      'a fractional drop count',
      { projectId: 'p', entries: [], cursor: 0, more: false, dropped: 0.5 }
    ],
    [
      'more entries than the log keeps',
      {
        projectId: 'p',
        entries: Array.from({ length: PREVIEW_NETWORK_CAPACITY + 1 }, () => ENTRY),
        cursor: 0,
        more: false,
        dropped: 0
      }
    ]
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewNetworkRead(value)).toBeNull()
  })
})

describe('decodePreviewNetworkBatch', () => {
  it('keeps the project id, the reset flag, the drops and the new and updated entries', () => {
    expect(
      decodePreviewNetworkBatch({
        projectId: 'p',
        reset: true,
        entries: [ENTRY],
        dropped: 3,
        extra: 1
      })
    ).toEqual({ projectId: 'p', reset: true, entries: [ENTRY], dropped: 3 })
  })

  it.each([
    ['a missing project id', { reset: false, entries: [ENTRY], dropped: 0 }],
    [
      'a malformed entry',
      { projectId: 'p', reset: false, entries: [{ ...ENTRY, seq: -1 }], dropped: 0 }
    ],
    ['entries that are not a list', { projectId: 'p', reset: false, entries: ENTRY, dropped: 0 }],
    ['a missing reset flag', { projectId: 'p', entries: [ENTRY], dropped: 0 }],
    ['a negative drop count', { projectId: 'p', reset: false, entries: [ENTRY], dropped: -1 }]
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewNetworkBatch(value)).toBeNull()
  })
})
