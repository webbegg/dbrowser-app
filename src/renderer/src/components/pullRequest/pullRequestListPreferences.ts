// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The pull request list controls remembered in localStorage, so the page
 * reopens the way it was left. Validated with type guards instead of the
 * upstream Effect Schema; anything that does not decode falls back to the
 * defaults (all involvement, open state).
 */
import type {
  PullRequestInvolvement,
  PullRequestListFilters,
  PullRequestListState
} from '@shared/contracts/pullRequest'

export const PULL_REQUEST_LIST_SORTS = [
  'ready',
  'blocked',
  'updated',
  'newest',
  'oldest',
  'largest',
  'smallest'
] as const
export type PullRequestListSort = (typeof PULL_REQUEST_LIST_SORTS)[number]

export interface PullRequestListPreferences {
  readonly involvement: PullRequestInvolvement
  readonly state: PullRequestListState
  readonly projectId?: string
  readonly host?: string
  readonly q?: string | undefined
  readonly draft?: 'only' | 'hide'
  readonly review?: NonNullable<PullRequestListFilters['review']>
  readonly checks?: NonNullable<PullRequestListFilters['checks']>
  readonly author?: string
  readonly labels?: ReadonlyArray<string>
  readonly sort?: PullRequestListSort
}

export type PullRequestListPreferencePatch = {
  [Key in keyof PullRequestListPreferences]?: PullRequestListPreferences[Key] | undefined
}

export const DEFAULT_PULL_REQUEST_LIST_PREFERENCES = {
  involvement: 'all',
  state: 'open'
} as const satisfies PullRequestListPreferences

/** Every filter back at the default scope; the typed search and the sort are not filters. */
export const CLEARED_PULL_REQUEST_LIST_FILTERS = {
  ...DEFAULT_PULL_REQUEST_LIST_PREFERENCES,
  projectId: undefined,
  host: undefined,
  draft: undefined,
  review: undefined,
  checks: undefined,
  author: undefined,
  labels: undefined
} as const satisfies PullRequestListPreferencePatch

export const PULL_REQUEST_LIST_PREFERENCES_STORAGE_KEY = 'dbrowser:pull-requests.preferences'

const MAX_PREFERENCE_LENGTH = 200
const MAX_PREFERENCE_LABELS = 10

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>

export function isPullRequestInvolvement(value: unknown): value is PullRequestInvolvement {
  return value === 'all' || value === 'reviewing' || value === 'authored'
}

export function isPullRequestListState(value: unknown): value is PullRequestListState {
  return value === 'all' || value === 'open' || value === 'closed' || value === 'merged'
}

export function isPullRequestListSort(value: unknown): value is PullRequestListSort {
  return (PULL_REQUEST_LIST_SORTS as ReadonlyArray<unknown>).includes(value)
}

export function isPullRequestDraftFilter(value: unknown): value is 'only' | 'hide' {
  return value === 'only' || value === 'hide'
}

export function isPullRequestReviewFilter(
  value: unknown
): value is NonNullable<PullRequestListFilters['review']> {
  return (
    value === 'approved' ||
    value === 'changes-requested' ||
    value === 'review-required' ||
    value === 'none'
  )
}

export function isPullRequestChecksFilter(
  value: unknown
): value is NonNullable<PullRequestListFilters['checks']> {
  return value === 'passing' || value === 'failing'
}

function isBoundedString(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PREFERENCE_LENGTH
}

/** The stored shape, or null when anything in it does not decode. */
function decodePreferences(value: unknown): PullRequestListPreferences | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (!isPullRequestInvolvement(raw.involvement) || !isPullRequestListState(raw.state)) return null
  const optional = (key: string, guard: (candidate: unknown) => boolean): boolean =>
    raw[key] === undefined || guard(raw[key])
  const labelsValid =
    raw.labels === undefined ||
    (Array.isArray(raw.labels) &&
      raw.labels.length <= MAX_PREFERENCE_LABELS &&
      raw.labels.every(isBoundedString))
  if (
    !optional('projectId', isBoundedString) ||
    !optional('host', isBoundedString) ||
    !optional('q', isBoundedString) ||
    !optional('author', isBoundedString) ||
    !optional('draft', isPullRequestDraftFilter) ||
    !optional('review', isPullRequestReviewFilter) ||
    !optional('checks', isPullRequestChecksFilter) ||
    !optional('sort', isPullRequestListSort) ||
    !labelsValid
  ) {
    return null
  }
  return raw as unknown as PullRequestListPreferences
}

function resolvePreferenceStorage(
  storage: PreferenceStorage | undefined
): PreferenceStorage | undefined {
  return storage ?? (typeof window === 'undefined' ? undefined : window.localStorage)
}

/** Only list controls are remembered; empty values and the default sort are left out. */
export function pullRequestListPreferences(
  search: PullRequestListPreferences
): PullRequestListPreferences {
  return {
    involvement: search.involvement,
    state: search.state,
    ...(search.projectId ? { projectId: search.projectId } : {}),
    ...(search.host ? { host: search.host } : {}),
    ...(search.q ? { q: search.q } : {}),
    ...(search.draft ? { draft: search.draft } : {}),
    ...(search.review ? { review: search.review } : {}),
    ...(search.checks ? { checks: search.checks } : {}),
    ...(search.author ? { author: search.author } : {}),
    ...(search.labels && search.labels.length > 0 ? { labels: search.labels } : {}),
    ...(search.sort && search.sort !== 'ready' ? { sort: search.sort } : {})
  }
}

export function readPullRequestListPreferences(
  storage?: PreferenceStorage
): PullRequestListPreferences {
  try {
    const raw = resolvePreferenceStorage(storage)?.getItem(
      PULL_REQUEST_LIST_PREFERENCES_STORAGE_KEY
    )
    if (!raw) return DEFAULT_PULL_REQUEST_LIST_PREFERENCES
    const decoded = decodePreferences(JSON.parse(raw))
    return decoded === null
      ? DEFAULT_PULL_REQUEST_LIST_PREFERENCES
      : pullRequestListPreferences(decoded)
  } catch {
    return DEFAULT_PULL_REQUEST_LIST_PREFERENCES
  }
}

export function writePullRequestListPreferences(
  preferences: PullRequestListPreferences,
  storage?: PreferenceStorage
): void {
  try {
    resolvePreferenceStorage(storage)?.setItem(
      PULL_REQUEST_LIST_PREFERENCES_STORAGE_KEY,
      JSON.stringify(preferences)
    )
  } catch {
    // Storage can be full or denied; the URL remains the source of truth for this visit.
  }
}
