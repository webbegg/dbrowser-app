// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import type { PullRequestListEntry } from '@shared/contracts/pullRequest'
import {
  collectPullRequestListFacets,
  filterPullRequestsByInvolvement,
  formatRelativeTimeLabel,
  groupPullRequestsByInvolvement,
  matchesPullRequestFilters,
  matchesPullRequestQuery,
  narrowPullRequestsToFilters,
  parsePullRequestQuery,
  pullRequestEntryKey,
  pullRequestLabelColor,
  rankPullRequestMatches,
  rankPullRequestsBlockedOnAuthor,
  rankPullRequestsBlockedOnReviewer,
  rankPullRequestsByMergeReadiness,
  scorePullRequestMatch,
  sortPullRequestGroups
} from './pullRequestList.logic'
import {
  CLEARED_PULL_REQUEST_LIST_FILTERS,
  pullRequestListPreferences,
  readPullRequestListPreferences,
  writePullRequestListPreferences
} from './pullRequestListPreferences'

const VIEWERS = { 'github.com': 'Bilal' } as const
const NO_VIEWERS = {} as const

function entry(
  overrides: Partial<PullRequestListEntry> & Pick<PullRequestListEntry, 'number'>
): PullRequestListEntry {
  return {
    provider: 'github',
    host: 'github.com',
    projectId: 'project-1',
    projectTitle: 'dbrowser',
    repository: 'acme/dbrowser',
    title: 'Add the pull requests page',
    url: `https://github.com/acme/dbrowser/pull/${overrides.number}`,
    author: { login: 'octocat', name: null, avatarUrl: null },
    headBranch: `feat/branch-${overrides.number}`,
    baseBranch: 'main',
    state: 'open',
    isDraft: false,
    mergeability: 'mergeable',
    additions: 1,
    deletions: 0,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-02T00:00:00Z',
    viewerReviewRequested: false,
    labels: [],
    ...overrides
  }
}

describe('pull request involvement filtering', () => {
  const entries = [
    entry({ number: 1, author: { login: 'Bilal', name: null, avatarUrl: null } }),
    entry({ number: 2, viewerReviewRequested: true }),
    entry({ number: 3 })
  ]

  it("matches the viewer's own pull requests case-insensitively", () => {
    expect(
      filterPullRequestsByInvolvement(entries, VIEWERS, 'authored').map((item) => item.number)
    ).toEqual([1])
  })

  it('returns nothing for Authored when the viewer is unknown', () => {
    expect(filterPullRequestsByInvolvement(entries, NO_VIEWERS, 'authored')).toEqual([])
  })

  it('uses the server-computed review-request flag for Reviewing', () => {
    expect(
      filterPullRequestsByInvolvement(entries, VIEWERS, 'reviewing').map((item) => item.number)
    ).toEqual([2])
  })

  it('leaves the superset untouched for All', () => {
    expect(filterPullRequestsByInvolvement(entries, VIEWERS, 'all')).toHaveLength(3)
  })

  it('keeps two hosts as two accounts', () => {
    const mixed = [
      entry({ number: 1, author: { login: 'Bilal', name: null, avatarUrl: null } }),
      entry({
        number: 2,
        host: 'github.acme.dev',
        author: { login: 'Bilal', name: null, avatarUrl: null }
      })
    ]
    expect(
      filterPullRequestsByInvolvement(mixed, VIEWERS, 'authored').map((item) => item.number)
    ).toEqual([1])
  })
})

describe('pull request grouping', () => {
  it('buckets authored above review-requested and drops empty groups', () => {
    const groups = groupPullRequestsByInvolvement(
      [
        entry({ number: 1, author: { login: 'bilal', name: null, avatarUrl: null } }),
        entry({ number: 2, viewerReviewRequested: true })
      ],
      VIEWERS
    )
    expect(groups.map((group) => [group.key, group.entries.length])).toEqual([
      ['authored', 1],
      ['reviewRequested', 1]
    ])
  })

  it('puts everything in Others when the viewer is unknown', () => {
    const groups = groupPullRequestsByInvolvement([entry({ number: 1 })], NO_VIEWERS)
    expect(groups.map((group) => group.key)).toEqual(['others'])
  })

  it('counts an authored pull request once, even with a review request on it', () => {
    const groups = groupPullRequestsByInvolvement(
      [
        entry({
          number: 1,
          author: { login: 'bilal', name: null, avatarUrl: null },
          viewerReviewRequested: true
        })
      ],
      VIEWERS
    )
    expect(groups.map((group) => group.key)).toEqual(['authored'])
  })
})

