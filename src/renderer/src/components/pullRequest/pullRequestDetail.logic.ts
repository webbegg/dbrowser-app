// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The detail panel's rules, apart from its markup: which pull request the
 * URL selects (kept apart from the list controls, as upstream keeps
 * `selected*` apart from the list scope), when Escape closes it, how its
 * checks read and order, when the viewer is read-only, and what a failed read
 * tells the reader. Upstream's check statuses are folded into dbrowser's five
 * buckets by main, so the grouping and summary here speak in buckets.
 */
import {
  CircleCheckIcon,
  CircleDotIcon,
  CircleMinusIcon,
  CircleSlashIcon,
  CircleXIcon,
  type LucideIcon
} from 'lucide-react'

import {
  decodePullRequestDetailInput,
  type PullRequestCheck,
  type PullRequestCheckBucket,
  type PullRequestChecks,
  type PullRequestChecksState,
  type PullRequestDetailError,
  type PullRequestViewerPermission
} from '@shared/contracts'
import { pullRequestChecksStatePresentation } from './pullRequestPresentation'

/** The pull request the panel shows; the project names the repository's credentials. */
export interface PullRequestSelection {
  readonly projectId: string
  readonly repository: string
  readonly number: number
}

/** The selection as the URL carries it: all three parts, or none. */
export interface PullRequestSelectionSearch {
  readonly selectedProjectId?: string
  readonly selectedRepository?: string
  readonly selectedNumber?: number
}

function selectionNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  return typeof value === 'string' && /^\d{1,16}$/.test(value) ? Number(value) : undefined
}

/**
 * The selection out of the raw search params, checked by the same decoder main
 * applies to a detail request; a partial or invalid one selects nothing.
 */
export function decodePullRequestSelection(
  raw: Record<string, unknown>
): PullRequestSelectionSearch {
  try {
    const input = decodePullRequestDetailInput({
      projectId: raw.selectedProjectId,
      repository: raw.selectedRepository,
      number: selectionNumber(raw.selectedNumber)
    })
    return {
      selectedProjectId: input.projectId,
      selectedRepository: input.repository,
      selectedNumber: input.number
    }
  } catch {
    return {}
  }
}

/**
 * The pull request the search selects, only when it belongs to the active
 * workspace: a link to a pull request of another project opens nothing.
 */
export function pullRequestSelectionFromSearch(
  search: PullRequestSelectionSearch,
  activeProjectId: string | null
): PullRequestSelection | null {
  const { selectedProjectId, selectedRepository, selectedNumber } = search
  if (
    selectedProjectId === undefined ||
    selectedProjectId !== activeProjectId ||
    selectedRepository === undefined ||
    selectedNumber === undefined
  ) {
    return null
  }
  return { projectId: selectedProjectId, repository: selectedRepository, number: selectedNumber }
}

/** The search with `entry` selected; the list controls stay as they are. */
export function selectPullRequestSearch<Search extends object>(
  search: Search,
  entry: PullRequestSelection
): Search & PullRequestSelectionSearch {
  return {
    ...search,
    selectedProjectId: entry.projectId,
    selectedRepository: entry.repository,
    selectedNumber: entry.number
  }
}

/** The search with nothing selected; the list controls stay as they are. */
export function clearPullRequestSelection<Search extends PullRequestSelectionSearch>(
  search: Search
): Omit<Search, keyof PullRequestSelectionSearch> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { selectedProjectId, selectedRepository, selectedNumber, ...rest } = search
  return rest
}

export function isSelectedPullRequest(
  selection: PullRequestSelection | null,
  entry: PullRequestSelection
): boolean {
  return (
    selection !== null &&
    selection.projectId === entry.projectId &&
    selection.repository === entry.repository &&
    selection.number === entry.number
  )
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

/**
 * Escape closes the panel unless a field is taking the key (clearing a
 * search) or a menu, popover or dialog already handled it.
 */
export function shouldCloseDetailOnKey(event: {
  readonly key: string
  readonly defaultPrevented: boolean
  readonly target: EventTarget | null
}): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented) return false
  const target = event.target as { tagName?: unknown; isContentEditable?: unknown } | null
  if (target?.isContentEditable === true) return false
  return !(typeof target?.tagName === 'string' && EDITABLE_TAGS.has(target.tagName))
}

export interface PullRequestCheckBucketPresentation {
  readonly label: string
  readonly Icon: LucideIcon
  readonly toneClassName: string
}

