// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One pull request on the list page. Pressing it opens the pull request in
 * the detail panel beside the list; a trailing button still opens it on
 * GitHub. The stack popover, speed actions and link context menu of the
 * upstream row are left out.
 */
import { ExternalLinkIcon, SearchIcon } from 'lucide-react'
import { memo } from 'react'

import type { PullRequestListEntry } from '@shared/contracts/pullRequest'
import { cn } from '../../lib/utils'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import {
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowGlyph,
  PullRequestRowLines
} from './PullRequestListRow'
import {
  PullRequestChecksGlyph,
  PullRequestDiffStat,
  PullRequestLabelChip,
  PullRequestReviewDecisionGlyph
} from './pullRequestPresentation'

/**
 * Each slot past the first only appears once the meta line is wide enough to
 * hold it, so a narrow row shows one label and a "+N" while a wide one spreads
 * out up to three.
 */
const LABEL_SLOTS = [
  { overflow: '@xl/pr-row-meta:hidden' },
  { overflow: '@3xl/pr-row-meta:hidden' },
  { overflow: '' }
] as const

function PullRequestRowLabels({ labels }: { labels: PullRequestListEntry['labels'] }) {
  if (labels.length === 0) return null
  return (
    <span className="flex min-w-0 items-center gap-1">
      {LABEL_SLOTS.map((slot, index) => {
        const label = labels[index]
        if (!label) return null
        const remaining = labels.length - index - 1
        return (
          <PullRequestLabelChip
            key={label.name}
            label={label}
            className={
              index === 0
                ? ''
                : index === 1
                  ? 'hidden @xl/pr-row-meta:inline-flex'
                  : 'hidden @3xl/pr-row-meta:inline-flex'
            }
          >
            {remaining > 0 ? (
              <span className={cn('shrink-0', slot.overflow)}>+{remaining}</span>
            ) : null}
          </PullRequestLabelChip>
        )
      })}
    </span>
  )
}

const PAGE_ROW_CLASS = 'px-3 py-2.5'

function PullRequestRowImpl({
  entry,
  showRepository,
  matchedElsewhere,
  selected = false,
  onSelect,
  onOpenOnGitHub
}: {
  entry: PullRequestListEntry
  showRepository: boolean
  /**
   * A search found this, but in something the row does not show — a
   * description, a comment, a commit message.
   */
  matchedElsewhere?: boolean
  /** This row's pull request is the one open in the detail panel. */
  selected?: boolean
  onSelect: (entry: PullRequestListEntry) => void
  onOpenOnGitHub: (entry: PullRequestListEntry) => void
}) {
  return (
    <div
      className={cn(
        'group/pr-row flex items-center rounded-md [content-visibility:auto] [contain-intrinsic-block-size:56.5px]',
        selected ? 'bg-accent' : 'hover:bg-accent/60'
      )}
    >
      <button
        type="button"
        onClick={() => onSelect(entry)}
        title={`Show #${entry.number}`}
        {...(selected ? { 'aria-current': true } : {})}
        className={cn(
          PULL_REQUEST_ROW_CLASS,
          PAGE_ROW_CLASS,
          'min-w-0 flex-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring'
        )}
      >
        <PullRequestRowGlyph
          state={entry.state}
          isDraft={entry.isDraft}
          mergeability={entry.mergeability}
          baseBranch={entry.baseBranch}
          className="mt-0.75 self-start"
        />
        <PullRequestRowLines
          number={<span className={PULL_REQUEST_ROW_NUMBER_CLASS}>#{entry.number}</span>}
          title={entry.title}
          signals={
            <>
              {entry.checksState === undefined ? null : (
                <PullRequestChecksGlyph checksState={entry.checksState} />
              )}
              {entry.reviewDecision === undefined ? null : (
                <PullRequestReviewDecisionGlyph decision={entry.reviewDecision} />
              )}
            </>
          }
          status={
            <PullRequestDiffStat
              additions={entry.additions}
              deletions={entry.deletions}
              className="font-mono"
            />
          }
          metaClassName="@container/pr-row-meta"
          meta={
            <>
              {matchedElsewhere ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="flex min-w-6 items-center gap-1 overflow-hidden rounded-full border border-border/60 px-1 text-3xs" />
                    }
                  >
                    <span className="sr-only">matched in the description</span>
                    <SearchIcon aria-hidden className="size-3 shrink-0" />
                    <span aria-hidden className="hidden truncate @xs/pr-row-meta:block">
                      matched in the description
                    </span>
                  </TooltipTrigger>
                  <TooltipPopup side="top">Matched in the description</TooltipPopup>
                </Tooltip>
              ) : null}
              <PullRequestRowAuthor
                actor={entry.author}
                className="min-w-3.5 max-w-40"
                labelClassName="sr-only @xs/pr-row-meta:not-sr-only @xs/pr-row-meta:truncate"
              />
              {showRepository ? <span className="truncate">{entry.repository}</span> : null}
              {entry.labels.length > 0 ? <PullRequestRowLabels labels={entry.labels} /> : null}
            </>
          }
          updatedAt={entry.updatedAt}
        />
      </button>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={`Open #${entry.number} on GitHub`}
              onClick={() => onOpenOnGitHub(entry)}
              className="mr-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/pr-row:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          }
        >
          <ExternalLinkIcon aria-hidden className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup>Open on GitHub</TooltipPopup>
      </Tooltip>
    </div>
  )
}

/**
 * Memoized: the list re-renders on every keystroke of a search and every
 * refresh, and a row whose entry is unchanged has nothing new to say.
 */
export const PullRequestRow = memo(PullRequestRowImpl)
