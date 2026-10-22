import { describe, expect, it } from 'vitest'

import {
  PULL_REQUEST_VIEWED_MAX_PATHS,
  decodePullRequestSetFilesViewedInput
} from './pullRequestViewed'

const HEAD = 'a'.repeat(40)
const INPUT = {
  projectId: 'web',
  repository: 'acme/web',
  number: 7,
  paths: ['src/app.ts', 'docs/read me.md'],
  viewed: true,
  headSha: HEAD
}

describe('decodePullRequestSetFilesViewedInput', () => {
  it('keeps a well-formed request as it came, paths untrimmed', () => {
    expect(decodePullRequestSetFilesViewedInput({ ...INPUT, paths: [' spaced.ts '] })).toEqual({
      ...INPUT,
      paths: [' spaced.ts ']
    })
    expect(decodePullRequestSetFilesViewedInput({ ...INPUT, viewed: false }).viewed).toBe(false)
  })

  it('drops fields it does not know, a token included', () => {
    expect(
      decodePullRequestSetFilesViewedInput({ ...INPUT, token: 'ghp_x', refresh: true })
    ).toEqual(INPUT)
  })

  it.each([
    ['no input', null],
    ['a list instead of a request', []],
    ['a repository that is not text', { ...INPUT, repository: ['acme/web'] }],
    ['a number given as text', { ...INPUT, number: '7' }],
    ['a repository not owner/name', { ...INPUT, repository: 'acme' }],
    ['a number that is not a positive integer', { ...INPUT, number: 0 }],
    ['paths that are not a list', { ...INPUT, paths: 'src/app.ts' }],
    ['no paths', { ...INPUT, paths: [] }],
    [
      'too many paths',
      {
        ...INPUT,
        paths: Array.from({ length: PULL_REQUEST_VIEWED_MAX_PATHS + 1 }, (_, i) => `f${i}`)
      }
    ],
    ['an empty path', { ...INPUT, paths: [''] }],
    ['a path that is not text', { ...INPUT, paths: [7] }],
    ['a path that is a list', { ...INPUT, paths: [['src/app.ts']] }],
    ['a path past 4096 characters', { ...INPUT, paths: ['a'.repeat(4097)] }],
    ['a path with a NUL', { ...INPUT, paths: ['a\u0000b'] }],
    ['viewed that is not a boolean', { ...INPUT, viewed: 'yes' }],
    ['viewed given as text', { ...INPUT, viewed: 'true' }],
    ['a head too short for a commit SHA', { ...INPUT, headSha: 'abc' }],
    ['a head that is not hexadecimal', { ...INPUT, headSha: 'g'.repeat(40) }],
    ['a head that is a list', { ...INPUT, headSha: [HEAD] }],
    ['a head that is not a commit SHA', { ...INPUT, headSha: 'main' }],
    ['an uppercase head', { ...INPUT, headSha: 'A'.repeat(40) }]
  ])('refuses %s', (_label, value) => {
    expect(() => decodePullRequestSetFilesViewedInput(value)).toThrow(TypeError)
  })

  it('takes the most paths one request may carry, a 4096-character path and a SHA-256 head', () => {
    const paths = Array.from({ length: PULL_REQUEST_VIEWED_MAX_PATHS }, (_, i) => `f${i}`)
    expect(decodePullRequestSetFilesViewedInput({ ...INPUT, paths }).paths).toHaveLength(100)
    expect(
      decodePullRequestSetFilesViewedInput({ ...INPUT, paths: ['a'.repeat(4096)] }).paths[0]
    ).toHaveLength(4096)
    expect(
      decodePullRequestSetFilesViewedInput({ ...INPUT, headSha: 'b'.repeat(64) }).headSha
    ).toBe('b'.repeat(64))
  })
})
