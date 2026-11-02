// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import {
  PULL_REQUEST_SEARCH_MAX_ROWS,
  buildPullRequestSearchQuery,
  decodePullRequestSearch,
  pullRequestSearchGraphQlQuery
} from './gitHubPullRequestSearch'

const base = {
  repositories: ['acme/web'],
  state: 'open',
  involvement: 'all',
  viewer: 'bilal'
} as const

describe('buildPullRequestSearchQuery', () => {
  it('reads the open tab of one repository, newest updated first', () => {
    expect(buildPullRequestSearchQuery(base)).toBe('is:pr is:open sort:updated-desc repo:acme/web')
  })

  it('reads Closed as closed and unmerged, and All as every state', () => {
    expect(buildPullRequestSearchQuery({ ...base, state: 'closed' })).toBe(
      'is:pr is:closed is:unmerged sort:updated-desc repo:acme/web'
    )
    expect(buildPullRequestSearchQuery({ ...base, state: 'all' })).toBe(
      'is:pr sort:updated-desc repo:acme/web'
    )
  })

  it('narrows to the author, and to merged on the merged tab', () => {
    expect(buildPullRequestSearchQuery({ ...base, state: 'merged', involvement: 'authored' })).toBe(
      'is:pr is:merged author:bilal sort:updated-desc repo:acme/web'
    )
    expect(buildPullRequestSearchQuery({ ...base, involvement: 'reviewing' })).toBe(
      'is:pr is:open review-requested:bilal sort:updated-desc repo:acme/web'
    )
  })

  it('narrows to one head branch, quoting a name that is not plain', () => {
    expect(buildPullRequestSearchQuery({ ...base, state: 'all', head: 'feat/crp-05' })).toBe(
      'is:pr head:feat/crp-05 sort:updated-desc repo:acme/web'
    )
    expect(buildPullRequestSearchQuery({ ...base, state: 'all', head: 'fix"ä repo:evil/x' })).toBe(
      'is:pr head:"fixä repo:evil/x" sort:updated-desc repo:acme/web'
    )
  })

  it('carries the words and every repository in one search', () => {
    expect(
      buildPullRequestSearchQuery({
        ...base,
        repositories: ['acme/web', 'acme/dbrowser'],
        state: 'closed',
        involvement: 'reviewing',
        query: 'pull requests page'
      })
    ).toBe(
      'is:pr is:closed is:unmerged review-requested:bilal "pull requests page" ' +
        'sort:updated-desc repo:acme/web repo:acme/dbrowser'
    )
  })

  it('keeps a searched-for qualifier inside the phrase', () => {
    expect(buildPullRequestSearchQuery({ ...base, query: 'x" is:merged repo:evil/repo' })).toBe(
      'is:pr is:open "x\\" is:merged repo:evil/repo" sort:updated-desc repo:acme/web'
    )
    expect(
      buildPullRequestSearchQuery({ ...base, query: '-- is:merged label:secret "widen me"' })
    ).toBe(
      String.raw`is:pr is:open "-- is:merged label:secret \"widen me\"" sort:updated-desc repo:acme/web`
    )
  })

  it('escapes a backslash before the quote it would otherwise let out', () => {
    expect(buildPullRequestSearchQuery({ ...base, query: String.raw`a\" is:merged` })).toBe(
      String.raw`is:pr is:open "a\\\" is:merged" sort:updated-desc repo:acme/web`
    )
  })

  it('quotes the filters a reader typed and drops a stray quote', () => {
    expect(
      buildPullRequestSearchQuery({
        ...base,
        filters: {
          draft: 'hide',
          review: 'changes-requested',
          checks: 'failing',
          labels: [['needs design'], ['quo"te']],
          excludedLabels: ['wip'],
          author: 'octocat'
        }
      })
    ).toBe(
      'is:pr is:open label:"needs design" label:"quote" -label:"wip" author:"octocat" ' +
        'draft:false review:changes_requested status:failure sort:updated-desc repo:acme/web'
    )
  })

  it('resolves an author filter of "me" to the viewer, not the literal word', () => {
    expect(buildPullRequestSearchQuery({ ...base, filters: { author: 'me' } })).toBe(
      'is:pr is:open author:"bilal" sort:updated-desc repo:acme/web'
    )
  })

  it('sends one label qualifier per group, its names joined the way GitHub ors them', () => {
    expect(
      buildPullRequestSearchQuery({
        ...base,
        filters: { labels: [['size:S', 'size:XS'], ['bug']] }
      })
    ).toBe('is:pr is:open label:"size:S","size:XS" label:"bug" sort:updated-desc repo:acme/web')
    expect(
      buildPullRequestSearchQuery({
        ...base,
        filters: { draft: 'only', review: 'none', labels: [['bug']], checks: 'passing' }
      })
    ).toBe(
      'is:pr is:open label:"bug" draft:true review:none status:success sort:updated-desc repo:acme/web'
    )
  })

  it('refuses a repository GitHub cannot address, and an empty set', () => {
    expect(buildPullRequestSearchQuery({ ...base, repositories: ['acme/web app'] })).toBeNull()
    expect(buildPullRequestSearchQuery({ ...base, repositories: ['acme'] })).toBeNull()
    expect(buildPullRequestSearchQuery({ ...base, repositories: [] })).toBeNull()
  })
})

