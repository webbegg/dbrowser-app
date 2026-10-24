// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One review conversation as the Code tab shows it, under its line or in the
 * list of conversations the diff has no line for: its comments in Markdown, a
 * reply box, and Resolve or Reopen. A resolved conversation starts folded.
 * What GitHub does not let the reader do is turned off with the reason; a
 * token GitHub refused for writing turns the conversation read-only and says
 * what to change in Settings. A reply that fails keeps its text.
 *
 * Ported from the upstream `ReviewThreadCard` without reactions or editing.
 */
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  MessageSquareIcon
} from 'lucide-react'
import { useState } from 'react'

import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import type { PullRequestReviewThreadsView } from '../../hooks/usePullRequestReviewThreads'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'
import { PullRequestMarkdown } from './PullRequestMarkdown'
import { formatRelativeTimeLabel } from './pullRequestList.logic'
import { PullRequestActorAvatar } from './pullRequestPresentation'
import { reviewThreadLocation } from './pullRequestReviewThreads.logic'

export type ReviewThreadActions = Pick<
  PullRequestReviewThreadsView,
  'readOnlyReason' | 'reply' | 'setResolved' | 'draft' | 'setDraft' | 'isExpanded' | 'setExpanded'
>

const CANNOT_REPLY = 'GitHub does not let you reply to this conversation.'
const CANNOT_RESOLVE = 'GitHub does not let you resolve this conversation.'
const CANNOT_REOPEN = 'GitHub does not let you reopen this conversation.'

