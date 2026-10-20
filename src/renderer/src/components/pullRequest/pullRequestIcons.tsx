// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import {
  GitMergeIcon,
  GitPullRequestArrowIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  TriangleAlertIcon
} from 'lucide-react'

import type { PullRequestState } from '@shared/contracts/pullRequest'

export const PullRequestGlyph = {
  pullRequest: GitPullRequestArrowIcon,
  draft: GitPullRequestDraftIcon,
  closed: GitPullRequestClosedIcon,
  merged: GitMergeIcon,
  conflicting: TriangleAlertIcon
} as const

export type PullRequestGlyphIcon = (typeof PullRequestGlyph)[keyof typeof PullRequestGlyph]

export interface PullRequestStatePresentation {
  readonly label: string
  readonly toneClassName: string
  readonly Icon: PullRequestGlyphIcon
}

export const PULL_REQUEST_STATE_PRESENTATION = {
  open: {
    label: 'Open',
    toneClassName: 'text-emerald-600 dark:text-emerald-300/90',
    Icon: PullRequestGlyph.pullRequest
  },
  draft: {
    label: 'Draft',
    toneClassName: 'text-zinc-500 dark:text-zinc-400/80',
    Icon: PullRequestGlyph.draft
  },
  closed: {
    label: 'Closed',
    toneClassName: 'text-red-600 dark:text-red-300/90',
    Icon: PullRequestGlyph.closed
  },
  merged: {
    label: 'Merged',
    toneClassName: 'text-violet-600 dark:text-violet-300/90',
    Icon: PullRequestGlyph.merged
  }
} as const satisfies Record<PullRequestState | 'draft', PullRequestStatePresentation>
