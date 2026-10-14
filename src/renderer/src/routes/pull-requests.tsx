import { createFileRoute } from '@tanstack/react-router'

import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { PullRequestListEmptyState } from '@renderer/components/pullRequest/PullRequestListEmptyState'

export const Route = createFileRoute('/pull-requests')({
  component: PullRequestsRoute
})

const noop = (): void => {}

// Placeholder until the pull request list lands: no projects can be read yet,
// so the page shows the list's no-projects state.
function PullRequestsRoute(): React.JSX.Element {
  return (
    <WorkspacePage title="Pull Requests" width="expanded" contentClassName="min-h-full gap-4">
      <PullRequestListEmptyState
        query=""
        filtered={false}
        hasProjects={false}
        canLoadMore={false}
        loadingMore={false}
        refreshing={false}
        onClearQuery={noop}
        onLoadMore={noop}
        onRefresh={noop}
      />
    </WorkspacePage>
  )
}
