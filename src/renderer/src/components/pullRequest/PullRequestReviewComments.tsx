// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The review being written as the Code tab shows it under a line: the box a
 * comment is written in once lines are selected, and each pending comment,
 * which can be edited or removed until the review is sent. Nothing here
 * reaches GitHub; the review submit bar sends them all at once.
 *
 * Ported from the upstream `PendingReviewCommentCard` and the draft card of
 * `PullRequestReviewAnnotation`, without the agent hand-off.
 */
import { MessageSquarePlusIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import {
  REVIEW_COMPOSER_BOX,
  type PendingReviewComment,
  type PullRequestReviewView,
  type ReviewCommentAnchor
} from '../../hooks/usePullRequestReview'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'
import { PullRequestMarkdown } from './PullRequestMarkdown'
import { reviewAnchorLabel } from './pullRequestReview.logic'

export type ReviewCommentActions = Pick<
  PullRequestReviewView,
  'addComment' | 'cancelComment' | 'updateComment' | 'removeComment' | 'text' | 'setText'
>

/** The viewer selects lines on pointer down and reads keys for scrolling; a card keeps both. */
const keepEvents = {
  onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
  onKeyDown: (event: React.KeyboardEvent) => event.stopPropagation()
}

const isSubmitKey = (event: React.KeyboardEvent): boolean =>
  event.key === 'Enter' && (event.metaKey || event.ctrlKey)

/** The comment being written on the selected lines. */
export function PullRequestReviewComposer({
  anchor,
  actions,
  onClose
}: {
  anchor: ReviewCommentAnchor
  actions: ReviewCommentActions
  /** The composer closed, added or not: the viewer's selection goes. */
  onClose: () => void
}): React.JSX.Element {
  const [text, setText] = useState(() => actions.text(REVIEW_COMPOSER_BOX))
  const canAdd = text.trim().length > 0
  const add = (): void => {
    if (!canAdd) return
    actions.addComment(text)
    onClose()
  }
  return (
    <div
      data-review-composer
      className="mx-3 my-2 flex flex-col gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-sm shadow-xs"
      {...keepEvents}
    >
      <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
        <MessageSquarePlusIcon aria-hidden className="size-3.5" />
        <span className="font-mono">{reviewAnchorLabel(anchor)}</span>
      </span>
      <Textarea
        size="sm"
        aria-label="Comment"
        placeholder="Leave a comment…"
        autoFocus
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value)
          actions.setText(REVIEW_COMPOSER_BOX, event.currentTarget.value)
        }}
        onKeyDown={(event) => {
          if (isSubmitKey(event)) {
            event.preventDefault()
            add()
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            actions.cancelComment()
            onClose()
          }}
        >
          Cancel
        </Button>
        <Button size="xs" disabled={!canAdd} onClick={add}>
          Add comment
        </Button>
      </div>
    </div>
  )
}

/** One comment waiting for the review to be sent. */
export function PullRequestPendingCommentCard({
  comment,
  actions,
  onOpenGitHub
}: {
  comment: PendingReviewComment
  actions: ReviewCommentActions
  onOpenGitHub: (url: string) => Promise<void>
}): React.JSX.Element {
  const [editing, setEditing] = useState(() => actions.text(comment.id).length > 0)
  const [text, setText] = useState(() => actions.text(comment.id) || comment.body)
  const save = (): void => {
    if (text.trim().length === 0) return
    actions.updateComment(comment.id, text)
    setEditing(false)
  }
  return (
    <div
      data-pending-comment={comment.id}
      className="mx-3 my-2 rounded-lg border border-dashed border-border/70 bg-background text-sm shadow-xs"
      {...keepEvents}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-medium text-foreground">
          Pending
        </span>
        <span className="min-w-0 truncate font-mono">{reviewAnchorLabel(comment)}</span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-1">
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label="Edit pending comment"
            onClick={() => {
              setText(comment.body)
              setEditing(true)
            }}
          >
            <PencilIcon aria-hidden className="size-3" />
          </Button>
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label="Remove pending comment"
            onClick={() => actions.removeComment(comment.id)}
          >
            <Trash2Icon aria-hidden className="size-3" />
          </Button>
        </span>
      </div>
      <div className="border-t border-border/60 px-3 py-3">
        {editing ? (
          <div className="flex flex-col gap-2">
            <Textarea
              size="sm"
              aria-label="Edit comment"
              autoFocus
              value={text}
              onChange={(event) => {
                setText(event.currentTarget.value)
                actions.setText(comment.id, event.currentTarget.value)
              }}
              onKeyDown={(event) => {
                if (isSubmitKey(event)) {
                  event.preventDefault()
                  save()
                }
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  actions.setText(comment.id, '')
                  setEditing(false)
                }}
              >
                Cancel
              </Button>
              <Button size="xs" disabled={text.trim().length === 0} onClick={save}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <PullRequestMarkdown text={comment.body} onOpenGitHub={onOpenGitHub} />
        )}
      </div>
    </div>
  )
}
