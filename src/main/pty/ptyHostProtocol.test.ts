import { describe, expect, it } from 'vitest'
import { decodePtyHostEvent, decodePtyHostRequest } from './ptyHostProtocol'

const spawnRequest = {
  type: 'spawn',
  id: 'pty-1',
  file: '/bin/zsh',
  args: ['-l'],
  cwd: '/tmp/project',
  env: { PATH: '/usr/bin', TERM: 'xterm-256color' },
  cols: 120,
  rows: 30
}

describe('decodePtyHostRequest', () => {
  it('accepts every well-formed request', () => {
    expect(decodePtyHostRequest(spawnRequest)).toEqual(spawnRequest)
    expect(decodePtyHostRequest({ type: 'write', id: 'pty-1', data: 'ls\r' })).toEqual({
      type: 'write',
      id: 'pty-1',
      data: 'ls\r'
    })
    expect(decodePtyHostRequest({ type: 'resize', id: 'pty-1', cols: 80, rows: 24 })).toEqual({
      type: 'resize',
      id: 'pty-1',
      cols: 80,
      rows: 24
    })
    expect(decodePtyHostRequest({ type: 'kill', id: 'pty-1' })).toEqual({
      type: 'kill',
      id: 'pty-1'
    })
    expect(decodePtyHostRequest({ type: 'kill', id: 'pty-1', signal: 'SIGKILL' })).toEqual({
      type: 'kill',
      id: 'pty-1',
      signal: 'SIGKILL'
    })
  })

  it('decodes a foreground process query', () => {
    expect(decodePtyHostRequest({ type: 'foreground', id: 'pty-1', extra: true })).toEqual({
      type: 'foreground',
      id: 'pty-1'
    })
    expect(decodePtyHostRequest({ type: 'foreground' })).toBeNull()
  })

  it('decodes a process group kill', () => {
    expect(
      decodePtyHostRequest({ type: 'kill', id: 'pty-1', signal: 'SIGTERM', group: true })
    ).toEqual({ type: 'kill', id: 'pty-1', signal: 'SIGTERM', group: true })
    expect(decodePtyHostRequest({ type: 'kill', id: 'pty-1', group: false })).toEqual({
      type: 'kill',
      id: 'pty-1'
    })
  })

  it('drops unknown fields instead of passing them through', () => {
    expect(decodePtyHostRequest({ type: 'write', id: 'pty-1', data: 'x', extra: true })).toEqual({
      type: 'write',
      id: 'pty-1',
      data: 'x'
    })
  })

  it.each([
    ['a non-object', 'spawn'],
    ['null', null],
    ['an unknown type', { type: 'eval', id: 'pty-1' }],
    ['a missing id', { type: 'write', data: 'x' }],
    ['an empty id', { type: 'write', id: '', data: 'x' }],
    ['an over-long id', { type: 'write', id: 'x'.repeat(201), data: 'x' }],
    ['non-string data', { type: 'write', id: 'pty-1', data: 42 }],
    ['an empty file', { ...spawnRequest, file: '' }],
    ['non-string args', { ...spawnRequest, args: ['-l', 1] }],
    ['args that are not an array', { ...spawnRequest, args: '-l' }],
    ['an empty cwd', { ...spawnRequest, cwd: '' }],
    ['a non-string env value', { ...spawnRequest, env: { PATH: 1 } }],
    ['an env array', { ...spawnRequest, env: ['PATH=/usr/bin'] }],
    ['zero columns', { ...spawnRequest, cols: 0 }],
    ['fractional rows', { ...spawnRequest, rows: 2.5 }],
    ['huge columns', { type: 'resize', id: 'pty-1', cols: 100_000, rows: 24 }],
    ['a malformed signal', { type: 'kill', id: 'pty-1', signal: 'kill -9' }],
    ['a non-boolean group', { type: 'kill', id: 'pty-1', group: 'yes' }]
  ])('rejects %s', (_label, value) => {
    expect(decodePtyHostRequest(value)).toBeNull()
  })
})

describe('decodePtyHostEvent', () => {
  it('accepts every well-formed event', () => {
    expect(decodePtyHostEvent({ type: 'spawned', id: 'pty-1', pid: 4242 })).toEqual({
      type: 'spawned',
      id: 'pty-1',
      pid: 4242
    })
    expect(decodePtyHostEvent({ type: 'data', id: 'pty-1', data: 'hello' })).toEqual({
      type: 'data',
      id: 'pty-1',
      data: 'hello'
    })
    expect(decodePtyHostEvent({ type: 'exit', id: 'pty-1', exitCode: 0, signal: null })).toEqual({
      type: 'exit',
      id: 'pty-1',
      exitCode: 0,
      signal: null
    })
    expect(decodePtyHostEvent({ type: 'exit', id: 'pty-1', exitCode: 1, signal: 15 })).toEqual({
      type: 'exit',
      id: 'pty-1',
      exitCode: 1,
      signal: 15
    })
    expect(decodePtyHostEvent({ type: 'foreground', id: 'pty-1', process: 'vim' })).toEqual({
      type: 'foreground',
      id: 'pty-1',
      process: 'vim'
    })
    expect(decodePtyHostEvent({ type: 'foreground', id: 'pty-1', process: null })).toEqual({
      type: 'foreground',
      id: 'pty-1',
      process: null
    })
    expect(decodePtyHostEvent({ type: 'error', message: 'boom' })).toEqual({
      type: 'error',
      message: 'boom'
    })
    expect(decodePtyHostEvent({ type: 'error', id: 'pty-1', message: 'boom' })).toEqual({
      type: 'error',
      id: 'pty-1',
      message: 'boom'
    })
  })

  it.each([
    ['undefined', undefined],
    ['an unknown type', { type: 'spawn', id: 'pty-1' }],
    ['a zero pid', { type: 'spawned', id: 'pty-1', pid: 0 }],
    ['a string pid', { type: 'spawned', id: 'pty-1', pid: '42' }],
    ['non-string data', { type: 'data', id: 'pty-1', data: Buffer.from('x') }],
    ['a fractional exit code', { type: 'exit', id: 'pty-1', exitCode: 0.5, signal: null }],
    ['a missing signal', { type: 'exit', id: 'pty-1', exitCode: 0 }],
    ['a missing foreground process', { type: 'foreground', id: 'pty-1' }],
    [
      'an oversized foreground process',
      { type: 'foreground', id: 'pty-1', process: 'x'.repeat(1025) }
    ],
    ['a non-string error message', { type: 'error', message: { text: 'boom' } }],
    ['an error with an empty id', { type: 'error', id: '', message: 'boom' }]
  ])('rejects %s', (_label, value) => {
    expect(decodePtyHostEvent(value)).toBeNull()
  })
})
