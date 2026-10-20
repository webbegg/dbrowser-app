// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The list's error state. The caller names the fix (connect GitHub, wait for
 * the rate limit, check the network) and may hand in its own action beside
 * Retry.
 */
import type { ReactNode } from 'react'

import { Button } from '../ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../ui/empty'
import { RefreshIcon } from '../ui/refresh-icon'
import { PullRequestGlyph } from './pullRequestIcons'

export function PullRequestsUnavailableState({
  title = 'Could not load pull requests',
  error,
  onRetry,
  refreshing = false,
  action
}: {
  title?: string
  error: string
  onRetry?: () => void
  refreshing?: boolean
  /** A fix the reader can take from here, such as "Connect GitHub". */
  action?: ReactNode
}) {
  return (
    <Empty className="scrollbar-gutter-both min-h-0 justify-center-safe overflow-y-auto [&>*]:shrink-0">
      <EmptyMedia variant="icon">
        <PullRequestGlyph.pullRequest />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{error}</EmptyDescription>
      </EmptyHeader>
      {onRetry || action ? (
        <div className="flex flex-wrap justify-center gap-2">
          {action}
          {onRetry ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onRetry}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              <RefreshIcon size="sm" refreshing={refreshing} />
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
    </Empty>
  )
}