describe('pull request search', () => {
  const target = entry({
    number: 4711,
    title: 'Restore sidebar actions',
    headBranch: 'fix/sidebar'
  })

  it('matches the number with or without the leading hash', () => {
    expect(matchesPullRequestQuery(target, '#4711')).toBe(true)
    expect(matchesPullRequestQuery(target, '4711')).toBe(true)
  })

  it('matches title, branch and author case-insensitively', () => {
    expect(matchesPullRequestQuery(target, 'SIDEBAR')).toBe(true)
    expect(matchesPullRequestQuery(target, 'fix/side')).toBe(true)
    expect(matchesPullRequestQuery(target, 'octocat')).toBe(true)
  })

  it('ignores surrounding whitespace and rejects non-matches', () => {
    expect(matchesPullRequestQuery(target, '   ')).toBe(true)
    expect(matchesPullRequestQuery(target, 'kanban')).toBe(false)
  })
})

describe('carrying rows already read into filters nothing has answered yet', () => {
  const rows = [
    entry({ number: 1 }),
    entry({ number: 2, state: 'merged' }),
    entry({ number: 3, state: 'closed' }),
    entry({ number: 4, host: 'github.acme.dev' }),
    entry({ number: 5, projectId: 'project-2' })
  ]
  const everything = { state: 'all', host: undefined } as const

  it('never lets a merged pull request sit under Open', () => {
    expect(
      narrowPullRequestsToFilters(rows, { ...everything, state: 'open' }).map((row) => row.number)
    ).toEqual([1, 4, 5])
  })

  it('keeps only the state that was asked for', () => {
    expect(
      narrowPullRequestsToFilters(rows, { ...everything, state: 'merged' }).map((row) => row.number)
    ).toEqual([2])
  })

  it('narrows to one host', () => {
    expect(
      narrowPullRequestsToFilters(rows, { ...everything, host: 'github.acme.dev' }).map(
        (row) => row.number
      )
    ).toEqual([4])
  })

  it('holds on to everything when nothing narrows it', () => {
    expect(narrowPullRequestsToFilters(rows, everything)).toEqual(rows)
  })
})

describe('narrowing rows by the filters a host may not have applied', () => {
  const rows = [
    entry({ number: 1 }),
    entry({ number: 2, isDraft: true }),
    entry({ number: 3, reviewDecision: 'approved' }),
    entry({
      number: 4,
      labels: [{ name: 'Needs design', color: null }],
      author: { login: 'Hubot', name: null, avatarUrl: null },
      reviewDecision: 'changes-requested'
    })
  ]
  const narrow = (filters: Parameters<typeof matchesPullRequestFilters>[1]): number[] =>
    rows.filter((row) => matchesPullRequestFilters(row, filters)).map((row) => row.number)

  it('keeps or drops drafts as asked', () => {
    expect(narrow({ draft: 'only' })).toEqual([2])
    expect(narrow({ draft: 'hide' })).toEqual([1, 3, 4])
  })

  it('keeps the review state that was asked for, and no reviews means none at all', () => {
    expect(narrow({ review: 'approved' })).toEqual([3])
    expect(narrow({ review: 'changes-requested' })).toEqual([4])
    expect(narrow({ review: 'none' })).toEqual([1, 2])
  })

  it('matches labels and authors however either was capitalized', () => {
    expect(narrow({ labels: [['needs DESIGN']] })).toEqual([4])
    expect(narrow({ excludedLabels: ['needs design'] })).toEqual([1, 2, 3])
    expect(narrow({ author: 'hubot' })).toEqual([4])
  })

  it('resolves author:me and author:@me to the given viewer, case-insensitively', () => {
    const mine = entry({ number: 30, author: { login: 'Bilal', name: null, avatarUrl: null } })
    const theirs = entry({ number: 31, author: { login: 'Hubot', name: null, avatarUrl: null } })
    expect(matchesPullRequestFilters(mine, { author: 'me' }, 'bilal')).toBe(true)
    expect(matchesPullRequestFilters(theirs, { author: 'me' }, 'bilal')).toBe(false)
    expect(matchesPullRequestFilters(mine, { author: '@me' }, 'Bilal')).toBe(true)
  })

  it('compares author:me against the literal name when there is no viewer', () => {
    const literalMe = entry({ number: 34, author: { login: 'me', name: null, avatarUrl: null } })
    const someoneElse = entry({
      number: 35,
      author: { login: 'Bilal', name: null, avatarUrl: null }
    })
    expect(matchesPullRequestFilters(literalMe, { author: 'me' })).toBe(true)
    expect(matchesPullRequestFilters(someoneElse, { author: 'me' })).toBe(false)
  })

  it('takes a group of labels as an either-or, and two groups as an and', () => {
    const sized = [
      entry({ number: 10, labels: [{ name: 'size:S', color: null }] }),
      entry({ number: 11, labels: [{ name: 'size:XS', color: null }] }),
      entry({ number: 12, labels: [{ name: 'size:L', color: null }] })
    ]
    const kept = (labels: ReadonlyArray<ReadonlyArray<string>>): number[] =>
      sized.filter((row) => matchesPullRequestFilters(row, { labels })).map((row) => row.number)
    expect(kept([['size:S', 'size:XS']])).toEqual([10, 11])
    expect(kept([['size:XXL']])).toEqual([])

    const row = entry({
      number: 20,
      labels: [
        { name: 'size:S', color: null },
        { name: 'bug', color: null }
      ]
    })
    expect(matchesPullRequestFilters(row, { labels: [['size:S', 'size:XS'], ['bug']] })).toBe(true)
    expect(matchesPullRequestFilters(row, { labels: [['size:S'], ['wip']] })).toBe(false)
  })

  it('holds on to every row for the checks filter, which is the host’s to apply', () => {
    expect(narrow({ checks: 'passing' })).toEqual([1, 2, 3, 4])
  })
})