const CHECK_BUCKET_PRESENTATION = {
  passing: {
    label: 'Passed',
    Icon: CircleCheckIcon,
    toneClassName: 'text-emerald-600 dark:text-emerald-300/90'
  },
  failing: { label: 'Failed', Icon: CircleXIcon, toneClassName: 'text-destructive' },
  pending: {
    label: 'Running',
    Icon: CircleDotIcon,
    toneClassName: 'text-amber-600 dark:text-amber-400/90'
  },
  skipped: { label: 'Skipped', Icon: CircleSlashIcon, toneClassName: 'text-muted-foreground/70' },
  neutral: { label: 'Neutral', Icon: CircleMinusIcon, toneClassName: 'text-muted-foreground/70' }
} as const satisfies Record<PullRequestCheckBucket, PullRequestCheckBucketPresentation>

export function pullRequestCheckBucketPresentation(
  bucket: PullRequestCheckBucket
): PullRequestCheckBucketPresentation {
  return CHECK_BUCKET_PRESENTATION[bucket]
}

const BUCKET_RANK: Record<PullRequestCheckBucket, number> = {
  failing: 0,
  pending: 1,
  passing: 2,
  skipped: 2,
  neutral: 2
}

/** What needs attention first, then what still runs, then the rest in GitHub's order. */
export function orderPullRequestChecks(
  checks: ReadonlyArray<PullRequestCheck>
): ReadonlyArray<PullRequestCheck> {
  return checks
    .map((check, index) => ({ check, index }))
    .sort(
      (left, right) =>
        BUCKET_RANK[left.check.bucket] - BUCKET_RANK[right.check.bucket] || left.index - right.index
    )
    .map(({ check }) => check)
}

/**
 * The count beside the rollup headline. A truncated list holds only the first
 * page, so its counts say so and never claim that every check passed: the
 * headline (GitHub's own rollup) may cover checks this page does not.
 */
export function summarizePullRequestChecks(
  checks: ReadonlyArray<PullRequestCheck>,
  options: { readonly truncated?: boolean } = {}
): string {
  if (checks.length === 0) return 'No checks reported'
  const count = (bucket: PullRequestCheckBucket): number =>
    checks.filter((check) => check.bucket === bucket).length
  const failed = count('failing')
  const pending = count('pending')
  const passed = count('passing')
  const of = options.truncated === true ? `of the first ${checks.length}` : `of ${checks.length}`
  if (failed > 0) return `${failed} ${of} failing`
  if (pending > 0) return `${pending} ${of} running`
  return passed === checks.length && options.truncated !== true
    ? 'All checks passed'
    : `${passed} ${of} passing`
}

/** GitHub's headline for the head commit's rollup, or a quiet line when it reported none. */
export function pullRequestChecksRollup(state: PullRequestChecksState | null): {
  readonly label: string
  readonly Icon: LucideIcon
  readonly toneClassName: string
} {
  return state === null
    ? {
        label: 'No checks reported',
        Icon: CircleMinusIcon,
        toneClassName: 'text-muted-foreground/70'
      }
    : pullRequestChecksStatePresentation(state)
}

export function pullRequestChecksTruncatedNote(
  checks: Pick<PullRequestChecks, 'truncated'>
): string | null {
  return checks.truncated ? 'Showing the first 100 checks' : null
}

const READ_ONLY_PERMISSIONS: ReadonlySet<PullRequestViewerPermission> = new Set([
  'read',
  'triage',
  'none'
])

/**
 * The viewer cannot review here: GitHub reported a role without write access.
 * An unreported role is not assumed read-only.
 */
export function isPullRequestReadOnly(permission: PullRequestViewerPermission | null): boolean {
  return permission !== null && READ_ONLY_PERMISSIONS.has(permission)
}

export const PULL_REQUEST_READ_ONLY_HINT =
  'Your GitHub access to this repository is read-only. Reviewing and commenting will need write access.'

export interface PullRequestErrorPresentation {
  readonly title: string
  readonly detail: string
  /** The fix is a token: offer the way to Settings → Source control. */
  readonly connect: boolean
}

/** What a failed read means for the reader, and the fix they can take from here. */
export function pullRequestErrorPresentation(
  error: PullRequestDetailError,
  failedTitle: string
): PullRequestErrorPresentation {
  switch (error.kind) {
    case 'auth_required':
      return { title: 'Connect GitHub', detail: error.message, connect: true }
    case 'auth_invalid':
      return { title: 'GitHub refused the token', detail: error.message, connect: true }
    case 'rate_limited': {
      const resetsAt = error.retryAt ? new Date(error.retryAt) : null
      return {
        title: 'GitHub rate limit reached',
        detail:
          resetsAt && !Number.isNaN(resetsAt.getTime())
            ? `${error.message} It resets at ${resetsAt.toLocaleTimeString()}.`
            : error.message,
        connect: false
      }
    }
    case 'network':
      return { title: 'Could not reach GitHub', detail: error.message, connect: false }
    case 'not_found':
      return {
        title: 'Pull request not found',
        detail: `It may have been deleted, or it does not belong to this project’s repository. ${error.message}`,
        connect: false
      }
    default:
      return { title: failedTitle, detail: error.message, connect: false }
  }
}