describe('pullRequestSearchGraphQlQuery', () => {
  it('writes a clamped row count into one search document with the row fields', () => {
    const document = pullRequestSearchGraphQlQuery(500)
    expect(document).toContain(
      `search(query: $q, type: ISSUE, first: ${PULL_REQUEST_SEARCH_MAX_ROWS})`
    )
    expect(pullRequestSearchGraphQlQuery(0)).toContain('first: 1)')
    for (const field of [
      'number',
      'headRepository { nameWithOwner }',
      'headRefOid',
      'title',
      'url',
      'isDraft',
      'mergeable',
      'reviewDecision',
      'additions',
      'deletions',
      'repository { nameWithOwner }',
      'labels(first: 20) { nodes { name color } }',
      'statusCheckRollup { state }',
      'viewer { login }'
    ]) {
      expect(document).toContain(field)
    }
  })
})

function node(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: 7,
    title: 'Add the list',
    url: 'https://github.com/acme/web/pull/7',
    author: { __typename: 'User', login: 'octocat', avatarUrl: 'https://a/u', name: 'Mona' },
    headRefName: 'feat/list',
    baseRefName: 'main',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    reviewDecision: 'REVIEW_REQUIRED',
    latestReviews: { nodes: [] },
    additions: 12,
    deletions: 3,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T00:00:00Z',
    mergedAt: null,
    repository: { nameWithOwner: 'acme/web' },
    reviewRequests: { nodes: [{ requestedReviewer: { login: 'bilal' } }] },
    labels: { nodes: [{ name: 'bug', color: 'd73a4a' }, null] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
    ...overrides
  }
}

function page(nodes: unknown[], hasNextPage = false, viewer = 'bilal'): unknown {
  return { data: { viewer: { login: viewer }, search: { pageInfo: { hasNextPage }, nodes } } }
}

