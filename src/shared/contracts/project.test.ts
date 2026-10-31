import { describe, expect, it } from 'vitest'

import { MAX_PROJECT_ID_LENGTH, decodeProject, decodeProjectList, isProjectId } from './project'

const valid = {
  id: 'p1',
  title: 'app',
  workspaceRoot: '/repo/app',
  createdAt: '2026-10-14T12:00:00.000Z',
  lastOpenedAt: '2026-10-14T12:00:00.000Z'
}

describe('decodeProject', () => {
  it('accepts a complete record and drops unknown fields', () => {
    expect(decodeProject({ ...valid, extra: true })).toEqual(valid)
  })

  it('rejects records with missing or empty required fields', () => {
    expect(decodeProject(null)).toBeNull()
    expect(decodeProject([])).toBeNull()
    expect(decodeProject({ ...valid, id: '' })).toBeNull()
    expect(decodeProject({ ...valid, workspaceRoot: 3 })).toBeNull()
  })

  it('falls back to createdAt when lastOpenedAt is missing', () => {
    expect(decodeProject({ ...valid, lastOpenedAt: undefined })?.lastOpenedAt).toBe(valid.createdAt)
  })
})

describe('decodeProjectList', () => {
  it('keeps valid entries and skips invalid ones', () => {
    expect(decodeProjectList({ projects: [valid, { id: 'broken' }] })).toEqual([valid])
  })

  it('returns an empty list for unexpected shapes', () => {
    expect(decodeProjectList(null)).toEqual([])
    expect(decodeProjectList({ projects: 'nope' })).toEqual([])
    expect(decodeProjectList([valid])).toEqual([])
  })
})

describe('isProjectId', () => {
  it('takes a non-empty id up to the length limit, and nothing else', () => {
    expect(isProjectId('p1')).toBe(true)
    expect(isProjectId('x'.repeat(MAX_PROJECT_ID_LENGTH))).toBe(true)
    expect(isProjectId('x'.repeat(MAX_PROJECT_ID_LENGTH + 1))).toBe(false)
    expect(isProjectId('')).toBe(false)
    expect(isProjectId(7)).toBe(false)
    expect(isProjectId(null)).toBe(false)
  })
})
