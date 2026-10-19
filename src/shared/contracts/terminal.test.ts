import { describe, expect, it } from 'vitest'

import {
  MAX_TERMINAL_DIMENSION,
  MAX_TERMINAL_ID_LENGTH,
  MAX_TERMINAL_WRITE_LENGTH,
  decodeTerminalCloseInput,
  decodeTerminalListInput,
  decodeTerminalOpenInput,
  decodeTerminalResizeInput,
  decodeTerminalWriteInput,
  isReservedTerminalId
} from './terminal'

describe('decodeTerminalOpenInput', () => {
  it('accepts a project with dimensions, with or without a terminal id', () => {
    expect(decodeTerminalOpenInput({ projectId: 'project-1', cols: 120, rows: 30 })).toEqual({
      projectId: 'project-1',
      cols: 120,
      rows: 30
    })
    expect(
      decodeTerminalOpenInput({ projectId: 'project-1', terminalId: 'term-1', cols: 1, rows: 1 })
    ).toEqual({ projectId: 'project-1', terminalId: 'term-1', cols: 1, rows: 1 })
  })

  it('drops unknown fields such as a cwd or env from the renderer', () => {
    expect(
      decodeTerminalOpenInput({
        projectId: 'project-1',
        cols: 80,
        rows: 24,
        cwd: '/etc',
        env: { PATH: '/tmp' }
      })
    ).toEqual({ projectId: 'project-1', cols: 80, rows: 24 })
  })

  it('rejects malformed input', () => {
    const valid = { projectId: 'project-1', cols: 80, rows: 24 }
    for (const input of [
      null,
      'project-1',
      [],
      { ...valid, projectId: '' },
      { ...valid, projectId: 7 },
      { ...valid, projectId: 'p'.repeat(201) },
      { ...valid, terminalId: '' },
      { ...valid, terminalId: 'has space' },
      { ...valid, terminalId: 't'.repeat(MAX_TERMINAL_ID_LENGTH + 1) },
      { ...valid, cols: 0 },
      { ...valid, cols: 80.5 },
      { ...valid, rows: MAX_TERMINAL_DIMENSION + 1 },
      { ...valid, rows: '24' }
    ]) {
      expect(decodeTerminalOpenInput(input)).toBeNull()
    }
  })
})

describe('decodeTerminalWriteInput', () => {
  it('accepts data up to the write cap', () => {
    expect(decodeTerminalWriteInput({ terminalId: 'term-1', data: 'ls\r' })).toEqual({
      terminalId: 'term-1',
      data: 'ls\r'
    })
    const largest = 'x'.repeat(MAX_TERMINAL_WRITE_LENGTH)
    expect(decodeTerminalWriteInput({ terminalId: 'term-1', data: largest })?.data).toBe(largest)
  })

  it('rejects oversized or non-string data and bad ids', () => {
    expect(
      decodeTerminalWriteInput({
        terminalId: 'term-1',
        data: 'x'.repeat(MAX_TERMINAL_WRITE_LENGTH + 1)
      })
    ).toBeNull()
    expect(decodeTerminalWriteInput({ terminalId: 'term-1', data: 42 })).toBeNull()
    expect(decodeTerminalWriteInput({ terminalId: '../x', data: 'ls' })).toBeNull()
    expect(decodeTerminalWriteInput(undefined)).toBeNull()
  })
})

describe('decodeTerminalResizeInput', () => {
  it('accepts dimensions between 1 and the protocol maximum', () => {
    expect(
      decodeTerminalResizeInput({ terminalId: 'term-1', cols: MAX_TERMINAL_DIMENSION, rows: 1 })
    ).toEqual({ terminalId: 'term-1', cols: MAX_TERMINAL_DIMENSION, rows: 1 })
  })

  it('rejects out-of-range dimensions', () => {
    expect(decodeTerminalResizeInput({ terminalId: 'term-1', cols: 0, rows: 24 })).toBeNull()
    expect(decodeTerminalResizeInput({ terminalId: 'term-1', cols: 80, rows: -1 })).toBeNull()
    expect(decodeTerminalResizeInput({ cols: 80, rows: 24 })).toBeNull()
  })
})

describe('decodeTerminalCloseInput and decodeTerminalListInput', () => {
  it('accept an id and nothing else', () => {
    expect(decodeTerminalCloseInput({ terminalId: 'term-1', extra: true })).toEqual({
      terminalId: 'term-1'
    })
    expect(decodeTerminalListInput({ projectId: 'project-1' })).toEqual({
      projectId: 'project-1'
    })
  })

  it('reject missing ids', () => {
    expect(decodeTerminalCloseInput({})).toBeNull()
    expect(decodeTerminalCloseInput('term-1')).toBeNull()
    expect(decodeTerminalListInput({ projectId: '' })).toBeNull()
    expect(decodeTerminalListInput(null)).toBeNull()
  })
})

describe('isReservedTerminalId', () => {
  it('reserves the dev- prefix for sessions main runs itself', () => {
    expect(isReservedTerminalId('dev-0123456789abcdef')).toBe(true)
    expect(isReservedTerminalId('term-1')).toBe(false)
    expect(isReservedTerminalId('devtools')).toBe(false)
  })
})
