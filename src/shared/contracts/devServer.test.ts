import { describe, expect, it } from 'vitest'

import {
  decodeDevServerEvent,
  decodeDevServerProjectInput,
  decodeDevServerState,
  isDevServerActive,
  type DevServerState
} from './devServer'

describe('decodeDevServerProjectInput', () => {
  it('accepts a project id and nothing else', () => {
    expect(decodeDevServerProjectInput({ projectId: 'project-1', command: 'rm -rf /' })).toEqual({
      projectId: 'project-1'
    })
  })

  it.each([null, 'project-1', {}, { projectId: '' }, { projectId: 'x'.repeat(201) }])(
    'rejects %j',
    (value) => {
      expect(decodeDevServerProjectInput(value)).toBeNull()
    }
  )
})

describe('decodeDevServerState', () => {
  it.each<DevServerState>([
    { status: 'idle' },
    { status: 'installing' },
    { status: 'starting' },
    { status: 'running', url: 'http://localhost:5173/' },
    { status: 'stopped', exitCode: null },
    { status: 'stopped', exitCode: 0 },
    { status: 'error', code: 'DEV_EXITED', message: 'The dev server exited.', exitCode: 1 },
    { status: 'error', code: 'URL_TIMEOUT', message: 'No URL.', exitCode: null }
  ])('round-trips %j', (state) => {
    expect(decodeDevServerState(state)).toEqual(state)
  })

  it('keeps only the known fields', () => {
    expect(decodeDevServerState({ status: 'starting', url: 'http://localhost:1/' })).toEqual({
      status: 'starting'
    })
  })

  it.each([
    null,
    { status: 'paused' },
    { status: 'running' },
    { status: 'running', url: 'file:///etc/passwd' },
    { status: 'stopped', exitCode: 1.5 },
    { status: 'error', code: 'NOPE', message: 'x', exitCode: null },
    { status: 'error', code: 'DEV_EXITED', exitCode: null }
  ])('rejects %j', (value) => {
    expect(decodeDevServerState(value)).toBeNull()
  })
})

describe('decodeDevServerEvent', () => {
  it('decodes a state event', () => {
    expect(
      decodeDevServerEvent({ type: 'state', projectId: 'project-1', state: { status: 'idle' } })
    ).toEqual({ type: 'state', projectId: 'project-1', state: { status: 'idle' } })
  })

  it('rejects an event with a malformed state or project', () => {
    expect(
      decodeDevServerEvent({ type: 'state', projectId: 'project-1', state: { status: 'x' } })
    ).toBeNull()
    expect(decodeDevServerEvent({ type: 'state', state: { status: 'idle' } })).toBeNull()
    expect(decodeDevServerEvent({ type: 'log', projectId: 'project-1' })).toBeNull()
  })
})

describe('isDevServerActive', () => {
  it('is true while installing, starting or running', () => {
    expect(isDevServerActive({ status: 'installing' })).toBe(true)
    expect(isDevServerActive({ status: 'starting' })).toBe(true)
    expect(isDevServerActive({ status: 'running', url: 'http://localhost:5173/' })).toBe(true)
    expect(isDevServerActive({ status: 'idle' })).toBe(false)
    expect(isDevServerActive({ status: 'stopped', exitCode: null })).toBe(false)
    expect(
      isDevServerActive({ status: 'error', code: 'SPAWN_FAILED', message: 'x', exitCode: null })
    ).toBe(false)
  })
})
