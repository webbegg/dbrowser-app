import { describe, expect, it } from 'vitest'

import {
  MAX_MCP_DRIVING_PROJECTS,
  MAX_MCP_PROJECT_ID_LENGTH,
  decodeMcpActiveProjectInput,
  decodeMcpAgentActionInput,
  decodeMcpDrivingSnapshot
} from './mcp'

describe('decodeMcpActiveProjectInput', () => {
  it('accepts a project id', () => {
    expect(decodeMcpActiveProjectInput({ projectId: 'project-1' })).toEqual({
      projectId: 'project-1'
    })
  })

  it('accepts null when no project is open', () => {
    expect(decodeMcpActiveProjectInput({ projectId: null })).toEqual({ projectId: null })
  })

  it('returns a fresh object with only the known field', () => {
    expect(decodeMcpActiveProjectInput({ projectId: 'project-1', extra: true })).toEqual({
      projectId: 'project-1'
    })
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a bare string', 'project-1'],
    ['an array', ['project-1']],
    ['a missing id', {}],
    ['an empty id', { projectId: '' }],
    ['a number', { projectId: 1 }],
    ['a long id', { projectId: 'x'.repeat(MAX_MCP_PROJECT_ID_LENGTH + 1) }]
  ])('rejects %s', (_label, value) => {
    expect(decodeMcpActiveProjectInput(value)).toBeNull()
  })
})

describe('decodeMcpDrivingSnapshot', () => {
  it('accepts the driving project ids', () => {
    expect(decodeMcpDrivingSnapshot({ projectIds: ['p1', 'p2'] })).toEqual({
      projectIds: ['p1', 'p2']
    })
    expect(decodeMcpDrivingSnapshot({ projectIds: [] })).toEqual({ projectIds: [] })
  })

  it('returns a fresh object with only the known field', () => {
    const projectIds = ['p1']
    const decoded = decodeMcpDrivingSnapshot({ projectIds, url: 'ws://127.0.0.1/cdp/x' })
    expect(decoded).toEqual({ projectIds: ['p1'] })
    expect(decoded?.projectIds).not.toBe(projectIds)
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an array', ['p1']],
    ['a missing list', {}],
    ['a string list', { projectIds: 'p1' }],
    ['a non-string id', { projectIds: [1] }],
    ['an empty id', { projectIds: [''] }],
    ['a long id', { projectIds: ['x'.repeat(MAX_MCP_PROJECT_ID_LENGTH + 1)] }],
    [
      'too many ids',
      { projectIds: Array.from({ length: MAX_MCP_DRIVING_PROJECTS + 1 }, (_, i) => `p${i}`) }
    ]
  ])('rejects %s', (_label, value) => {
    expect(decodeMcpDrivingSnapshot(value)).toBeNull()
  })
})

describe('decodeMcpAgentActionInput', () => {
  it('accepts a known agent and action, and only those fields', () => {
    expect(decodeMcpAgentActionInput({ agent: 'claude', action: 'register', extra: 1 })).toEqual({
      agent: 'claude',
      action: 'register'
    })
    expect(decodeMcpAgentActionInput({ agent: 'codex', action: 'remove' })).toEqual({
      agent: 'codex',
      action: 'remove'
    })
  })

  it.each([
    ['undefined', undefined],
    ['an array', ['claude', 'register']],
    ['an unknown agent', { agent: 'cursor', action: 'register' }],
    ['an unknown action', { agent: 'claude', action: 'add --scope project' }],
    ['a token-like field only', { token: 'x' }]
  ])('refuses %s', (_label, value) => {
    expect(decodeMcpAgentActionInput(value)).toBeNull()
  })

  it('drops anything the renderer adds, such as a command', () => {
    expect(
      decodeMcpAgentActionInput({ agent: 'claude', action: 'register', command: 'rm -rf /' })
    ).toEqual({ agent: 'claude', action: 'register' })
  })
})
