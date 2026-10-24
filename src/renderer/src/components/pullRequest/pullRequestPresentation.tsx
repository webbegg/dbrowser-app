// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * How a pull request's pieces read in a list row: the state and conflict
 * glyphs, the checks and review verdict glyphs, label chips, the author's
 * avatar and the diff stat. A subset of the upstream presentation module (the
 * detail panel's pieces arrive with the detail view).
 */
import {
  CircleCheckIcon,
  CircleDotIcon,
  CircleXIcon,
  UserCheckIcon,
  UserRoundIcon,
  UserRoundXIcon
} from 'lucide-react'
import { type CSSProperties, type ReactNode, useState } from 'react'

import type {
  PullRequestActor,
  PullRequestChecksState,
  PullRequestLabel,
  PullRequestMergeability,
  PullRequestReviewDecision,
  PullRequestState
} from '@shared/contracts/pullRequest'
import { cn } from '../../lib/utils'
import { Badge } from '../ui/badge'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import {
  PULL_REQUEST_STATE_PRESENTATION,
  PullRequestGlyph,
  type PullRequestGlyphIcon,
  type PullRequestStatePresentation
} from './pullRequestIcons'
import { pullRequestLabelColor } from './pullRequestList.logic'

const SUCCESS_TONE = 'text-emerald-600 dark:text-emerald-300/90'

/**
 * A host label as a flat tinted tag in the label's own color. A label with no
 * usable color falls back to the muted tag. Children ride after the name, for
 * an overflow count.
 */
export function PullRequestLabelChip({
  label,
  size = 'sm',
  className,
  children
}: {
  label: Pick<PullRequestLabel, 'name' | 'color'>
  size?: 'sm' | 'default'
  className?: string
  children?: ReactNode
}) {
  const color = pullRequestLabelColor(label.color)
  return (
    <Badge
      size={size}
      variant={color ? 'label' : 'secondary'}
      className={cn('min-w-0 max-w-40 shrink justify-start', className)}
      {...(color ? { style: { '--label': color } as CSSProperties } : {})}
    >
      <span className="truncate">{label.name}</span>
      {children}
    </Badge>
  )
}

/** The review verdict as GitHub words it, with its glyph and tone. */
export function pullRequestReviewDecisionPresentation(decision: PullRequestReviewDecision) {
  switch (decision) {
    case 'approved':
      return { Icon: UserCheckIcon, label: 'Approved', toneClassName: SUCCESS_TONE }
    case 'changes-requested':
      return {
        Icon: UserRoundXIcon,
        label: 'Changes requested',
        toneClassName: 'text-amber-600/90 dark:text-amber-400/80'
      }
    case 'review-required':
      return {
        Icon: UserRoundIcon,
        label: 'Awaiting review',
        toneClassName: 'text-muted-foreground/60'
      }
  }
}

/** The review verdict as one glyph beside the checks glyph. */
export function PullRequestReviewDecisionGlyph({
  decision
}: {
  decision: PullRequestReviewDecision
}) {
  const presentation = pullRequestReviewDecisionPresentation(decision)
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        <presentation.Icon aria-hidden className={cn('size-3.5', presentation.toneClassName)} />
        <span className="sr-only">{presentation.label}</span>
      </TooltipTrigger>
      <TooltipPopup>{presentation.label}</TooltipPopup>
    </Tooltip>
  )
}

/**
 * The rollup a listing row carries, which is one word rather than the checks
 * behind it. The headline is GitHub's own wording.
 */
const CHECKS_STATE_PRESENTATION = {
  passing: { label: 'All checks have passed', Icon: CircleCheckIcon, toneClassName: SUCCESS_TONE },
  failing: {
    label: 'Some checks were not successful',
    Icon: CircleXIcon,
    toneClassName: 'text-destructive'
  },
  pending: {
    label: "Some checks haven't completed yet",
    Icon: CircleDotIcon,
    toneClassName: 'text-amber-600 dark:text-amber-400/90'
  }
} as const satisfies Record<
  PullRequestChecksState,
  { label: string; Icon: typeof CircleCheckIcon; toneClassName: string }
>

export function pullRequestChecksStatePresentation(state: PullRequestChecksState) {
  return CHECKS_STATE_PRESENTATION[state]
}

