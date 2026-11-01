import { describe, expect, it } from 'vitest'

import { IPC_CHANNELS } from './ipc'
import {
  MAX_PREVIEW_CONSOLE_ENTRIES,
  decodePreviewConsoleBatch,
  decodePreviewConsoleRead,
  decodePreviewConsoleReadInput,
  type PreviewConsoleEntry
} from './previewConsole'

const entry: PreviewConsoleEntry = {
  seq: 3,
  level: 'error',
  text: 'Uncaught Error: boom',
  source: 'http://127.0.0.1:5173/app.js',
  line: 12,
  timestamp: 1_700_000_000_000
}

describe('preview console channels', () => {
  it('has a read invoke and a push channel', () => {
    expect(IPC_CHANNELS.previewConsoleRead).toBe('desktop:preview-console-read')
    expect(IPC_CHANNELS.previewConsoleEntries).toBe('desktop:preview-console-entries')
  })
})

describe('decodePreviewConsoleReadInput', () => {
  it('keeps the project and the cursor only', () => {
    expect(decodePreviewConsoleReadInput({ projectId: 'project-1', since: 4, extra: 1 })).toEqual({
      projectId: 'project-1',
      since: 4
    })
  })

  it.each([
    ['no project', { since: 0 }],
    ['an empty project', { projectId: '', since: 0 }],
    ['a negative cursor', { projectId: 'project-1', since: -1 }],
    ['a fractional cursor', { projectId: 'project-1', since: 1.5 }],
    ['a missing cursor', { projectId: 'project-1' }],
    ['a non-record', 'project-1']
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewConsoleReadInput(value)).toBeNull()
  })
})

describe('decodePreviewConsoleRead', () => {
  it('keeps the known fields of the read and its entries', () => {
    expect(
      decodePreviewConsoleRead({
        projectId: 'project-1',
        entries: [{ ...entry, extra: true }],
        cursor: 9,
        dropped: 2,
        more: false
      })
    ).toEqual({ projectId: 'project-1', entries: [entry], cursor: 9, dropped: 2 })
  })

  it.each([
    ['an unknown level', { ...entry, level: 'verbose' }],
    ['a non-string text', { ...entry, text: 1 }],
    ['a zero sequence number', { ...entry, seq: 0 }],
    ['a negative line', { ...entry, line: -1 }],
    ['a non-finite time', { ...entry, timestamp: Number.NaN }]
  ])('rejects a read holding %s', (_label, bad) => {
    expect(
      decodePreviewConsoleRead({ projectId: 'project-1', entries: [bad], cursor: 9, dropped: 0 })
    ).toBeNull()
  })

  it('rejects more entries than a log keeps', () => {
    const entries = Array.from({ length: MAX_PREVIEW_CONSOLE_ENTRIES + 1 }, (_, index) => ({
      ...entry,
      seq: index + 1
    }))
    expect(
      decodePreviewConsoleRead({ projectId: 'project-1', entries, cursor: 9, dropped: 0 })
    ).toBeNull()
  })
})

describe('decodePreviewConsoleBatch', () => {
  it('keeps the reset flag', () => {
    expect(
      decodePreviewConsoleBatch({
        projectId: 'project-1',
        reset: true,
        entries: [entry],
        cursor: 3,
        dropped: 0
      })
    ).toEqual({ projectId: 'project-1', reset: true, entries: [entry], cursor: 3, dropped: 0 })
  })

  it.each([
    ['no reset flag', { projectId: 'project-1', entries: [], cursor: 3, dropped: 0 }],
    [
      'a negative drop count',
      { projectId: 'project-1', reset: false, entries: [], cursor: 3, dropped: -1 }
    ],
    [
      'entries that are not a list',
      { projectId: 'project-1', reset: false, entries: {}, cursor: 3, dropped: 0 }
    ]
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewConsoleBatch(value)).toBeNull()
  })
})