describe('reading qualifiers out of a typed query', () => {
  it('keeps quoted values whole and separates negation', () => {
    expect(parsePullRequestQuery('label:"needs design" -label:wip Fix the parser')).toEqual({
      text: 'Fix the parser',
      filters: { labels: [['needs design']], excludedLabels: ['wip'] }
    })
  })

  it('reads a comma-separated list as one group either name satisfies', () => {
    expect(parsePullRequestQuery('label:size:S,size:XS').filters.labels).toEqual([
      ['size:S', 'size:XS']
    ])
  })

  it('keeps the spaces in a quoted name of a list, and drops an empty part', () => {
    expect(parsePullRequestQuery('label:"needs design","wip"').filters.labels).toEqual([
      ['needs design', 'wip']
    ])
    expect(parsePullRequestQuery('label:a,,b').filters.labels).toEqual([['a', 'b']])
  })

  it('excludes every name of a negated list', () => {
    expect(parsePullRequestQuery('-label:a,b').filters).toEqual({ excludedLabels: ['a', 'b'] })
  })

  it('makes each label qualifier its own group, so the groups are an AND', () => {
    expect(parsePullRequestQuery('label:bug label:a,b').filters.labels).toEqual([
      ['bug'],
      ['a', 'b']
    ])
  })

  it("reads the scalar qualifiers in GitHub's own spelling", () => {
    expect(
      parsePullRequestQuery('author:octocat DRAFT:false review:changes_requested status:failure')
        .filters
    ).toEqual({
      author: 'octocat',
      draft: 'hide',
      review: 'changes-requested',
      checks: 'failing'
    })
    expect(parsePullRequestQuery('checks:passing draft:true review:none').filters).toEqual({
      checks: 'passing',
      draft: 'only',
      review: 'none'
    })
  })

  it('keeps author:me for the host to resolve, and ignores a negated author', () => {
    expect(parsePullRequestQuery('author:me').filters).toEqual({ author: 'me' })
    expect(parsePullRequestQuery('-author:me')).toEqual({ text: '-author:me', filters: {} })
  })

  it('leaves an unknown value and a stray colon as text, and reads an unknown key as a label', () => {
    const parsed = parsePullRequestQuery('milestone:v2 draft:maybe status: parser')
    expect(parsed.filters).toEqual({ labels: [['milestone:v2']] })
    expect(parsed.text).toBe('draft:maybe status: parser')
  })

  it('namespaces each bare part of an unknown key, and leaves a pasted link as text', () => {
    expect(parsePullRequestQuery('size:S,XS').filters.labels).toEqual([['size:S', 'size:XS']])
    expect(parsePullRequestQuery('-size:XXL').filters).toEqual({ excludedLabels: ['size:XXL'] })
    expect(parsePullRequestQuery('https://github.com/acme/web/pull/1')).toEqual({
      text: 'https://github.com/acme/web/pull/1',
      filters: {}
    })
  })

  it('reads a quoted name holding a comma as the one label it is', () => {
    expect(parsePullRequestQuery('label:"needs,triage"').filters.labels).toEqual([['needs,triage']])
    expect(parsePullRequestQuery('-label:"needs,triage"').filters.excludedLabels).toEqual([
      'needs,triage'
    ])
  })

  it('cuts a typed query back to what the contract carries', () => {
    const many = Array.from({ length: 14 }, (_, index) => `l${index}`).join(',')
    const long = 'x'.repeat(240)
    const parsed = parsePullRequestQuery(`label:${many} label:${long} author:${long}`)
    expect(parsed.filters.labels?.[0]).toHaveLength(10)
    expect(parsed.filters.labels?.[1]).toEqual(['x'.repeat(200)])
    expect(parsed.filters.author).toBe('x'.repeat(200))
  })

  it('cuts a namespaced label after its key is prefixed on', () => {
    const parsed = parsePullRequestQuery(`size:${'x'.repeat(240)}`)
    expect(parsed.filters.labels).toEqual([[`size:${'x'.repeat(240)}`.slice(0, 200)]])
  })

  it('answers an empty query with an empty everything', () => {
    expect(parsePullRequestQuery('   ')).toEqual({ text: '', filters: {} })
  })
})