describe('decodePullRequestSearch', () => {
  it('maps a search row onto the fields a list row shows', () => {
    const decoded = decodePullRequestSearch(page([node()]))
    expect(decoded).toEqual({
      viewer: 'bilal',
      rawCount: 1,
      hasNextPage: false,
      items: [
        {
          repository: 'acme/web',
          number: 7,
          title: 'Add the list',
          url: 'https://github.com/acme/web/pull/7',
          author: { login: 'octocat', name: 'Mona', avatarUrl: 'https://a/u' },
          headBranch: 'feat/list',
          headRepository: null,
          headSha: null,
          baseBranch: 'main',
          state: 'open',
          isDraft: false,
          mergeability: 'mergeable',
          reviewDecision: 'review-required',
          additions: 12,
          deletions: 3,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-02T00:00:00Z',
          reviewRequestLogins: ['bilal'],
          labels: [{ name: 'bug', color: 'd73a4a' }],
          checksState: 'passing'
        }
      ]
    })
  })

  it("reads the head's repository and commit, in lowercase", () => {
    const decoded = decodePullRequestSearch(
      page([
        node({
          headRepository: { nameWithOwner: 'fork/web' },
          headRefOid: 'A'.repeat(40)
        }),
        node({ number: 8, headRepository: null, headRefOid: 'not-a-sha' })
      ])
    )
    expect(decoded?.items.map((item) => [item.headRepository, item.headSha])).toEqual([
      ['fork/web', 'a'.repeat(40)],
      [null, null]
    ])
  })

  it('reads merged from mergedAt, closed and conflicting from their enums', () => {
    const decoded = decodePullRequestSearch(
      page([
        node({ number: 1, state: 'CLOSED', mergedAt: '2026-10-03T00:00:00Z' }),
        node({ number: 2, state: 'CLOSED', mergeable: 'CONFLICTING' }),
        node({ number: 3, mergeable: 'UNKNOWN' })
      ])
    )
    expect(decoded?.items.map((item) => [item.state, item.mergeability])).toEqual([
      ['merged', 'mergeable'],
      ['closed', 'conflicting'],
      ['open', 'unknown']
    ])
  })

  it('falls back to the latest reviews when GitHub reports no verdict', () => {
    const decoded = decodePullRequestSearch(
      page([
        node({
          number: 1,
          reviewDecision: null,
          latestReviews: { nodes: [{ state: 'APPROVED' }] }
        }),
        node({
          number: 2,
          reviewDecision: null,
          latestReviews: { nodes: [{ state: 'APPROVED' }, { state: 'CHANGES_REQUESTED' }] }
        }),
        node({ number: 3, reviewDecision: null, latestReviews: { nodes: [] } }),
        node({ number: 4, reviewDecision: 'APPROVED' })
      ])
    )
    expect(decoded?.items.map((item) => item.reviewDecision)).toEqual([
      'approved',
      'changes-requested',
      null,
      'approved'
    ])
  })

  it('reads the check rollup as one word, and no checks as none', () => {
    const rollup = (state: string | null): Record<string, unknown> => ({
      commits: { nodes: [{ commit: { statusCheckRollup: state === null ? null : { state } } }] }
    })
    const decoded = decodePullRequestSearch(
      page([
        node({ number: 1, ...rollup('FAILURE') }),
        node({ number: 2, ...rollup('ERROR') }),
        node({ number: 3, ...rollup('PENDING') }),
        node({ number: 4, ...rollup('EXPECTED') }),
        node({ number: 5, ...rollup(null) })
      ])
    )
    expect(decoded?.items.map((item) => item.checksState)).toEqual([
      'failing',
      'failing',
      'pending',
      'pending',
      null
    ])
  })

  it('keeps team review requests apart from people, and a deleted author as null', () => {
    const decoded = decodePullRequestSearch(
      page([
        node({
          author: null,
          reviewRequests: { nodes: [{ requestedReviewer: { slug: 'core' } }] }
        })
      ])
    )
    expect(decoded?.items[0]?.author).toBeNull()
    expect(decoded?.items[0]?.reviewRequestLogins).toEqual([])
  })

  it('skips a node that is not a pull request without blanking the page', () => {
    const decoded = decodePullRequestSearch(page([{}, node(), { number: 'x' }], true))
    expect(decoded?.items.map((item) => item.number)).toEqual([7])
    expect(decoded?.rawCount).toBe(3)
    expect(decoded?.hasNextPage).toBe(true)
  })

  it('refuses a body that is not a search answer', () => {
    expect(decodePullRequestSearch(null)).toBeNull()
    expect(decodePullRequestSearch({ data: {} })).toBeNull()
    expect(decodePullRequestSearch('nope')).toBeNull()
  })
})
