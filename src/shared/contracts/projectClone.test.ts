import { describe, expect, it } from 'vitest'

import { projectCloneDisplayName, projectCloneProgressSummary } from './projectClone'

describe('projectCloneDisplayName', () => {
  it('names a clone after the folder it clones into', () => {
    expect(projectCloneDisplayName({ destinationPath: '/Users/me/projects/app' })).toBe('app')
    expect(projectCloneDisplayName({ destinationPath: 'C:\\work\\app\\' })).toBe('app')
  })
})

describe('projectCloneProgressSummary', () => {
  it('joins the stage label, percent and transfer detail', () => {
    expect(
      projectCloneProgressSummary({
        stage: 'receiving',
        percent: 45,
        detail: '12.3 MiB | 5.0 MiB/s'
      })
    ).toBe('Receiving objects · 45% · 12.3 MiB | 5.0 MiB/s')
  })

  it('shows only the stage before git reports a counter', () => {
    expect(projectCloneProgressSummary({ stage: 'connecting', percent: null, detail: null })).toBe(
      'Connecting'
    )
    expect(projectCloneProgressSummary({ stage: 'checkout', percent: 100, detail: null })).toBe(
      'Checking out files · 100%'
    )
  })
})
