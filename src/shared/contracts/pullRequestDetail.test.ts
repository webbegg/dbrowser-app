import { describe, expect, it } from 'vitest'

import { decodePullRequestDetailInput } from './pullRequestDetail'

describe('decodePullRequestDetailInput', () => {
  it('accepts a project, an owner/name repository and a positive number', () => {
    expect(
      decodePullRequestDetailInput({ projectId: 'p1', repository: 'acme/web.app', number: 7 })
    ).toEqual({
      projectId: 'p1',
      repository: 'acme/web.app',
      number: 7
    })
    expect(
      decodePullRequestDetailInput({ projectId: 'p1', repository: 'a/b', number: 1, refresh: true })
    ).toEqual({ projectId: 'p1', repository: 'a/b', number: 1, refresh: true })
  })

  it.each([
    null,
    'x',
    { repository: 'a/b', number: 1 },
    { projectId: '', repository: 'a/b', number: 1 },
    { projectId: 'p'.repeat(201), repository: 'a/b', number: 1 },
    { projectId: 'p1', repository: 'a', number: 1 },
    { projectId: 'p1', repository: 'a/b c', number: 1 },
    { projectId: 'p1', repository: 'a/b"){x}', number: 1 },
    { projectId: 'p1', repository: '../etc/passwd', number: 1 },
    { projectId: 'p1', repository: 'acme/web/x', number: 1 },
    { projectId: 'p1', repository: 'a/b', number: 2 ** 53 },
    { projectId: 'p1', repository: 'a/b', number: 0 },
    { projectId: 'p1', repository: 'a/b', number: 1.5 },
    { projectId: 'p1', repository: 'a/b', number: '1' },
    { projectId: 'p1', repository: 'a/b', number: 1, refresh: 'yes' }
  ])('refuses %o', (input) => {
    expect(() => decodePullRequestDetailInput(input)).toThrow(TypeError)
  })
})
