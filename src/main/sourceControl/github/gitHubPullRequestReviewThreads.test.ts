import { describe, expect, it } from 'vitest'

import {
  REVIEW_THREAD_COMMENTS_PER_THREAD,
  REVIEW_THREADS_PAGE_SIZE,
  buildReplyToReviewThreadMutation,
  buildSetReviewThreadResolvedMutation,
  decodePullRequestReviewThreadsPage,
  pullRequestReviewThreadsGraphQlQuery
} from './gitHubPullRequestReviewThreads'

function page(
  nodes: unknown,
  pageInfo: unknown = { hasNextPage: false, endCursor: null }
): unknown {
  return { data: { repository: { pullRequest: { reviewThreads: { pageInfo, nodes } } } } }
}

const COMMENT = {
  id: 'PRRC_1',
  author: { login: 'octo', avatarUrl: 'https://avatars.githubusercontent.com/u/1' },
  body: 'Why **this**?',
  createdAt: '2026-10-20T10:00:00Z',
  url: 'https://github.com/acme/web/pull/7#discussion_r1'
}

const THREAD = {
  id: 'PRRT_1',
  path: 'src/app.ts',
  line: 12,
  startLine: 10,
  originalLine: 11,
  diffSide: 'RIGHT',
  isResolved: false,
  isOutdated: false,
  viewerCanReply: true,
  viewerCanResolve: true,
  viewerCanUnresolve: false,
  comments: { totalCount: 1, nodes: [COMMENT] }
}

describe('pullRequestReviewThreadsGraphQlQuery', () => {
  it('asks for a page of threads with where they sit, what the reader may do, and their comments', () => {
    const query = pullRequestReviewThreadsGraphQlQuery()
    expect(query).toContain('$after: String')
    expect(query).toContain('pullRequest(number: $number)')
    expect(query).toContain(`reviewThreads(first: ${REVIEW_THREADS_PAGE_SIZE}, after: $after)`)
    expect(query).toContain('pageInfo { hasNextPage endCursor }')
    for (const field of [
      'path',
      'line',
      'startLine',
      'originalLine',
      'diffSide',
      'isResolved',
      'isOutdated',
      'viewerCanReply',
      'viewerCanResolve',
      'viewerCanUnresolve'
    ]) {
      expect(query).toMatch(new RegExp(`\\b${field}\\b`))
    }
    expect(query).toContain(`comments(first: ${REVIEW_THREAD_COMMENTS_PER_THREAD})`)
    expect(query).toContain('totalCount')
    expect(query).toContain('nodes { id author { login avatarUrl } body createdAt url }')
  })
})

