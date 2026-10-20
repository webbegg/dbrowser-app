/**
 * fzf-style fuzzy ranking for short in-memory lists (palette items, the
 * entries of one directory). Built on `fzf` (fzf-for-js, MIT) using its v2
 * algorithm; this module only adds word splitting, path-aware tiers,
 * multi-field ranking and deterministic tiebreakers. Framework-free.
 */
import { Fzf, type FzfResultItem } from 'fzf'

export interface FuzzyMatch<T> {
  readonly item: T
  /** Index of the item in the input list. */
  readonly index: number
  /** Higher is better; `0` for the empty query. */
  readonly score: number
  /** Sorted, de-duplicated code point indices of matched characters. */
  readonly positions: ReadonlyArray<number>
}

export interface FuzzyRankOptions<T> {
  readonly selector?: (item: T) => string
  readonly limit?: number
  /**
   * Treat the text as a path: the query is one literal pattern (spaces
   * included), matches inside the last segment rank above matches elsewhere,
   * and ties prefer shallower, then shorter paths.
   */
  readonly pathMode?: boolean
}

export interface FuzzyRankFieldsOptions<T> {
  /** The first field is the label; positions are reported against it only. */
  readonly fields: (item: T) => ReadonlyArray<string | undefined>
  readonly limit?: number
}

export interface HighlightSegment {
  readonly text: string
  readonly matched: boolean
}

interface Hit {
  readonly score: number
  readonly positions: ReadonlySet<number>
}

/** Matches below the label keep this share of their score. */
const SECONDARY_FIELD_WEIGHT = 0.5

/**
 * fzf folds precomposed accents itself; this also drops combining marks the
 * query carries on their own (decomposed input), keeping Hangul etc. composed.
 */
function normalizeQuery(query: string): string {
  return query.normalize('NFC').replace(/\p{M}/gu, '').trim()
}

function splitWords(query: string): string[] {
  return normalizeQuery(query).split(/\s+/u).filter(Boolean)
}

function codePointLength(text: string): number {
  return Array.from(text).length
}

/** Runs one fzf v2 search over `texts` and indexes the hits by position. */
function searchAll(texts: ReadonlyArray<string>, pattern: string): Map<number, Hit> {
  const indices = texts.map((_, index) => index)
  const finder = new Fzf(indices, {
    selector: (index: number) => texts[index] ?? '',
    casing: 'case-insensitive',
    normalize: true,
    fuzzy: 'v2'
  })
  const hits = new Map<number, Hit>()
  for (const result of finder.find(pattern) as FzfResultItem<number>[]) {
    hits.set(result.item, { score: result.score, positions: result.positions })
  }
  return hits
}

function sortedPositions(positions: Iterable<number>): number[] {
  return [...new Set(positions)].sort((a, b) => a - b)
}

function emptyMatches<T>(items: ReadonlyArray<T>, limit: number): FuzzyMatch<T>[] {
  return items.slice(0, limit).map((item, index) => ({ item, index, score: 0, positions: [] }))
}

function lastSegmentStart(path: string): number {
  const trimmed = path.replace(/[\\/]+$/u, '')
  return Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1
}

function pathDepth(path: string): number {
  return (path.replace(/[\\/]+$/u, '').match(/[\\/]/gu) ?? []).length
}

interface Ranked<T> extends FuzzyMatch<T> {
  readonly tier: number
  readonly tiebreak: ReadonlyArray<number>
}

function compareRanked<T>(a: Ranked<T>, b: Ranked<T>): number {
  if (a.tier !== b.tier) return a.tier - b.tier
  if (a.score !== b.score) return b.score - a.score
  for (let i = 0; i < a.tiebreak.length; i += 1) {
    const delta = (a.tiebreak[i] ?? 0) - (b.tiebreak[i] ?? 0)
    if (delta !== 0) return delta
  }
  return a.index - b.index
}

function finish<T>(ranked: Ranked<T>[], limit: number): FuzzyMatch<T>[] {
  return ranked
    .sort(compareRanked)
    .slice(0, limit)
    .map(({ item, index, score, positions }) => ({ item, index, score, positions }))
}

