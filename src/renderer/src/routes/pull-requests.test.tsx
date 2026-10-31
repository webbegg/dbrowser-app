import { describe, expect, it } from 'vitest'

import { hasListControls, listScopeSearch, validatePullRequestsSearch } from './pull-requests'

const SELECTION = {
  selectedProjectId: 'p1',
  selectedRepository: 'owner/repo',
  selectedNumber: 7
}

describe('validatePullRequestsSearch', () => {
  it('keeps the list controls as before', () => {
    expect(
      validatePullRequestsSearch({
        involvement: 'reviewing',
        state: 'closed',
        sort: 'updated',
        host: 'github.com',
        q: 'fix',
        draft: 'hide',
        review: 'approved',
        checks: 'failing',
        author: 'octocat',
        labels: ['bug', 'Bug', 'ui'],
        unknown: 'dropped'
      })
    ).toEqual({
      involvement: 'reviewing',
      state: 'closed',
      sort: 'updated',
      host: 'github.com',
      q: 'fix',
      draft: 'hide',
      review: 'approved',
      checks: 'failing',
      author: 'octocat',
      labels: ['bug', 'ui']
    })
  })

  it('drops a project filter: the list is always the active workspace', () => {
    expect(validatePullRequestsSearch({ state: 'closed', projectId: 'p1' })).toEqual({
      state: 'closed'
    })
  })

  it('keeps a valid selection beside the list controls', () => {
    expect(validatePullRequestsSearch({ state: 'closed', ...SELECTION })).toEqual({
      state: 'closed',
      ...SELECTION
    })
  })

  it('drops a selection that does not decode, and keeps the list', () => {
    expect(
      validatePullRequestsSearch({ state: 'closed', ...SELECTION, selectedRepository: 'bad repo' })
    ).toEqual({ state: 'closed' })
    expect(validatePullRequestsSearch({ ...SELECTION, selectedNumber: 'seven' })).toEqual({})
  })
})

describe('validatePullRequestsSearch hostile selections', () => {
  // Regression inputs from the T2 independent verification.
  it.each([
    { selectedNumber: '-1' },
    { selectedNumber: '0' },
    { selectedNumber: '1e3' },
    { selectedNumber: '99999999999999999' },
    { selectedNumber: 1.5 },
    { selectedNumber: Number.MAX_SAFE_INTEGER + 2 },
    { selectedNumber: ' 1' },
    { selectedNumber: '١' },
    { selectedNumber: undefined },
    { selectedProjectId: '' },
    { selectedProjectId: 'p'.repeat(201) },
    { selectedProjectId: ['p'] },
    { selectedRepository: 'o/r/x' },
    { selectedRepository: 'o/r\n' },
    { selectedRepository: 'evil.com/o/r' },
    { selectedRepository: '../../etc' }
  ])('drops the selection %o', (override) => {
    expect(validatePullRequestsSearch({ ...SELECTION, ...override })).toEqual({})
  })
})

describe('listScopeSearch', () => {
  it('changes the list controls without closing the open pull request', () => {
    expect(
      listScopeSearch(
        { involvement: 'all', state: 'merged', q: 'x' },
        { state: 'open', ...SELECTION }
      )
    ).toEqual({ involvement: 'all', state: 'merged', q: 'x', ...SELECTION })
  })

  it('writes only the list controls when nothing is open', () => {
    expect(listScopeSearch({ involvement: 'authored', state: 'open', sort: 'ready' }, {})).toEqual({
      involvement: 'authored',
      state: 'open'
    })
  })
})

describe('hasListControls', () => {
  it('treats a link that only selects a pull request as a bare list', () => {
    expect(hasListControls({})).toBe(false)
    expect(hasListControls(SELECTION)).toBe(false)
    expect(hasListControls({ state: 'closed', ...SELECTION })).toBe(true)
  })
})