describe('ranking what a search found', () => {
  const row = (
    overrides: Partial<PullRequestListEntry> & { number?: number }
  ): PullRequestListEntry => entry({ number: 1, ...overrides })

  it('puts the pull request whose title says it above one that merely mentions it', () => {
    const titled = row({
      number: 1,
      title: 'Add the welcome wizard',
      updatedAt: '2026-07-01T00:00:00Z'
    })
    const mentioned = row({ number: 2, title: 'Unrelated work', updatedAt: '2026-08-01T00:00:00Z' })
    expect(
      rankPullRequestMatches([mentioned, titled], 'welcome wizard').map((item) => item.number)
    ).toEqual([1, 2])
  })

  it('finds the words in any order, which is how people type them', () => {
    expect(
      scorePullRequestMatch(row({ title: 'The wizard that welcomes' }), 'welcome wizard')
    ).toBe(70)
    expect(scorePullRequestMatch(row({ title: 'A wizard, of sorts' }), 'welcome wizard')).toBe(30)
  })

  it('answers a number with the pull request that has it, and nothing else', () => {
    expect(scorePullRequestMatch(row({ number: 42 }), '#42')).toBe(100)
    expect(scorePullRequestMatch(row({ number: 42 }), '43')).toBe(0)
  })

  it('keeps recency where nothing tells two results apart', () => {
    const older = row({ number: 1, title: 'no match here', updatedAt: '2026-07-01T00:00:00Z' })
    const newer = row({ number: 2, title: 'none here either', updatedAt: '2026-08-01T00:00:00Z' })
    expect(rankPullRequestMatches([older, newer], 'wizard').map((item) => item.number)).toEqual([
      2, 1
    ])
  })

  it('leaves a listing with no search in the order it arrived', () => {
    const first = row({ number: 1, updatedAt: '2026-07-01T00:00:00Z' })
    const second = row({ number: 2, updatedAt: '2026-08-01T00:00:00Z' })
    expect(rankPullRequestMatches([first, second], '  ')).toEqual([first, second])
  })
})

