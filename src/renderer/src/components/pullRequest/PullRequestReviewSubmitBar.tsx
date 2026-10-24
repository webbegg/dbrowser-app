// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The foot of the Code tab: how many comments are pending, an optional
 * summary, and the verdict that sends the review with them, Comment, Request
 * changes or Approve. GitHub refuses an empty comment or change request, and
 * an approval or change request on the reader's own pull request, so those
 * stay off with the reason. A token GitHub refused for writing shows the same
 * read-only state as the conversations, with the way to Settings. A review
 * that fails keeps everything written.
 *
 * Ported from the upstream `PullRequestReviewForm`.
 */
import { KeyRoundIcon } from 'lucide-react'

import {
  pullRequestSubmitReviewRefusal,
  type PullRequestReviewEvent
} from '@shared/contracts/pullRequestReview'
import type { PullRequestReviewView } from '../../hooks/usePullRequestReview'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'
import { toastManager } from '../ui/toast'

const OWN_PULL_REQUEST = 'You can’t approve or request changes on your own pull request.'

const SENT_TITLES: Record<PullRequestReviewEvent, string> = {
  COMMENT: 'Review sent',
  APPROVE: 'Pull request approved',
  REQUEST_CHANGES: 'Changes requested'
}

const SENDING_LABELS: Record<PullRequestReviewEvent, string> = {
  COMMENT: 'Sending…',
  APPROVE: 'Approving…',
  REQUEST_CHANGES: 'Requesting…'
}

export function PullRequestReviewSubmitBar({
  review,
  readOnlyReason,
  viewerDidAuthor,
  onOpenSettings
}: {
  review: PullRequestReviewView
  /** GitHub refused a write for this token; shared with the conversations. */
  readOnlyReason: string | null
  viewerDidAuthor: boolean
  onOpenSettings: () => void
}): React.JSX.Element {
  const count = review.comments.length
  const busy = review.sending !== null
  const blocked = readOnlyReason !== null || busy
  const empty =
    pullRequestSubmitReviewRefusal({
      event: 'COMMENT',
      body: review.body,
      comments: review.comments
    }) !== null

  const send = (event: PullRequestReviewEvent): void => {
    void review.submit(event).then((result) => {
      if (result.ok) toastManager.add({ type: 'success', title: SENT_TITLES[event] })
    })
  }

  const verdict = (
    event: PullRequestReviewEvent,
    label: string,
    disabledReason: string | null,
    variant: 'default' | 'outline'
  ): React.JSX.Element => (
    <Button
      size="xs"
      variant={variant}
      disabled={blocked || disabledReason !== null}
      title={readOnlyReason ?? disabledReason ?? undefined}
      onClick={() => send(event)}
    >
      {review.sending === event ? SENDING_LABELS[event] : label}
    </Button>
  )

  const emptyReason = empty ? 'Write a summary or add a comment first.' : null
  return (
    <section
      data-review-submit
      aria-label="Review"
      className="flex shrink-0 flex-col gap-2 border-t border-border/60 px-4 py-2 text-xs"
    >
      {readOnlyReason !== null ? (
        <div
          role="note"
          data-review-read-only
          className="flex items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning-surface px-3 py-2"
        >
          <span>{readOnlyReason}</span>
          <Button size="xs" variant="outline" className="shrink-0" onClick={onOpenSettings}>
            <KeyRoundIcon aria-hidden className="size-3" />
            Open Settings
          </Button>
        </div>
      ) : null}
      <Textarea
        size="sm"
        aria-label="Review summary"
        placeholder="Leave a summary (optional)"
        value={review.body}
        disabled={blocked}
        onChange={(event) => review.setBody(event.currentTarget.value)}
      />
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <span data-pending-count className="tabular-nums">
          {count === 0
            ? 'No pending comments'
            : count === 1
              ? '1 pending comment'
              : `${count} pending comments`}
        </span>
        {viewerDidAuthor ? <span>{OWN_PULL_REQUEST}</span> : null}
        <div className="ml-auto flex items-center gap-2">
          {verdict('COMMENT', 'Comment', emptyReason, 'outline')}
          {verdict(
            'REQUEST_CHANGES',
            'Request changes',
            viewerDidAuthor ? OWN_PULL_REQUEST : emptyReason,
            'outline'
          )}
          {verdict('APPROVE', 'Approve', viewerDidAuthor ? OWN_PULL_REQUEST : null, 'default')}
        </div>
      </div>
      {review.error !== null ? (
        <p role="alert" className="text-destructive-foreground">
          {review.error}
        </p>
      ) : null}
    </section>
  )
}
