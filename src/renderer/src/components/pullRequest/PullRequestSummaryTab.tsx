// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The Summary tab: the body as Markdown, the reviewers asked for, and every
 * check behind the rollup. Upstream's summary also carries the timeline,
 * reviews, merge box and speed actions; those arrive in later phases. The
 * checks are listed in full here rather than in upstream's popover, since the
 * panel has the room.
 */
import { UsersIcon } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'

import type {
  PullRequestCheck,
  PullRequestChecks,
  PullRequestDetail,
  PullRequestRequestedReviewer
} from '@shared/contracts'
import { cn } from '../../lib/utils'
import { Badge } from '../ui/badge'
import { PullRequestMarkdown } from './PullRequestMarkdown'
import {
  orderPullRequestChecks,
  pullRequestCheckBucketPresentation,
  pullRequestChecksRollup,
  pullRequestChecksTruncatedNote,
  summarizePullRequestChecks
} from './pullRequestDetail.logic'
import { markdownLinkTarget } from './pullRequestMarkdown.logic'
import { PullRequestActorAvatar } from './pullRequestPresentation'
import { usePullRequestLinkOpener } from './usePullRequestLinkOpener'

function SummarySection({
  title,
  aside,
  children
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <h3 className="shrink-0 text-xs font-medium text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

function ReviewerItem({ reviewer }: { reviewer: PullRequestRequestedReviewer }): React.JSX.Element {
  if (reviewer.kind === 'team') {
    return (
      <li className="flex min-w-0 items-center gap-1.5">
        <UsersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{reviewer.slug}</span>
        <span className="sr-only">(team)</span>
      </li>
    )
  }
  return (
    <li className="flex min-w-0 items-center gap-1.5">
      <PullRequestActorAvatar actor={reviewer} />
      <span className="truncate">{reviewer.login}</span>
    </li>
  )
}

function CheckItem({
  check,
  onOpenLink
}: {
  check: PullRequestCheck
  onOpenLink: ReturnType<typeof usePullRequestLinkOpener>
}): React.JSX.Element {
  const presentation = pullRequestCheckBucketPresentation(check.bucket)
  const target = markdownLinkTarget(check.url)
  const name = <span className="truncate font-medium text-foreground">{check.name}</span>
  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    event.preventDefault()
    if (target) onOpenLink(target)
  }
  return (
    <li className="flex min-w-0 items-start gap-2 px-3 py-2">
      <presentation.Icon
        aria-hidden
        className={cn('mt-0.5 size-3.5 shrink-0', presentation.toneClassName)}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          {target ? (
            <a
              href={target.url}
              rel="noopener noreferrer"
              onClick={onClick}
              className="flex min-w-0 items-center hover:underline"
            >
              {name}
            </a>
          ) : (
            name
          )}
          {check.workflow ? (
            <span className="truncate text-xs text-muted-foreground">{check.workflow}</span>
          ) : null}
          <span className="sr-only">{presentation.label}</span>
          {check.required ? (
            <Badge size="sm" variant="outline">
              Required
            </Badge>
          ) : null}
        </div>
        {check.description ? (
          <p className="text-xs text-muted-foreground">{check.description}</p>
        ) : null}
      </div>
    </li>
  )
}

function ChecksSection({
  checks,
  onOpenLink
}: {
  checks: PullRequestChecks
  onOpenLink: ReturnType<typeof usePullRequestLinkOpener>
}): React.JSX.Element {
  const rollup = pullRequestChecksRollup(checks.state)
  const truncatedNote = pullRequestChecksTruncatedNote(checks)
  return (
    <SummarySection
      title="Checks"
      aside={
        <span className="ml-auto flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <rollup.Icon aria-hidden className={cn('size-3.5 shrink-0', rollup.toneClassName)} />
          <span className="truncate">{rollup.label}</span>
          {checks.items.length > 0 ? (
            <span className="shrink-0 tabular-nums">
              · {summarizePullRequestChecks(checks.items, { truncated: checks.truncated })}
            </span>
          ) : null}
        </span>
      }
    >
      {checks.items.length > 0 ? (
        <ul
          aria-label="Checks"
          className="divide-y divide-border/60 rounded-lg border border-border/60"
        >
          {/* Keyed by position as well: the host decides how many runs share a name. */}
          {orderPullRequestChecks(checks.items).map((check, index) => (
            <CheckItem
              key={`${index}:${check.workflow ?? ''}:${check.name}`}
              check={check}
              onOpenLink={onOpenLink}
            />
          ))}
        </ul>
      ) : null}
      {truncatedNote ? <p className="text-xs text-muted-foreground">{truncatedNote}</p> : null}
    </SummarySection>
  )
}

export function PullRequestSummaryTab({
  detail,
  onOpenGitHub
}: {
  detail: PullRequestDetail
  onOpenGitHub: (url: string) => Promise<void>
}): React.JSX.Element {
  const openLink = usePullRequestLinkOpener(onOpenGitHub)
  return (
    <div className="space-y-6 px-4 py-4">
      {detail.body.trim().length > 0 ? (
        <PullRequestMarkdown text={detail.body} onOpenGitHub={onOpenGitHub} />
      ) : (
        <p className="text-sm text-muted-foreground italic">No description provided.</p>
      )}
      <SummarySection title="Reviewers">
        {detail.requestedReviewers.length > 0 ? (
          <ul aria-label="Requested reviewers" className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
            {detail.requestedReviewers.map((reviewer) => (
              <ReviewerItem
                key={reviewer.kind === 'team' ? `team:${reviewer.slug}` : `user:${reviewer.login}`}
                reviewer={reviewer}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No reviewers requested.</p>
        )}
      </SummarySection>
      <ChecksSection checks={detail.checks} onOpenLink={openLink} />
    </div>
  )
}
