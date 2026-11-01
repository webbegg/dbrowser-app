import { describe, expect, it, vi } from 'vitest'

import { createWorkspaceReviews } from './workspaceReviews'

describe('workspaceReviews', () => {
  it('knows a review is open while a window reports one for the workspace', () => {
    const reviews = createWorkspaceReviews()
    expect(reviews.isOpen('web')).toBe(false)

    reviews.report(1, 'web')
    expect(reviews.isOpen('web')).toBe(true)
    expect(reviews.isOpen('api')).toBe(false)

    reviews.report(1, null)
    expect(reviews.isOpen('web')).toBe(false)
  })

  it('keeps a review open while any window still holds one', () => {
    const reviews = createWorkspaceReviews()
    reviews.report(1, 'web')
    reviews.report(2, 'web')

    reviews.forget(1)
    expect(reviews.isOpen('web')).toBe(true)
    reviews.forget(2)
    expect(reviews.isOpen('web')).toBe(false)
  })

  it('closes a workspace review in every window and tells the listeners', () => {
    const reviews = createWorkspaceReviews()
    const closed = vi.fn()
    const unsubscribe = reviews.subscribe(closed)
    reviews.report(1, 'web')
    reviews.report(2, 'api')

    reviews.close('web')
    expect(closed).toHaveBeenCalledWith('web')
    expect(reviews.isOpen('web')).toBe(false)
    expect(reviews.isOpen('api')).toBe(true)

    unsubscribe()
    reviews.close('api')
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('tells the listeners even when no window reported a review, so no draft is left', () => {
    const reviews = createWorkspaceReviews()
    const closed = vi.fn()
    reviews.subscribe(closed)

    reviews.close('web')
    expect(closed).toHaveBeenCalledWith('web')
  })
})
