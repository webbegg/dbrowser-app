import { describe, expect, it } from 'vitest'

import { MAX_MCP_PROJECT_ID_LENGTH, decodeMcpActiveProjectInput } from './mcp'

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
