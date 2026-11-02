/**
 * The right panel's Review tab: one action that asks the agent to review
 * the project's changes against the merge-base with the default branch. It
 * opens the agent panel and hands it the review prompt, which the panel
 * submits once its session is attached (see `agentPanelStore.sendPrompt`),
 * so the developer follows and continues the review there.
 */
import { EyeIcon } from 'lucide-react'
import { useEffect } from 'react'

import { useAgentPanelStore } from '@renderer/agentPanelStore'
import { Button } from '@renderer/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { selectProjectLocalChanges, useLocalChangesStore } from '@renderer/localChangesStore'
import { reviewPrompt } from './agentPrompts.logic'
import { reviewTabView } from './reviewTab.logic'

export function ReviewTab({ projectId }: { projectId: string }): React.JSX.Element {
  const refresh = useLocalChangesStore((state) => state.refresh)
  const entry = useLocalChangesStore((state) => selectProjectLocalChanges(state, projectId))
  const view = reviewTabView(entry)
  useEffect(() => {
    void refresh(projectId)
  }, [projectId, refresh])

  return (
    <Empty size="compact" data-review-tab="">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <EyeIcon />
        </EmptyMedia>
        <EmptyTitle>Review with Claude</EmptyTitle>
        <EmptyDescription>
          {view.kind === 'ready' ? (
            <>
              Ask the agent to review{' '}
              {view.fileCount === 1 ? '1 changed file' : `${view.fileCount} changed files`} against{' '}
              <span className="font-medium text-foreground">{view.base.defaultBranch}</span>{' '}
              (merge-base <span className="font-mono">{view.shortMergeBase}</span>).
            </>
          ) : (
            <span data-review-unavailable="">{view.reason}</span>
          )}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          size="xs"
          disabled={view.kind !== 'ready'}
          onClick={() => {
            if (view.kind !== 'ready') return
            useAgentPanelStore.getState().sendPrompt(projectId, reviewPrompt(view.base))
          }}
        >
          Review changes
        </Button>
      </EmptyContent>
    </Empty>
  )
}
