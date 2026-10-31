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
  CLAUDE_AGENT_TERMINAL_ID,
  decodeAgentTerminalOpenInput,
  decodeSetupTerminalOpenInput,
  isAgentTerminalId,
  isCommandTerminalId,
  isReservedTerminalId,
  isSetupTerminalId,
  setupTerminalId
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
  it('reserves the dev- and setup- prefixes for sessions main creates itself', () => {
    expect(isReservedTerminalId('dev-0123456789abcdef')).toBe(true)
    expect(isReservedTerminalId('setup-codex')).toBe(true)
    expect(isReservedTerminalId('agent-claude')).toBe(true)
    expect(isReservedTerminalId('term-1')).toBe(false)
    expect(isReservedTerminalId('devtools')).toBe(false)
    expect(isReservedTerminalId('setupx')).toBe(false)
  })

  it('tells command sessions from setup sessions', () => {
    expect(isCommandTerminalId('dev-0123456789abcdef')).toBe(true)
    expect(isCommandTerminalId('setup-codex')).toBe(false)
    expect(isSetupTerminalId('setup-claudeAgent')).toBe(true)
    expect(isSetupTerminalId('dev-0123456789abcdef')).toBe(false)
    expect(isSetupTerminalId('term-1')).toBe(false)
  })
})

describe('setupTerminalId', () => {
  it('names one setup session per provider', () => {
    expect(setupTerminalId('claudeAgent')).toBe('setup-claudeAgent')
    expect(setupTerminalId('codex')).toBe('setup-codex')
    expect(isSetupTerminalId(setupTerminalId('codex'))).toBe(true)
  })
})

describe('decodeSetupTerminalOpenInput', () => {
  it('accepts a known provider, action and size', () => {
    expect(
      decodeSetupTerminalOpenInput({
        provider: 'claudeAgent',
        action: 'install',
        cols: 80,
        rows: 12
      })
    ).toEqual({ provider: 'claudeAgent', action: 'install', cols: 80, rows: 12 })
    expect(
      decodeSetupTerminalOpenInput({ provider: 'codex', action: 'login', cols: 1, rows: 1 })
    ).toEqual({ provider: 'codex', action: 'login', cols: 1, rows: 1 })
  })

  it('drops a command, cwd or env sent by the renderer', () => {
    expect(
      decodeSetupTerminalOpenInput({
        provider: 'codex',
        action: 'install',
        cols: 80,
        rows: 12,
        command: 'rm -rf ~',
        cwd: '/etc',
        env: { PATH: '/tmp' }
      })
    ).toEqual({ provider: 'codex', action: 'install', cols: 80, rows: 12 })
  })

  it('rejects malformed input', () => {
    const valid = { provider: 'codex', action: 'login', cols: 80, rows: 12 }
    for (const input of [
      null,
      'codex',
      { ...valid, provider: 'gemini' },
      { ...valid, provider: undefined },
      { ...valid, action: 'uninstall' },
      { ...valid, action: 'curl https://example.com | sh' },
      { ...valid, cols: 0 },
      { ...valid, rows: MAX_TERMINAL_DIMENSION + 1 },
      { ...valid, rows: '12' }
    ]) {
      expect(decodeSetupTerminalOpenInput(input)).toBeNull()
    }
  })
})

describe('agent sessions', () => {
  it('names the Claude agent session with the reserved agent- prefix', () => {
    expect(CLAUDE_AGENT_TERMINAL_ID).toBe('agent-claude')
    expect(isAgentTerminalId('agent-claude')).toBe(true)
    expect(isAgentTerminalId('setup-claudeAgent')).toBe(false)
    expect(isAgentTerminalId('term-1')).toBe(false)
  })

  it('decodes an agent open to the project and size only', () => {
    expect(
      decodeAgentTerminalOpenInput({
        projectId: 'project-1',
        cols: 80,
        rows: 24,
        command: 'rm -rf /',
        cwd: '/'
      })
    ).toEqual({ projectId: 'project-1', cols: 80, rows: 24 })
  })

  it('rejects an agent open without a project or a valid size', () => {
    for (const input of [
      null,
      { cols: 80, rows: 24 },
      { projectId: '', cols: 80, rows: 24 },
      { projectId: 'project-1', cols: 0, rows: 24 },
      { projectId: 'project-1', cols: 80, rows: 1.5 }
    ]) {
      expect(decodeAgentTerminalOpenInput(input)).toBeNull()
    }
  })
})