describe('default merge-readiness ranking', () => {
  it('puts ready work first, finished work after open work, and every conflict last', () => {
    const conflict = entry({
      number: 1,
      mergeability: 'conflicting',
      checksState: 'passing',
      reviewDecision: 'approved',
      updatedAt: '2026-09-01T00:00:00Z'
    })
    const other = entry({ number: 2, checksState: 'pending', updatedAt: '2026-08-01T00:00:00Z' })
    const green = entry({
      number: 3,
      checksState: 'passing',
      reviewDecision: 'review-required',
      updatedAt: '2026-07-01T00:00:00Z'
    })
    const approved = entry({
      number: 4,
      checksState: 'passing',
      reviewDecision: 'approved',
      additions: 1_000,
      updatedAt: '2026-06-01T00:00:00Z'
    })
    const draft = entry({
      number: 5,
      isDraft: true,
      checksState: 'passing',
      reviewDecision: 'approved',
      updatedAt: '2026-09-02T00:00:00Z'
    })
    const finished = entry({
      number: 6,
      state: 'merged',
      checksState: 'passing',
      reviewDecision: 'approved',
      updatedAt: '2026-09-03T00:00:00Z'
    })

    expect(
      rankPullRequestsByMergeReadiness([conflict, other, green, approved, draft, finished]).map(
        (item) => item.number
      )
    ).toEqual([4, 3, 5, 2, 6, 1])
  })

  it('ranks smaller measured diffs first within a tier, unknown sizes last', () => {
    const larger = entry({
      number: 1,
      checksState: 'passing',
      reviewDecision: 'approved',
      additions: 1,
      deletions: 49,
      updatedAt: '2026-09-01T00:00:00Z'
    })
    const smaller = entry({
      number: 2,
      checksState: 'passing',
      reviewDecision: 'approved',
      additions: 3,
      deletions: 2,
      updatedAt: '2026-08-01T00:00:00Z'
    })
    const unknown = entry({
      number: 3,
      checksState: 'passing',
      reviewDecision: 'approved',
      additions: 0,
      deletions: 0,
      updatedAt: '2026-09-02T00:00:00Z'
    })
    expect(
      rankPullRequestsByMergeReadiness([larger, unknown, smaller]).map((item) => item.number)
    ).toEqual([2, 1, 3])
  })

  it('keeps authored work first and ranks each group by readiness', () => {
    const authoredWaiting = entry({ number: 1, checksState: 'pending' })
    const authoredReady = entry({ number: 2, checksState: 'passing', reviewDecision: 'approved' })
    const otherReady = entry({ number: 3, checksState: 'passing', reviewDecision: 'approved' })
    const sorted = sortPullRequestGroups(
      [
        { key: 'authored', label: 'Authored', entries: [authoredWaiting, authoredReady] },
        { key: 'others', label: 'Others', entries: [otherReady] }
      ],
      'ready',
      ''
    )
    expect(sorted.map((group) => group.key)).toEqual(['authored', 'others'])
    expect(sorted.flatMap((group) => group.entries).map((item) => item.number)).toEqual([2, 1, 3])
  })

  it('leaves search results in their ranked order under the readiness sort', () => {
    const groups = [{ key: 'others', label: 'Others', entries: [entry({ number: 1 })] }] as const
    expect(sortPullRequestGroups(groups, 'ready', 'sidebar')).toEqual(groups)
  })

  it.each([
    ['updated', [1, 2]],
    ['newest', [2, 1]],
    ['oldest', [1, 2]],
    ['largest', [1, 2]],
    ['smallest', [2, 1]]
  ] as const)('keeps authored first while applying the %s sort inside groups', (sort, order) => {
    const olderLarger = entry({
      number: 1,
      additions: 20,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-08-01T00:00:00Z'
    })
    const newerSmaller = entry({
      number: 2,
      additions: 2,
      createdAt: '2026-08-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z'
    })
    const sorted = sortPullRequestGroups(
      [
        { key: 'authored', label: 'Authored', entries: [olderLarger, newerSmaller] },
        { key: 'others', label: 'Others', entries: [entry({ number: 3 })] }
      ],
      sort,
      ''
    )
    expect(sorted.map((group) => group.key)).toEqual(['authored', 'others'])
    expect(sorted[0]!.entries.map((item) => item.number)).toEqual(order)
  })
})

