// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The row shape the pull request list draws: a status column, then two lines —
 * number and title with the diff counts on the right; author and whatever else
 * the caller shows under them with the time on the right. The caller owns the
 * wrapper and hands in the slots.
 */
import type { ReactNode } from 'react'

import type {
  PullRequestActor,
  PullRequestMergeability,
  PullRequestState
} from '@shared/contracts/pullRequest'
import { cn } from '../../lib/utils'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import { formatRelativeTimeLabel } from './pullRequestList.logic'
import {
  PullRequestActorAvatar,
  PullRequestConflictGlyph,
  PullRequestStateGlyph
} from './pullRequestPresentation'

export const PULL_REQUEST_ROW_CLASS =
  'group/pr-row flex w-full items-center gap-2 rounded-md py-1 pr-1 text-left'

export const PULL_REQUEST_ROW_NUMBER_CLASS =
  'shrink-0 font-mono text-xs tabular-nums text-muted-foreground'

/**
 * The conflict warning rides the corner of the lifecycle glyph, so the leading
 * slot stays one icon wide and titles line up whether or not a row is blocked.
 */
export function PullRequestRowGlyph({
  state,
  isDraft,
  mergeability,
  baseBranch,
  className
}: {
  state: PullRequestState
  isDraft: boolean
  mergeability?: PullRequestMergeability | undefined
  baseBranch?: string | undefined
  className?: string
}) {
  return (
    <span className={cn('flex w-4 shrink-0 flex-col items-center gap-0.5', className)}>
      <span className="relative inline-flex">
        <PullRequestStateGlyph state={state} isDraft={isDraft} />
        <span className="absolute -right-1 -bottom-1 inline-flex">
          <PullRequestConflictGlyph
            state={state}
            isDraft={isDraft}
            {...(mergeability === undefined ? {} : { mergeability })}
            {...(baseBranch === undefined ? {} : { baseBranch })}
            className="size-3 fill-background [stroke-width:2.5]"
          />
        </span>
      </span>
    </span>
  )
}

export function PullRequestRowLines({
  number,
  title,
  status,
  signals,
  meta,
  metaClassName,
  updatedAt
}: {
  /** The `#n` reference. */
  number: ReactNode
  title: ReactNode
  /** Right end of the first line: diff counts. */
  status?: ReactNode
  /** Right after the title text: checks and review verdict glyphs. */
  signals?: ReactNode
  /** Left of the second line: author, then repository and labels. */
  meta?: ReactNode
  metaClassName?: string
  updatedAt?: string | null | undefined
}) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 items-center gap-1.5">
        {number}
        <span className="min-w-0 truncate text-sm">{title}</span>
        {signals ? (
          <span className="flex shrink-0 items-center gap-1 text-2xs">{signals}</span>
        ) : null}
        {status ? (
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-2xs">{status}</span>
        ) : null}
      </span>
      <span
        className={cn(
          'flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground',
          metaClassName
        )}
      >
        {meta}
        {updatedAt ? (
          <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">
            {formatRelativeTimeLabel(updatedAt)}
          </span>
        ) : null}
      </span>
    </span>
  )
}

/** Avatar and login at the meta line's own size, with the actor's full name on hover. */
export function PullRequestRowAuthor({
  actor,
  className,
  labelClassName
}: {
  actor: PullRequestActor | null
  className?: string
  labelClassName?: string
}) {
  const login = actor?.login ?? 'ghost'
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className={cn('inline-flex min-w-0 items-center gap-1', className)} />}
      >
        <PullRequestActorAvatar actor={actor} className="size-3.5" />
        <span className={cn('truncate', labelClassName)}>{login}</span>
      </TooltipTrigger>
      <TooltipPopup side="top">
        {actor?.name && actor.name !== login ? `${actor.name} (@${login})` : login}
      </TooltipPopup>
    </Tooltip>
  )
}