describe('decodePullRequestReviewThreadsPage', () => {
  it('reads each thread, its comments and where the next page starts', () => {
    expect(
      decodePullRequestReviewThreadsPage(page([THREAD], { hasNextPage: true, endCursor: 'Y3Vy' }))
    ).toEqual({
      threads: [
        {
          id: 'PRRT_1',
          path: 'src/app.ts',
          line: 12,
          startLine: 10,
          originalLine: 11,
          side: 'right',
          isResolved: false,
          isOutdated: false,
          viewerCanReply: true,
          viewerCanResolve: true,
          viewerCanUnresolve: false,
          comments: [
            {
              id: 'PRRC_1',
              author: {
                login: 'octo',
                name: null,
                avatarUrl: 'https://avatars.githubusercontent.com/u/1'
              },
              body: 'Why **this**?',
              createdAt: '2026-10-20T10:00:00Z',
              url: 'https://github.com/acme/web/pull/7#discussion_r1'
            }
          ],
          commentCount: 1
        }
      ],
      nextCursor: 'Y3Vy'
    })
  })

  it('keeps an outdated thread with no line, on the left side, and a deleted author as null', () => {
    const decoded = decodePullRequestReviewThreadsPage(
      page([
        {
          ...THREAD,
          line: null,
          startLine: null,
          diffSide: 'LEFT',
          isOutdated: true,
          isResolved: true,
          comments: { totalCount: 70, nodes: [{ ...COMMENT, author: null, url: null }] }
        }
      ])
    )
    expect(decoded?.threads[0]).toMatchObject({
      line: null,
      startLine: null,
      originalLine: 11,
      side: 'left',
      isOutdated: true,
      isResolved: true,
      commentCount: 70,
      comments: [{ author: null, url: null }]
    })
    expect(decoded?.nextCursor).toBeNull()
  })

  it('reads what GitHub leaves out as the least the reader may do', () => {
    const decoded = decodePullRequestReviewThreadsPage(
      page([
        {
          id: 'PRRT_2',
          path: 'a.ts',
          line: 0,
          startLine: -1,
          originalLine: 'x',
          comments: { nodes: [COMMENT] }
        }
      ])
    )
    expect(decoded?.threads[0]).toEqual({
      id: 'PRRT_2',
      path: 'a.ts',
      line: null,
      startLine: null,
      originalLine: null,
      side: 'right',
      isResolved: false,
      isOutdated: false,
      viewerCanReply: false,
      viewerCanResolve: false,
      viewerCanUnresolve: false,
      comments: [expect.objectContaining({ id: 'PRRC_1' })],
      commentCount: 1
    })
  })

  it('skips threads and comments it cannot read, and threads with no comment left', () => {
    const decoded = decodePullRequestReviewThreadsPage(
      page([
        null,
        { ...THREAD, id: '' },
        { ...THREAD, id: 'PRRT_no_path', path: null },
        { ...THREAD, id: 'PRRT_empty', comments: { totalCount: 0, nodes: [] } },
        {
          ...THREAD,
          id: 'PRRT_mixed',
          comments: {
            totalCount: 3,
            nodes: [
              COMMENT,
              { ...COMMENT, id: null },
              { ...COMMENT, id: 'PRRC_no_date', createdAt: 7 },
              { ...COMMENT, id: 'PRRC_no_body', body: null }
            ]
          }
        }
      ])
    )
    expect(decoded?.threads.map((thread) => thread.id)).toEqual(['PRRT_mixed'])
    expect(decoded?.threads[0]?.comments.map((comment) => [comment.id, comment.body])).toEqual([
      ['PRRC_1', 'Why **this**?'],
      ['PRRC_no_body', '']
    ])
  })

  it('answers null when GitHub has no such pull request or no thread list', () => {
    expect(decodePullRequestReviewThreadsPage(null)).toBeNull()
    expect(decodePullRequestReviewThreadsPage({ data: { repository: null } })).toBeNull()
    expect(
      decodePullRequestReviewThreadsPage({ data: { repository: { pullRequest: null } } })
    ).toBeNull()
    expect(
      decodePullRequestReviewThreadsPage({ data: { repository: { pullRequest: {} } } })
    ).toBeNull()
  })

  it('stops paging at a page that says there is more but names no cursor', () => {
    expect(
      decodePullRequestReviewThreadsPage(page([THREAD], { hasNextPage: true }))?.nextCursor
    ).toBeNull()
  })
})

describe('review thread mutations', () => {
  it('replies with the thread and the body as variables, never in the document', () => {
    const body = '"}) { x } $threadId\n```\n'
    const mutation = buildReplyToReviewThreadMutation('PRRT_1', body)
    expect(mutation.variables).toEqual({ threadId: 'PRRT_1', body })
    expect(mutation.query).toBe(
      `mutation($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
    comment { id }
  }
}`
    )
    expect(mutation.query).not.toContain('PRRT_1')
  })

  it('resolves and unresolves the thread named by a variable', () => {
    expect(buildSetReviewThreadResolvedMutation('PRRT_1', true)).toEqual({
      query: `mutation($threadId: ID!) {
  resolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`,
      variables: { threadId: 'PRRT_1' }
    })
    expect(buildSetReviewThreadResolvedMutation('PRRT_1', false)).toEqual({
      query: `mutation($threadId: ID!) {
  unresolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`,
      variables: { threadId: 'PRRT_1' }
    })
  })
})
