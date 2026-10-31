import { describe, expect, it } from 'vitest'

import { decodeActiveWorkspaceSnapshot, decodeWorkspaceTargetInput } from './activeWorkspace'
import { MAX_PROJECT_ID_LENGTH } from './project'

describe('decodeWorkspaceTargetInput', () => {
  it('accepts a project id or null', () => {
    expect(decodeWorkspaceTargetInput({ projectId: 'project-1' })).toEqual({
      projectId: 'project-1'
    })
    expect(decodeWorkspaceTargetInput({ projectId: null })).toEqual({ projectId: null })
  })

  it('rejects anything else', () => {
    expect(decodeWorkspaceTargetInput('project-1')).toBeNull()
    expect(decodeWorkspaceTargetInput({})).toBeNull()
    expect(decodeWorkspaceTargetInput({ projectId: '' })).toBeNull()
    expect(decodeWorkspaceTargetInput({ projectId: 7 })).toBeNull()
    expect(
      decodeWorkspaceTargetInput({ projectId: 'x'.repeat(MAX_PROJECT_ID_LENGTH + 1) })
    ).toBeNull()
  })
})

describe('decodeActiveWorkspaceSnapshot', () => {
  it('accepts a project id or null, and drops malformed pushes', () => {
    expect(decodeActiveWorkspaceSnapshot({ activeProjectId: 'web' })).toEqual({
      activeProjectId: 'web'
    })
    expect(decodeActiveWorkspaceSnapshot({ activeProjectId: null })).toEqual({
      activeProjectId: null
    })
    expect(decodeActiveWorkspaceSnapshot({ activeProjectId: 3 })).toBeNull()
    expect(decodeActiveWorkspaceSnapshot(null)).toBeNull()
  })
})