describe('blocked-on-me ranking', () => {
  it("ranks authored work by how surely it is the author's to unblock", () => {
    const conflict = entry({
      number: 1,
      mergeability: 'conflicting',
      checksState: 'failing',
      updatedAt: '2026-08-01T00:00:00Z'
    })
    const olderFailing = entry({
      number: 2,
      checksState: 'failing',
      updatedAt: '2026-08-01T00:00:00Z'
    })
    const changesRequested = entry({
      number: 3,
      reviewDecision: 'changes-requested',
      checksState: 'failing',
      updatedAt: '2026-08-02T00:00:00Z'
    })
    const approved = entry({ number: 4, checksState: 'passing', reviewDecision: 'approved' })
    const draft = entry({ number: 5, isDraft: true, checksState: 'passing' })
    const waiting = entry({ number: 6 })
    const merged = entry({ number: 7, state: 'merged', updatedAt: '2026-08-01T00:00:00Z' })
    const newerClosed = entry({ number: 8, state: 'closed', updatedAt: '2026-08-03T00:00:00Z' })
    const newerFailing = entry({
      number: 9,
      checksState: 'failing',
      updatedAt: '2026-08-03T00:00:00Z'
    })

    expect(
      rankPullRequestsBlockedOnAuthor([
        waiting,
        merged,
        olderFailing,
        draft,
        approved,
        changesRequested,
        newerClosed,
        conflict,
        newerFailing
      ]).map((item) => item.number)
    ).toEqual([1, 3, 9, 2, 5, 6, 4, 8, 7])
  })

  it('ranks reviewer work with open rows first, newest first', () => {
    const olderOpen = entry({ number: 1, updatedAt: '2026-08-01T00:00:00Z' })
    const newerOpen = entry({ number: 2, updatedAt: '2026-08-02T00:00:00Z' })
    const olderFinished = entry({ number: 3, state: 'merged', updatedAt: '2026-08-01T00:00:00Z' })
    const newerFinished = entry({ number: 4, state: 'closed', updatedAt: '2026-08-03T00:00:00Z' })
    expect(
      rankPullRequestsBlockedOnReviewer([newerFinished, newerOpen, olderFinished, olderOpen]).map(
        (item) => item.number
      )
    ).toEqual([2, 1, 4, 3])
  })

  it('ranks blocked groups according to their involvement', () => {
    const groups = [
      {
        key: 'authored',
        label: 'Authored',
        entries: [entry({ number: 1, isDraft: true }), entry({ number: 2, checksState: 'failing' })]
      },
      {
        key: 'reviewRequested',
        label: 'Review requested',
        entries: [
          entry({ number: 3, updatedAt: '2026-08-02T00:00:00Z' }),
          entry({ number: 4, updatedAt: '2026-08-01T00:00:00Z' })
        ]
      },
      {
        key: 'others',
        label: 'Others',
        entries: [
          entry({ number: 5, updatedAt: '2026-08-02T00:00:00Z' }),
          entry({ number: 6, isDraft: true })
        ]
      }
    ] as const
    expect(
      sortPullRequestGroups(groups, 'blocked', '', undefined, 'all').map((group) =>
        group.entries.map((item) => item.number)
      )
    ).toEqual([
      [2, 1],
      [3, 4],
      [5, 6]
    ])
    expect(
      sortPullRequestGroups([groups[2]], 'blocked', '', undefined, 'authored')[0]!.entries.map(
        (item) => item.number
      )
    ).toEqual([6, 5])
    expect(sortPullRequestGroups(groups, 'blocked', 'needle', undefined, 'authored')).toEqual(
      groups
    )
  })
})

describe('facets and keys', () => {
  it('counts authors and labels in the state being shown, most merges first', () => {
    const facets = collectPullRequestListFacets(
      [
        entry({ number: 1, labels: [{ name: 'bug', color: 'd73a4a' }] }),
        entry({
          number: 2,
          state: 'merged',
          author: { login: 'hubot', name: null, avatarUrl: null },
          labels: [{ name: 'Bug', color: null }]
        }),
        entry({ number: 3, labels: [{ name: 'BUG', color: null }] })
      ],
      'all'
    )
    expect(facets.authors.map((author) => [author.actor.login, author.count])).toEqual([
      ['hubot', 1],
      ['octocat', 2]
    ])
    expect(facets.labels).toEqual([{ name: 'bug', color: 'd73a4a', count: 3 }])
  })

  it('accepts only six-digit label colors', () => {
    expect(pullRequestLabelColor('d73a4a')).toBe('#d73a4a')
    expect(pullRequestLabelColor('#D73A4A')).toBe('#D73A4A')
    expect(pullRequestLabelColor('red')).toBeNull()
    expect(pullRequestLabelColor(null)).toBeNull()
  })

  it('keys a row by host, repository and number', () => {
    expect(pullRequestEntryKey(entry({ number: 7 }))).toBe('github.com:acme/dbrowser#7')
  })

  it('says how long ago a row was updated', () => {
    const now = Date.parse('2026-10-14T12:00:00Z')
    expect(formatRelativeTimeLabel('2026-10-14T11:59:30Z', now)).toBe('just now')
    expect(formatRelativeTimeLabel('2026-10-14T11:55:00Z', now)).toBe('5m ago')
    expect(formatRelativeTimeLabel('2026-10-14T09:00:00Z', now)).toBe('3h ago')
    expect(formatRelativeTimeLabel('2026-10-12T12:00:00Z', now)).toBe('2d ago')
    expect(formatRelativeTimeLabel('not a date', now)).toBe('')
  })
})