function rankPaths<T>(
  items: ReadonlyArray<T>,
  texts: string[],
  query: string,
  limit: number
): FuzzyMatch<T>[] {
  const starts = texts.map(lastSegmentStart)
  const basenames = texts.map((text, i) => text.slice(starts[i]))
  const basenameHits = searchAll(basenames, query)
  const pathHits = searchAll(texts, query)
  const ranked: Ranked<T>[] = []
  items.forEach((item, index) => {
    const text = texts[index] ?? ''
    const tiebreak = [pathDepth(text), codePointLength(text)]
    const basenameHit = basenameHits.get(index)
    if (basenameHit) {
      const offset = codePointLength(text.slice(0, starts[index]))
      const positions = sortedPositions([...basenameHit.positions].map((p) => p + offset))
      ranked.push({ item, index, score: basenameHit.score, positions, tier: 0, tiebreak })
      return
    }
    const pathHit = pathHits.get(index)
    if (pathHit) {
      const positions = sortedPositions(pathHit.positions)
      ranked.push({ item, index, score: pathHit.score, positions, tier: 1, tiebreak })
    }
  })
  return finish(ranked, limit)
}

/**
 * Ranks `items` best-first against `query` and drops non-matches. Words match
 * in any order (each must match), ignoring case and accents; an empty query
 * returns every item in input order.
 */
export function fuzzyRank<T>(
  items: ReadonlyArray<T>,
  query: string,
  options: FuzzyRankOptions<T> = {}
): FuzzyMatch<T>[] {
  const limit = options.limit ?? Number.POSITIVE_INFINITY
  const selector = options.selector ?? ((item: T) => String(item))
  const pattern = normalizeQuery(query)
  if (pattern.length === 0) return emptyMatches(items, limit)

  const texts = items.map(selector)
  if (options.pathMode) return rankPaths(items, texts, pattern, limit)

  return fuzzyRankFields(items, query, { fields: (item) => [selector(item)], limit })
}

/**
 * Ranks items described by several text fields: every query word must match
 * at least one field. A word matched in the label (first field) scores fully
 * and contributes highlight positions; a word matched only in another field
 * scores at a discount.
 */
export function fuzzyRankFields<T>(
  items: ReadonlyArray<T>,
  query: string,
  options: FuzzyRankFieldsOptions<T>
): FuzzyMatch<T>[] {
  const limit = options.limit ?? Number.POSITIVE_INFINITY
  const words = splitWords(query)
  if (words.length === 0) return emptyMatches(items, limit)

  const rawFields = items.map((item) => options.fields(item))
  const labels = rawFields.map((fields) => fields[0] ?? '')
  const secondary = rawFields.map((fields) =>
    fields.slice(1).filter((field): field is string => field !== undefined)
  )
  const slotCount = Math.max(0, ...secondary.map((fields) => fields.length))
  // One fzf pass per word over the labels and over each secondary field slot.
  const labelSearches = words.map((word) => searchAll(labels, word))
  const secondarySearches = words.map((word) =>
    Array.from({ length: slotCount }, (_, slot) =>
      searchAll(
        secondary.map((fields) => fields[slot] ?? ''),
        word
      )
    )
  )

  const ranked: Ranked<T>[] = []
  items.forEach((item, index) => {
    let score = 0
    const positions: number[] = []
    for (let w = 0; w < words.length; w += 1) {
      const labelHit = labelSearches[w]?.get(index)
      if (labelHit) {
        score += labelHit.score
        positions.push(...labelHit.positions)
        continue
      }
      let best = -1
      for (const search of secondarySearches[w] ?? []) {
        const hit = search.get(index)
        if (hit && hit.score > best) best = hit.score
      }
      if (best < 0) return
      score += best * SECONDARY_FIELD_WEIGHT
    }
    const tiebreak = [codePointLength(labels[index] ?? '')]
    ranked.push({ item, index, score, positions: sortedPositions(positions), tier: 0, tiebreak })
  })
  return finish(ranked, limit)
}

/** Splits `text` into matched / unmatched runs; positions are code point indices. */
export function highlightSegments(
  text: string,
  positions: ReadonlyArray<number>
): HighlightSegment[] {
  const matchedSet = new Set(positions)
  const segments: HighlightSegment[] = []
  let index = 0
  for (const char of text) {
    const matched = matchedSet.has(index)
    const last = segments[segments.length - 1]
    if (last && last.matched === matched) {
      segments[segments.length - 1] = { text: last.text + char, matched }
    } else {
      segments.push({ text: char, matched })
    }
    index += 1
  }
  return segments
}