export function PullRequestReviewThreadCard({
  thread,
  actions,
  showLocation = false,
  onOpenGitHub,
  onOpenSettings
}: {
  thread: PullRequestReviewThread
  actions: ReviewThreadActions
  /** Name the file and line: the card is listed apart from the diff. */
  showLocation?: boolean
  onOpenGitHub: (url: string) => Promise<void>
  onOpenSettings: () => void
}): React.JSX.Element {
  const { id, isResolved } = thread
  const [open, setOpen] = useState(() => actions.isExpanded(id) ?? !isResolved)
  const [text, setText] = useState(() => actions.draft(id))
  const [sending, setSending] = useState<'reply' | 'resolve' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Resolving folds the conversation, reopening unfolds it, unless the reader chose.
  const [shownResolved, setShownResolved] = useState(isResolved)
  if (shownResolved !== isResolved) {
    setShownResolved(isResolved)
    setOpen(actions.isExpanded(id) ?? !isResolved)
  }

  const readOnly = actions.readOnlyReason
  const resolveRefusal = isResolved
    ? thread.viewerCanUnresolve
      ? null
      : CANNOT_REOPEN
    : thread.viewerCanResolve
      ? null
      : CANNOT_RESOLVE
  const canSend = sending === null && readOnly === null && text.trim().length > 0

  const toggle = (): void => {
    actions.setExpanded(id, !open)
    setOpen(!open)
  }

  const sendReply = (): void => {
    if (!canSend) return
    setSending('reply')
    setError(null)
    void actions.reply(id, text).then((result) => {
      setSending(null)
      if (result.ok) setText('')
      // The text stays, so nothing written is lost.
      else setError(result.message)
    })
  }

  const changeResolved = (): void => {
    if (sending !== null || readOnly !== null || resolveRefusal !== null) return
    setSending('resolve')
    setError(null)
    const next = !isResolved
    void actions.setResolved(id, next).then((result) => {
      setSending(null)
      if (result.ok) actions.setExpanded(id, !next)
      else setError(result.message)
    })
  }

  const first = thread.comments[0]
  const more = thread.commentCount - thread.comments.length
  const threadUrl = thread.comments.at(-1)?.url ?? first?.url ?? null

  return (
    <div
      data-review-thread={id}
      data-resolved={String(isResolved)}
      className={cn(
        'mx-3 my-2 rounded-lg border border-border/70 bg-background text-sm shadow-xs',
        isResolved && 'border-dashed'
      )}
      // The viewer selects lines on pointer down and reads keys for scrolling.
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-expanded={open}
          aria-label={open ? 'Hide conversation' : 'Show conversation'}
          onClick={toggle}
        >
          {open ? (
            <ChevronDownIcon aria-hidden className="size-3.5" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3.5" />
          )}
        </Button>
        <MessageSquareIcon aria-hidden className="size-3.5 shrink-0" />
        {showLocation ? (
          <span data-thread-location className="min-w-0 truncate font-mono">
            {reviewThreadLocation(thread)}
          </span>
        ) : (
          <span className="min-w-0 truncate">
            {first?.author?.login ?? 'ghost'}
            {thread.commentCount > 1 ? ` and ${thread.commentCount - 1} more` : ''}
          </span>
        )}
        {isResolved ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-success-foreground">
            <CircleCheckIcon aria-hidden className="size-3.5" />
            Resolved
          </span>
        ) : null}
        {thread.isOutdated ? <span className="shrink-0">Outdated</span> : null}
        <Button
          size="xs"
          variant="outline"
          className="ml-auto shrink-0"
          disabled={sending !== null || readOnly !== null || resolveRefusal !== null}
          title={readOnly ?? resolveRefusal ?? undefined}
          onClick={changeResolved}
        >
          {sending === 'resolve'
            ? isResolved
              ? 'Reopening…'
              : 'Resolving…'
            : isResolved
              ? 'Reopen'
              : 'Resolve'}
        </Button>
      </div>
      {open ? (
        <div className="flex flex-col gap-3 border-t border-border/60 px-3 py-3">
          {thread.comments.map((comment) => (
            <div key={comment.id} data-review-comment={comment.id} className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <PullRequestActorAvatar actor={comment.author} />
                <span className="font-medium text-foreground">
                  {comment.author?.login ?? 'ghost'}
                </span>
                <span>{formatRelativeTimeLabel(comment.createdAt)}</span>
                {comment.url ? (
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label="Open comment on GitHub"
                    onClick={() => void onOpenGitHub(comment.url!).catch(() => undefined)}
                  >
                    <ExternalLinkIcon aria-hidden className="size-3" />
                  </Button>
                ) : null}
              </div>
              <PullRequestMarkdown text={comment.body} onOpenGitHub={onOpenGitHub} />
            </div>
          ))}
          {more > 0 ? (
            threadUrl ? (
              <Button
                size="xs"
                variant="ghost"
                className="self-start"
                onClick={() => void onOpenGitHub(threadUrl).catch(() => undefined)}
              >
                {more === 1 ? '1 more comment on GitHub' : `${more} more comments on GitHub`}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {more === 1 ? '1 more comment on GitHub.' : `${more} more comments on GitHub.`}
              </p>
            )
          ) : null}
          {readOnly !== null ? (
            <div
              role="note"
              data-review-read-only
              className="flex items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning-surface px-3 py-2 text-xs"
            >
              <span>{readOnly}</span>
              <Button size="xs" variant="outline" className="shrink-0" onClick={onOpenSettings}>
                <KeyRoundIcon aria-hidden className="size-3" />
                Open Settings
              </Button>
            </div>
          ) : thread.viewerCanReply ? (
            <div className="flex flex-col gap-2">
              <Textarea
                size="sm"
                aria-label="Reply"
                placeholder="Reply…"
                value={text}
                disabled={sending === 'reply'}
                onChange={(event) => {
                  setText(event.currentTarget.value)
                  actions.setDraft(id, event.currentTarget.value)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault()
                    sendReply()
                  }
                }}
              />
              <div className="flex items-center justify-end gap-2">
                <Button size="xs" disabled={!canSend} onClick={sendReply}>
                  {sending === 'reply' ? 'Sending…' : 'Reply'}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{CANNOT_REPLY}</p>
          )}
          {error !== null && error !== readOnly ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </div>
      ) : error !== null && error !== readOnly ? (
        <p role="alert" className="px-3 pb-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  )
}