describe('remembered pull request list controls', () => {
  const makeStorage = (): Pick<Storage, 'getItem' | 'setItem'> => {
    const held = new Map<string, string>()
    return {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value)
    }
  }

  it('restores every filter and the selected sort', () => {
    const storage = makeStorage()
    const preferences = {
      involvement: 'reviewing',
      state: 'merged',
      host: 'github.com',
      q: 'workflow',
      draft: 'hide',
      review: 'approved',
      checks: 'passing',
      author: 'octocat',
      labels: ['bug', 'priority'],
      sort: 'largest'
    } as const

    writePullRequestListPreferences(preferences, storage)
    expect(readPullRequestListPreferences(storage)).toEqual(preferences)
  })

  it('forgets a project filter remembered before the list followed the active workspace', () => {
    const storage = makeStorage()
    storage.setItem(
      'dbrowser:pull-requests.preferences',
      JSON.stringify({ involvement: 'all', state: 'closed', projectId: 'project-1' })
    )
    expect(readPullRequestListPreferences(storage)).toEqual({ involvement: 'all', state: 'closed' })
  })

  it('stores under the dbrowser key', () => {
    const storage = makeStorage()
    writePullRequestListPreferences({ involvement: 'all', state: 'closed' }, storage)
    expect(storage.getItem('dbrowser:pull-requests.preferences')).toBe(
      JSON.stringify({ involvement: 'all', state: 'closed' })
    )
  })

  it('omits the default sort from storage, and keeps an explicit recency sort', () => {
    expect(
      pullRequestListPreferences({ involvement: 'all', state: 'open', sort: 'ready' })
    ).toEqual({ involvement: 'all', state: 'open' })
    expect(
      pullRequestListPreferences({ involvement: 'all', state: 'open', sort: 'updated' })
    ).toEqual({ involvement: 'all', state: 'open', sort: 'updated' })
  })

  it('falls back to the default controls when storage is corrupt or invalid', () => {
    const storage = makeStorage()
    storage.setItem('dbrowser:pull-requests.preferences', '{not json')
    expect(readPullRequestListPreferences(storage)).toEqual({ involvement: 'all', state: 'open' })
    storage.setItem(
      'dbrowser:pull-requests.preferences',
      JSON.stringify({ involvement: 'everyone', state: 'open' })
    )
    expect(readPullRequestListPreferences(storage)).toEqual({ involvement: 'all', state: 'open' })
  })

  it('falls back when browser policy denies storage', () => {
    const denied = {
      getItem: () => {
        throw new Error('storage denied')
      },
      setItem: () => {
        throw new Error('storage denied')
      }
    }
    expect(readPullRequestListPreferences(denied)).toEqual({ involvement: 'all', state: 'open' })
    expect(() =>
      writePullRequestListPreferences({ involvement: 'all', state: 'open' }, denied)
    ).not.toThrow()
  })
})

describe('CLEARED_PULL_REQUEST_LIST_FILTERS', () => {
  it('resets every filter to the default scope and keeps the search and the sort', () => {
    const filtered = {
      involvement: 'authored',
      state: 'merged',
      host: 'github.com',
      q: 'review',
      draft: 'hide',
      review: 'approved',
      checks: 'failing',
      author: 'octocat',
      labels: ['bug'],
      sort: 'updated'
    } as const
    expect(
      pullRequestListPreferences({ ...filtered, ...CLEARED_PULL_REQUEST_LIST_FILTERS })
    ).toEqual({ involvement: 'all', state: 'open', q: 'review', sort: 'updated' })
  })
})