/** The checks rollup as one glyph; the list has no checks detail to pop over yet. */
export function PullRequestChecksGlyph({ checksState }: { checksState: PullRequestChecksState }) {
  const presentation = pullRequestChecksStatePresentation(checksState)
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        <presentation.Icon aria-hidden className={cn('size-3.5', presentation.toneClassName)} />
        <span className="sr-only">{presentation.label}</span>
      </TooltipTrigger>
      <TooltipPopup>{presentation.label}</TooltipPopup>
    </Tooltip>
  )
}

/** Closed and merged take precedence over a stale draft flag. */
export function resolvePullRequestState(input: {
  readonly state: PullRequestState
  readonly isDraft: boolean
}): PullRequestStatePresentation {
  const key = input.state === 'open' && input.isDraft ? 'draft' : input.state
  return PULL_REQUEST_STATE_PRESENTATION[key]
}

export interface PullRequestConflictPresentation {
  readonly label: string
  readonly toneClassName: string
  readonly Icon: PullRequestGlyphIcon
}

export function resolvePullRequestConflict(input: {
  readonly state: PullRequestState
  readonly isDraft: boolean
  readonly mergeability?: PullRequestMergeability
  readonly baseBranch?: string
}): PullRequestConflictPresentation | null {
  if (input.state !== 'open' || input.isDraft || input.mergeability !== 'conflicting') {
    return null
  }
  return {
    label: input.baseBranch ? `Conflicts with ${input.baseBranch}` : 'Has conflicts',
    toneClassName: 'text-destructive',
    Icon: PullRequestGlyph.conflicting
  }
}

export function PullRequestStateGlyph({
  state,
  isDraft,
  className
}: {
  state: PullRequestState
  isDraft: boolean
  className?: string
}) {
  const presentation = resolvePullRequestState({ state, isDraft })
  return (
    <Tooltip>
      {/* The list row is itself a button, so the trigger stays a span. */}
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        <presentation.Icon
          role="img"
          aria-label={presentation.label}
          className={cn('size-4 shrink-0', presentation.toneClassName, className)}
        />
      </TooltipTrigger>
      <TooltipPopup>{presentation.label}</TooltipPopup>
    </Tooltip>
  )
}

export function PullRequestConflictGlyph({
  state,
  isDraft,
  mergeability,
  baseBranch,
  className
}: {
  state: PullRequestState
  isDraft: boolean
  mergeability?: PullRequestMergeability
  baseBranch?: string
  className?: string
}) {
  const presentation = resolvePullRequestConflict({
    state,
    isDraft,
    ...(mergeability === undefined ? {} : { mergeability }),
    ...(baseBranch === undefined ? {} : { baseBranch })
  })
  if (presentation === null) return null
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        <presentation.Icon
          role="img"
          aria-label={presentation.label}
          className={cn('size-4 shrink-0', presentation.toneClassName, className)}
        />
      </TooltipTrigger>
      <TooltipPopup>{presentation.label}</TooltipPopup>
    </Tooltip>
  )
}

export function PullRequestActorAvatar({
  actor,
  className
}: {
  actor: PullRequestActor | null
  className?: string
}) {
  const login = actor?.login ?? 'ghost'
  const avatarUrl = actor?.avatarUrl ?? null
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
  return avatarUrl === null || failedAvatarUrl === avatarUrl ? (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-medium text-muted-foreground',
        className
      )}
    >
      {login.slice(0, 1).toUpperCase()}
    </span>
  ) : (
    <img
      aria-hidden
      alt=""
      src={avatarUrl}
      loading="lazy"
      className={cn('size-4 shrink-0 rounded-full bg-muted object-cover', className)}
      onError={() => setFailedAvatarUrl(avatarUrl)}
    />
  )
}

const DIFF_COUNT_FORMAT = new Intl.NumberFormat()

/** A diff line count with the viewer's digit grouping, so `83065` reads `83,065`. */
function formatDiffCount(count: number): string {
  return DIFF_COUNT_FORMAT.format(count)
}

/** Added and removed lines; left out when the host reported none rather than drawn as "+0 -0". */
export function PullRequestDiffStat({
  additions,
  deletions,
  className
}: {
  additions: number
  deletions: number
  className?: string
}) {
  if (additions === 0 && deletions === 0) {
    return null
  }
  return (
    <span className={cn('inline-flex items-baseline gap-1 tabular-nums', className)}>
      <span className="text-diff-addition-foreground">+{formatDiffCount(additions)}</span>
      <span className="text-diff-deletion">-{formatDiffCount(deletions)}</span>
    </span>
  )
}
