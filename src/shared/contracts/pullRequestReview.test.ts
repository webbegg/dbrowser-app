import { describe, expect, it } from 'vitest'

import {
  PULL_REQUEST_REVIEW_BODY_MAX_LENGTH,
  PULL_REQUEST_REVIEW_MAX_COMMENTS,
  decodePullRequestSubmitReviewInput,
  pullRequestSubmitReviewRefusal,
  type PullRequestSubmitReviewInput
} from './pullRequestReview'

const HEAD = 'a'.repeat(40)
const COMMENT = { path: 'src/app.ts', line: 4, side: 'right' as const, body: 'Why this?' }
const REVIEW: PullRequestSubmitReviewInput = {
  projectId: 'web',
  repository: 'acme/web',
  number: 7,
  headSha: HEAD,
  event: 'COMMENT',
  body: '',
  comments: [COMMENT]
}

describe('decodePullRequestSubmitReviewInput', () => {
  it('keeps a well-formed review as it came, bodies untrimmed', () => {
    const review = {
      ...REVIEW,
      body: '  Overall fine.\n',
      comments: [COMMENT, { ...COMMENT, startLine: 2, line: 5, side: 'left' as const }]
    }
    expect(decodePullRequestSubmitReviewInput(review)).toEqual(review)
  })

  it('drops fields it does not know, a token included, in the review and its comments', () => {
    expect(
      decodePullRequestSubmitReviewInput({
        ...REVIEW,
        token: 'ghp_x',
        comments: [{ ...COMMENT, commit_id: 'b'.repeat(40), id: 'pending-1' }]
      })
    ).toEqual(REVIEW)
  })

  it('takes an approval with no body and no comments', () => {
    const approval = { ...REVIEW, event: 'APPROVE', comments: [] }
    expect(decodePullRequestSubmitReviewInput(approval)).toEqual(approval)
  })

  it('takes a comment or a change request with only a body', () => {
    for (const event of ['COMMENT', 'REQUEST_CHANGES'] as const) {
      const review = { ...REVIEW, event, body: 'Please split this.', comments: [] }
      expect(decodePullRequestSubmitReviewInput(review)).toEqual(review)
    }
  })

  it('takes a body as long as GitHub allows, and no longer', () => {
    const longest = 'x'.repeat(PULL_REQUEST_REVIEW_BODY_MAX_LENGTH)
    expect(decodePullRequestSubmitReviewInput({ ...REVIEW, body: longest }).body).toBe(longest)
    expect(() => decodePullRequestSubmitReviewInput({ ...REVIEW, body: `${longest}x` })).toThrow(
      TypeError
    )
    expect(() =>
      decodePullRequestSubmitReviewInput({
        ...REVIEW,
        comments: [{ ...COMMENT, body: `${longest}x` }]
      })
    ).toThrow(TypeError)
  })

  it(`takes up to ${PULL_REQUEST_REVIEW_MAX_COMMENTS} comments`, () => {
    const many = Array.from({ length: PULL_REQUEST_REVIEW_MAX_COMMENTS }, () => COMMENT)
    expect(decodePullRequestSubmitReviewInput({ ...REVIEW, comments: many }).comments).toHaveLength(
      PULL_REQUEST_REVIEW_MAX_COMMENTS
    )
    expect(() =>
      decodePullRequestSubmitReviewInput({ ...REVIEW, comments: [...many, COMMENT] })
    ).toThrow(TypeError)
  })

  it.each([
    ['no input', null],
    ['a list instead of a review', []],
    ['an event GitHub does not know', { ...REVIEW, event: 'PENDING' }],
    ['a lowercase event', { ...REVIEW, event: 'approve' }],
    ['no event', { ...REVIEW, event: undefined }],
    ['a body that is not text', { ...REVIEW, body: 7 }],
    ['an empty comment review', { ...REVIEW, body: '  \n', comments: [] }],
    ['an empty change request', { ...REVIEW, event: 'REQUEST_CHANGES', body: '', comments: [] }],
    ['comments that are not a list', { ...REVIEW, comments: COMMENT }],
    ['a head that is not a commit', { ...REVIEW, headSha: 'main' }],
    ['an uppercase head', { ...REVIEW, headSha: 'A'.repeat(40) }],
    ['no head', { ...REVIEW, headSha: undefined }],
    ['a repository not owner/name', { ...REVIEW, repository: 'acme' }],
    ['a number that is not a positive integer', { ...REVIEW, number: 0 }],
    ['a comment with no path', { ...REVIEW, comments: [{ ...COMMENT, path: '' }] }],
    ['a comment path with a NUL', { ...REVIEW, comments: [{ ...COMMENT, path: 'a\u0000b' }] }],
    ['a comment path too long', { ...REVIEW, comments: [{ ...COMMENT, path: 'p'.repeat(4097) }] }],
    ['a comment on line 0', { ...REVIEW, comments: [{ ...COMMENT, line: 0 }] }],
    ['a comment on a fractional line', { ...REVIEW, comments: [{ ...COMMENT, line: 1.5 }] }],
    ['a comment line given as text', { ...REVIEW, comments: [{ ...COMMENT, line: '4' }] }],
    ['a comment on an unknown side', { ...REVIEW, comments: [{ ...COMMENT, side: 'LEFT' }] }],
    ['a blank comment', { ...REVIEW, comments: [{ ...COMMENT, body: ' \t' }] }],
    ['a range that ends before it starts', { ...REVIEW, comments: [{ ...COMMENT, startLine: 5 }] }],
    ['a range starting on line 0', { ...REVIEW, comments: [{ ...COMMENT, startLine: 0 }] }],
    ['a comment that is not a record', { ...REVIEW, comments: ['src/app.ts:4'] }]
  ])('refuses %s', (_label, input) => {
    expect(() => decodePullRequestSubmitReviewInput(input)).toThrow(TypeError)
  })
})

describe('pullRequestSubmitReviewRefusal', () => {
  it('passes a review GitHub would take', () => {
    expect(pullRequestSubmitReviewRefusal(REVIEW)).toBeNull()
    expect(pullRequestSubmitReviewRefusal({ ...REVIEW, event: 'APPROVE', comments: [] })).toBeNull()
  })

  it('says what is missing from an empty comment or change request', () => {
    expect(pullRequestSubmitReviewRefusal({ ...REVIEW, comments: [] })).toBe(
      'Write a summary or at least one comment to send this review.'
    )
    expect(
      pullRequestSubmitReviewRefusal({ ...REVIEW, event: 'REQUEST_CHANGES', comments: [] })
    ).toBe('Write a summary or at least one comment to send this review.')
  })
})
