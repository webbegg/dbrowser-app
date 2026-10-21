import { describe, expect, it } from 'vitest'

import {
  buildSetFilesViewedMutation,
  decodePullRequestFilesViewedPage,
  pullRequestFilesViewedGraphQlQuery
} from './gitHubPullRequestViewed'

const HEAD = 'A'.repeat(40)

function page(
  nodes: unknown,
  pageInfo: unknown = { hasNextPage: false, endCursor: null },
  pullRequest: Record<string, unknown> = { id: 'PR_1', headRefOid: HEAD }
): unknown {
  return { data: { repository: { pullRequest: { ...pullRequest, files: { pageInfo, nodes } } } } }
}

describe('pullRequestFilesViewedGraphQlQuery', () => {
  it('asks for the node id, the head and a page of files with their viewed state', () => {
    const query = pullRequestFilesViewedGraphQlQuery()
    expect(query).toContain('$after: String')
    expect(query).toContain('pullRequest(number: $number)')
    expect(query).toMatch(/\bid\b/)
    expect(query).toContain('headRefOid')
    expect(query).toContain('files(first: 100, after: $after)')
    expect(query).toContain('pageInfo { hasNextPage endCursor }')
    expect(query).toContain('nodes { path viewerViewedState }')
  })
})

describe('decodePullRequestFilesViewedPage', () => {
  it('reads each file’s state, the head lowercased and where the next page starts', () => {
    expect(
      decodePullRequestFilesViewedPage(
        page(
          [
            { path: 'a.ts', viewerViewedState: 'VIEWED' },
            { path: 'b.ts', viewerViewedState: 'UNVIEWED' },
            { path: 'c.ts', viewerViewedState: 'DISMISSED' }
          ],
          { hasNextPage: true, endCursor: 'Y3Vy' }
        )
      )
    ).toEqual({
      nodeId: 'PR_1',
      headSha: 'a'.repeat(40),
      files: [
        { path: 'a.ts', state: 'viewed' },
        { path: 'b.ts', state: 'unviewed' },
        { path: 'c.ts', state: 'dismissed' }
      ],
      nextCursor: 'Y3Vy'
    })
  })

  it('reads a state GitHub may add later as unviewed, and skips nodes it cannot read', () => {
    expect(
      decodePullRequestFilesViewedPage(
        page([
          { path: 'a.ts', viewerViewedState: 'SOMETHING_NEW' },
          null,
          { path: '', viewerViewedState: 'VIEWED' },
          { path: 7, viewerViewedState: 'VIEWED' },
          { path: ' b.ts ', viewerViewedState: 'viewed' }
        ])
      )?.files
    ).toEqual([
      { path: 'a.ts', state: 'unviewed' },
      // The name is kept as GitHub gave it, spaces included.
      { path: ' b.ts ', state: 'viewed' }
    ])
  })

  it('has no next page once GitHub says so, or when it names no cursor', () => {
    expect(decodePullRequestFilesViewedPage(page([]))?.nextCursor).toBeNull()
    expect(
      decodePullRequestFilesViewedPage(page([], { hasNextPage: true, endCursor: null }))?.nextCursor
    ).toBeNull()
  })

  it.each([
    ['no body', null],
    ['no repository', { data: { repository: null } }],
    ['no pull request', { data: { repository: { pullRequest: null } } }],
    ['no node id', page([], undefined, { headRefOid: HEAD })],
    ['a head that is not a SHA', page([], undefined, { id: 'PR_1', headRefOid: 'main' })],
    [
      'no file connection',
      { data: { repository: { pullRequest: { id: 'PR_1', headRefOid: HEAD } } } }
    ]
  ])('answers null for %s', (_label, body) => {
    expect(decodePullRequestFilesViewedPage(body)).toBeNull()
  })
})

describe('buildSetFilesViewedMutation', () => {
  it('marks every path with its own aliased field, each path a variable', () => {
    const mutation = buildSetFilesViewedMutation('PR_1', ['a.ts', 'b "quoted" }.ts'], true)
    expect(mutation.query).toBe(
      [
        'mutation($pullRequestId: ID!, $f0_path: String!, $f1_path: String!) {',
        '  f0: markFileAsViewed(input: { pullRequestId: $pullRequestId, path: $f0_path }) { clientMutationId }',
        '  f1: markFileAsViewed(input: { pullRequestId: $pullRequestId, path: $f1_path }) { clientMutationId }',
        '}'
      ].join('\n')
    )
    // Nothing a path holds is written into the document.
    expect(mutation.query).not.toContain('quoted')
    expect(mutation.variables).toEqual({
      pullRequestId: 'PR_1',
      f0_path: 'a.ts',
      f1_path: 'b "quoted" }.ts'
    })
  })

  it('unmarks with unmarkFileAsViewed', () => {
    const mutation = buildSetFilesViewedMutation('PR_1', ['a.ts'], false)
    expect(mutation.query).toContain(
      'f0: unmarkFileAsViewed(input: { pullRequestId: $pullRequestId, path: $f0_path }) { clientMutationId }'
    )
    expect(mutation.query).not.toMatch(/\bmarkFileAsViewed/)
  })
})
