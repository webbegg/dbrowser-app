import { describe, expect, it } from 'vitest'

import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import { applyPreviewState, emptyPreviewEntry, previewZoomPercent } from './previewStore.logic'

const PAGE: PreviewState = {
  ...detachedPreviewState('project-1'),
  attached: true,
  url: 'http://localhost:5173/',
  title: 'App'
}

describe('emptyPreviewEntry', () => {
  it('starts detached at 100% with no error', () => {
    expect(emptyPreviewEntry('project-1')).toEqual({
      state: detachedPreviewState('project-1'),
      error: null
    })
  })
})

describe('applyPreviewState', () => {
  it('replaces the state and keeps the error', () => {
    const entry = { ...emptyPreviewEntry('project-1'), error: 'x' }
    expect(applyPreviewState(entry, PAGE)).toEqual({ state: PAGE, error: 'x' })
  })

  it('returns the same entry for an equal state', () => {
    const entry = applyPreviewState(emptyPreviewEntry('project-1'), PAGE)
    expect(applyPreviewState(entry, { ...PAGE })).toBe(entry)
  })

  it('compares load failures by value', () => {
    const failure = { url: 'http://a/', code: -102, description: 'ERR_CONNECTION_REFUSED' }
    const entry = applyPreviewState(emptyPreviewEntry('project-1'), { ...PAGE, failure })
    expect(applyPreviewState(entry, { ...PAGE, failure: { ...failure } })).toBe(entry)
    expect(applyPreviewState(entry, { ...PAGE, failure: null })).not.toBe(entry)
  })
})

describe('previewZoomPercent', () => {
  it.each([
    [1, '100%'],
    [1.1, '110%'],
    [0.33, '33%'],
    [0.67, '67%'],
    [2.5, '250%']
  ])('labels %d as %s', (factor, label) => {
    expect(previewZoomPercent(factor)).toBe(label)
  })
})
