import { describe, expect, it } from 'vitest'

import {
  PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH,
  decodePullRequestReplyToReviewThreadInput,
  decodePullRequestSetReviewThreadResolvedInput
} from './pullRequestReviewThreads'

const TARGET = { projectId: 'web', repository: 'acme/web', number: 7, threadId: 'PRRT_kwDOAbc-1_=' }
const REPLY = { ...TARGET, body: '  Looks good.\n' }
const RESOLVE = { ...TARGET, resolved: true }

const BAD_TARGETS: ReadonlyArray<[string, Record<string, unknown>]> = [
  ['a repository not owner/name', { repository: 'acme' }],
  ['a number given as text', { number: '7' }],
  ['a number that is not a positive integer', { number: 0 }],
  ['an empty project', { projectId: '' }],
  ['no thread', { threadId: undefined }],
  ['an empty thread', { threadId: '' }],
  ['a thread that is not text', { threadId: 7 }],
  ['a thread with GraphQL in it', { threadId: 'PRRT_x") { id } #' }],
  ['a thread with a space', { threadId: 'PRRT x' }],
  ['a thread id too long to be one', { threadId: 'P'.repeat(201) }]
]

describe('decodePullRequestReplyToReviewThreadInput', () => {
  it('keeps a well-formed reply as it came, body untrimmed', () => {
    expect(decodePullRequestReplyToReviewThreadInput(REPLY)).toEqual(REPLY)
  })

  it('drops fields it does not know, a token included', () => {
    expect(
      decodePullRequestReplyToReviewThreadInput({ ...REPLY, token: 'ghp_x', refresh: true })
    ).toEqual(REPLY)
  })

  it('takes a body as long as GitHub allows, and no longer', () => {
    const longest = 'x'.repeat(PULL_REQUEST_REVIEW_REPLY_MAX_LENGTH)
    expect(decodePullRequestReplyToReviewThreadInput({ ...REPLY, body: longest }).body).toBe(
      longest
    )
    expect(() =>
      decodePullRequestReplyToReviewThreadInput({ ...REPLY, body: `${longest}x` })
    ).toThrow(TypeError)
  })

  it.each([
    ['no input', null],
    ['a list instead of a reply', []],
    ['no body', { ...TARGET }],
    ['a blank body', { ...REPLY, body: ' \n\t ' }],
    ['a body that is not text', { ...REPLY, body: ['hi'] }],
    ...BAD_TARGETS.map(([label, patch]): [string, unknown] => [label, { ...REPLY, ...patch }])
  ])('refuses %s', (_label, input) => {
    expect(() => decodePullRequestReplyToReviewThreadInput(input)).toThrow(TypeError)
  })
})

describe('decodePullRequestSetReviewThreadResolvedInput', () => {
  it('keeps a well-formed request, either way', () => {
    expect(decodePullRequestSetReviewThreadResolvedInput({ ...RESOLVE, token: 'x' })).toEqual(
      RESOLVE
    )
    expect(
      decodePullRequestSetReviewThreadResolvedInput({ ...RESOLVE, resolved: false }).resolved
    ).toBe(false)
  })

  it.each([
    ['no input', null],
    ['no state', { ...TARGET }],
    ['a state given as text', { ...RESOLVE, resolved: 'true' }],
    ...BAD_TARGETS.map(([label, patch]): [string, unknown] => [label, { ...RESOLVE, ...patch }])
  ])('refuses %s', (_label, input) => {
    expect(() => decodePullRequestSetReviewThreadResolvedInput(input)).toThrow(TypeError)
  })
})
