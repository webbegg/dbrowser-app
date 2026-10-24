import { describe, expect, it } from 'vitest'

import {
  buildPullRequestReviewRequest,
  decodePullRequestReviewAnswer,
  pullRequestReviewsPath
} from './gitHubPullRequestReview'

const HEAD = 'c'.repeat(40)

describe('pullRequestReviewsPath', () => {
  it('names the reviews of one pull request, owner and name encoded', () => {
    expect(pullRequestReviewsPath({ owner: 'acme', name: 'web.app' }, 7)).toBe(
      'repos/acme/web.app/pulls/7/reviews'
    )
    expect(pullRequestReviewsPath({ owner: 'a c', name: 'b/c' }, 7)).toBe(
      'repos/a%20c/b%2Fc/pulls/7/reviews'
    )
  })
})

describe('buildPullRequestReviewRequest', () => {
  it('sends the verdict, the summary and the head the comments were written on', () => {
    expect(
      buildPullRequestReviewRequest({
        headSha: HEAD,
        event: 'APPROVE',
        body: 'Ship it.',
        comments: []
      })
    ).toEqual({ commit_id: HEAD, event: 'APPROVE', body: 'Ship it.', comments: [] })
  })

  it('places a one-line comment on its line and side', () => {
    expect(
      buildPullRequestReviewRequest({
        headSha: HEAD,
        event: 'COMMENT',
        body: '',
        comments: [{ path: 'src/app.ts', line: 4, side: 'right', body: 'Why?' }]
      }).comments
    ).toEqual([{ path: 'src/app.ts', line: 4, side: 'RIGHT', body: 'Why?' }])
  })

  it('places a comment on a removed line on the left', () => {
    expect(
      buildPullRequestReviewRequest({
        headSha: HEAD,
        event: 'REQUEST_CHANGES',
        body: 'Keep this.',
        comments: [{ path: 'old.ts', line: 9, side: 'left', body: 'Still needed.' }]
      }).comments
    ).toEqual([{ path: 'old.ts', line: 9, side: 'LEFT', body: 'Still needed.' }])
  })

  it('spans a range from its first line, on the same side', () => {
    expect(
      buildPullRequestReviewRequest({
        headSha: HEAD,
        event: 'COMMENT',
        body: '',
        comments: [{ path: 'a.ts', line: 6, startLine: 3, side: 'left', body: 'All of these.' }]
      }).comments
    ).toEqual([
      {
        path: 'a.ts',
        start_line: 3,
        start_side: 'LEFT',
        line: 6,
        side: 'LEFT',
        body: 'All of these.'
      }
    ])
  })

  it('sends a range of one line as that line', () => {
    expect(
      buildPullRequestReviewRequest({
        headSha: HEAD,
        event: 'COMMENT',
        body: '',
        comments: [{ path: 'a.ts', line: 6, startLine: 6, side: 'right', body: 'This.' }]
      }).comments
    ).toEqual([{ path: 'a.ts', line: 6, side: 'RIGHT', body: 'This.' }])
  })
})

describe('decodePullRequestReviewAnswer', () => {
  it('reads the state GitHub gave the review', () => {
    expect(
      decodePullRequestReviewAnswer(JSON.stringify({ id: 80, state: 'CHANGES_REQUESTED' }))
    ).toEqual({ state: 'CHANGES_REQUESTED' })
    expect(decodePullRequestReviewAnswer(JSON.stringify({ id: 81, state: 'APPROVED' }))).toEqual({
      state: 'APPROVED'
    })
  })

  it('answers no state for a state it does not know, and null for anything not a review', () => {
    expect(decodePullRequestReviewAnswer(JSON.stringify({ id: 80, state: 'NEW' }))).toEqual({
      state: null
    })
    expect(decodePullRequestReviewAnswer('[]')).toBeNull()
    expect(decodePullRequestReviewAnswer('not json')).toBeNull()
    expect(decodePullRequestReviewAnswer(JSON.stringify({ state: 'APPROVED' }))).toBeNull()
  })
})
