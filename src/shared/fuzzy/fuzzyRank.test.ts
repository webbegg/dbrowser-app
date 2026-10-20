import { describe, expect, it } from 'vitest'

import { fuzzyRank, fuzzyRankFields, highlightSegments } from './fuzzyRank'

const ranked = <T>(matches: ReadonlyArray<{ item: T }>): T[] => matches.map((match) => match.item)

describe('fuzzyRank', () => {
  it('finds a folder from scattered letters and ranks basename matches first', () => {
    const paths = [
      'old/dashboard-app',
      'dbrowser/dbrowser-app/src',
      'misc/notes',
      'dbrowser/_references/upstream/apps/desktop',
      'debug-app',
      'dbrowser/dbrowser-app'
    ]
    expect(ranked(fuzzyRank(paths, 'dbapp', { pathMode: true }))).toEqual([
      'dbrowser/dbrowser-app',
      'debug-app',
      'old/dashboard-app',
      'dbrowser/dbrowser-app/src',
      'dbrowser/_references/upstream/apps/desktop'
    ])
  })

  it('reports the matched character positions', () => {
    const [match] = fuzzyRank(['dbrowser/dbrowser-app'], 'dbapp', { pathMode: true })
    expect(match?.positions).toEqual([9, 10, 18, 19, 20])
    expect(match?.score).toBeGreaterThan(0)
  })

  it('prefers the basename over an ancestor segment when both match', () => {
    expect(ranked(fuzzyRank(['app/src', 'src/app'], 'app', { pathMode: true }))).toEqual([
      'src/app',
      'app/src'
    ])
    // Without path mode the shorter, earlier candidate wins the tie.
    expect(ranked(fuzzyRank(['app/src', 'src/app'], 'app'))).toEqual(['app/src', 'src/app'])
  })

  it('prefers shallower then shorter paths when scores tie', () => {
    expect(
      ranked(fuzzyRank(['a/b/web', 'a/web', 'web-old', 'web'], 'web', { pathMode: true }))
    ).toEqual(['web', 'web-old', 'a/web', 'a/b/web'])
  })

  it('matches words in any order, ignoring case and accents', () => {
    expect(ranked(fuzzyRank(['dbrowser-app', 'dbrowser'], 'APP dbr'))).toEqual(['dbrowser-app'])
    expect(ranked(fuzzyRank(['Thèmes', 'Other'], 'thèmes'))).toEqual(['Thèmes'])
    expect(ranked(fuzzyRank(['Thèmes'], 'themes'))).toEqual(['Thèmes'])
    // A stray combining mark in the query is ignored too.
    expect(ranked(fuzzyRank(['Thèmes'], 'the\u0300\u1ab0mes'))).toEqual(['Thèmes'])
  })

  it('keeps spaces literal in path mode', () => {
    expect(ranked(fuzzyRank(['My Project', 'project-my'], 'my pro', { pathMode: true }))).toEqual([
      'My Project'
    ])
  })

  it('uses a selector, applies the limit and drops non-matches', () => {
    const items = [{ name: 'alpha' }, { name: 'beta' }, { name: 'alphabet' }, { name: 'gamma' }]
    const matches = fuzzyRank(items, 'al', { selector: (item) => item.name, limit: 1 })
    expect(matches.map((match) => match.item.name)).toEqual(['alpha'])
    expect(fuzzyRank(items, 'zz', { selector: (item) => item.name })).toEqual([])
  })

  it('returns every item in order for an empty query', () => {
    const matches = fuzzyRank(['b', 'a'], '  ')
    expect(matches).toEqual([
      { item: 'b', index: 0, score: 0, positions: [] },
      { item: 'a', index: 1, score: 0, positions: [] }
    ])
  })
})

describe('fuzzyRankFields', () => {
  interface Entry {
    readonly label?: string
    readonly keywords: ReadonlyArray<string>
  }
  const fields = (entry: Entry): ReadonlyArray<string | undefined> => [
    entry.label,
    ...entry.keywords
  ]

  it('requires every word to match some field and prefers label matches', () => {
    const labelled: Entry = { label: 'Remote pairing', keywords: ['connections'] }
    const scattered: Entry = { label: 'Context match', keywords: ['Pairing settings', 'remote'] }
    const unrelated: Entry = { label: 'Theme', keywords: ['appearance'] }
    const matches = fuzzyRankFields([scattered, unrelated, labelled], 'pairing remote', { fields })
    expect(ranked(matches)).toEqual([labelled, scattered])
  })

  it('returns label positions only for words matched in the label', () => {
    const entry: Entry = { label: 'Toggle sidebar', keywords: ['hide'] }
    const [match] = fuzzyRankFields([entry], 'tog hide', { fields })
    expect(match?.positions).toEqual([0, 1, 2])
    const [keywordOnly] = fuzzyRankFields([entry], 'hide', { fields })
    expect(keywordOnly?.positions).toEqual([])
  })
})

describe('highlightSegments', () => {
  it('splits text into matched and unmatched runs by code point', () => {
    expect(highlightSegments('dbrowser-app', [0, 1, 9, 10, 11])).toEqual([
      { text: 'db', matched: true },
      { text: 'rowser-', matched: false },
      { text: 'app', matched: true }
    ])
    expect(highlightSegments('a😀b', [2])).toEqual([
      { text: 'a😀', matched: false },
      { text: 'b', matched: true }
    ])
    expect(highlightSegments('abc', [])).toEqual([{ text: 'abc', matched: false }])
    expect(highlightSegments('', [])).toEqual([])
  })
})
