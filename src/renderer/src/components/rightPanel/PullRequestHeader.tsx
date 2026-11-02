/**
 * The right panel's header, at titlebar height: the pull request whose head
 * is the project's checked-out branch, as a `#number` chip that opens it on
 * GitHub, and its merge status as an icon and text. The header is tinted
 * green when the pull request is ready to merge, as Conductor's is. Without
 * a pull request it shows the branch name; when there cannot be one it says
 * why (not a git repository, no GitHub remote, signed out). A named branch
 * without a pull request gets a Create PR action, which asks the agent to
 * open one (see `agentPanelStore.sendPrompt`) instead of calling GitHub.
 *
 * It reads when it mounts, again past main's short GitHub cache when the
 * window regains focus, and on an interval while the window is visible, so
 * a branch switched in a terminal shows up without a reload.
 */
import {
  ArrowUpRightIcon,
  BanIcon,
  CircleCheckIcon,
  CircleDotDashedIcon,
  CircleXIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestArrowIcon,
  GitPullRequestClosedIcon,
  GitPullRequestCreateIcon,
  GitPullRequestDraftIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  type LucideIcon
} from 'lucide-react'
import { useEffect } from 'react'

import { useAgentPanelStore } from '@renderer/agentPanelStore'
import { usePullRequestLinkOpener } from '@renderer/components/pullRequest/usePullRequestLinkOpener'
import { Button } from '@renderer/components/ui/button'
import {
  selectProjectCurrentPullRequest,
  useCurrentPullRequestStore
} from '@renderer/currentPullRequestStore'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { selectProjectLocalChanges, useLocalChangesStore } from '@renderer/localChangesStore'
import { createPullRequestPrompt } from './agentPrompts.logic'
import { MergeButton } from './MergeButton'
import {
  PULL_REQUEST_HEADER_REFRESH_INTERVAL_MS,
  PULL_REQUEST_MERGE_STATUS_LABEL,
  pullRequestHeaderView,
  type PullRequestHeaderNoticeReason,
  type PullRequestHeaderView,
  type PullRequestMergeStatus
} from './pullRequestHeader.logic'

const MERGE_STATUS_PRESENTATION: Readonly<
  Record<PullRequestMergeStatus, { readonly Icon: LucideIcon; readonly className: string }>
> = {
  ready: { Icon: CircleCheckIcon, className: 'text-success-foreground' },
  checks_running: { Icon: CircleDotDashedIcon, className: 'text-warning-foreground' },
  checks_failing: { Icon: CircleXIcon, className: 'text-destructive-foreground' },
  conflicts: { Icon: TriangleAlertIcon, className: 'text-destructive-foreground' },
  blocked: { Icon: BanIcon, className: 'text-warning-foreground' },
  draft: { Icon: GitPullRequestDraftIcon, className: 'text-muted-foreground' },
  merged: { Icon: GitMergeIcon, className: 'text-violet-600 dark:text-violet-300/90' },
  closed: { Icon: GitPullRequestClosedIcon, className: 'text-destructive-foreground' },
  checking: { Icon: LoaderCircleIcon, className: 'text-muted-foreground [&_svg]:animate-spin' }
}

const NOTICE_ICON: Readonly<Record<PullRequestHeaderNoticeReason, LucideIcon>> = {
  not_a_repository: GitBranchIcon,
  no_github_remote: GitPullRequestArrowIcon,
  signed_out: GitPullRequestArrowIcon,
  error: TriangleAlertIcon
}

/** Reads now, past the cache on window focus, and on an interval while the window is visible. */
function useLiveCurrentPullRequest(projectId: string): void {
  const refresh = useCurrentPullRequestStore((state) => state.refresh)
  useEffect(() => {
    const onFocus = (): void => {
      void refresh(projectId, { force: true })
    }
    const onInterval = (): void => {
      if (document.visibilityState === 'visible') void refresh(projectId)
    }
    void refresh(projectId)
    const timer = setInterval(onInterval, PULL_REQUEST_HEADER_REFRESH_INTERVAL_MS)
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [projectId, refresh])
}

function openPullRequestOnGitHub(url: string): Promise<void> {
  const open = window.desktopBridge?.openPullRequestUrl
  return open ? open(url) : Promise.reject(new Error('Open the desktop app to follow links.'))
}

function MergeStatus({ status }: { status: PullRequestMergeStatus }): React.JSX.Element {
  const { Icon, className } = MERGE_STATUS_PRESENTATION[status]
  return (
    <span
      className={cn('flex min-w-0 items-center gap-1.5 font-medium text-xs', className)}
      data-merge-status={status}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{PULL_REQUEST_MERGE_STATUS_LABEL[status]}</span>
    </span>
  )
}

function PullRequestChip({ number, url }: { number: number; url: string }): React.JSX.Element {
  const openLink = usePullRequestLinkOpener(openPullRequestOnGitHub)
  return (
    <button
      type="button"
      className="flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background/60 px-1.5 font-medium text-foreground text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring [-webkit-app-region:no-drag]"
      aria-label={`Open pull request #${number} on GitHub`}
      title="Open on GitHub"
      onClick={() => openLink({ kind: 'github', url })}
      data-pull-request-chip=""
    >
      <GitPullRequestArrowIcon aria-hidden className="size-3.5 text-muted-foreground" />#{number}
      <ArrowUpRightIcon aria-hidden className="size-3 text-muted-foreground" />
    </button>
  )
}

function BranchName({ branch }: { branch: string | null }): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs">
      <GitBranchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {branch === null ? (
        <span className="text-muted-foreground">Detached HEAD</span>
      ) : (
        <span className="truncate font-medium text-foreground" data-pull-request-branch="">
          {branch}
        </span>
      )}
    </span>
  )
}

/**
 * Asks the agent to open a pull request for `branch`. The prompt names the
 * default branch and the merge-base when the local changes read the same
 * branch; otherwise it leaves the base to the repository's default.
 */
function CreatePullRequestButton({
  projectId,
  branch
}: {
  projectId: string
  branch: string
}): React.JSX.Element {
  const response = useLocalChangesStore(
    (state) => selectProjectLocalChanges(state, projectId).response
  )
  const base = response?.ok && response.branch === branch ? response : null
  return (
    <Button
      size="xs"
      variant="outline"
      className="shrink-0 [-webkit-app-region:no-drag]"
      title="Ask the agent to open a pull request"
      onClick={() =>
        useAgentPanelStore.getState().sendPrompt(projectId, createPullRequestPrompt(branch, base))
      }
      data-create-pull-request=""
    >
      <GitPullRequestCreateIcon aria-hidden />
      Create PR
    </Button>
  )
}

function HeaderContent({
  projectId,
  view
}: {
  projectId: string
  view: PullRequestHeaderView
}): React.JSX.Element {
  switch (view.kind) {
    case 'loading':
      return (
        <span
          className="h-3 w-32 animate-pulse rounded bg-muted"
          aria-label="Loading pull request"
          data-pull-request-loading=""
        />
      )
    case 'pull_request':
      return (
        <>
          <PullRequestChip number={view.pullRequest.number} url={view.pullRequest.url} />
          <MergeStatus status={view.status} />
          <span className="flex-1" />
          <MergeButton pullRequest={view.pullRequest} status={view.status} />
        </>
      )
    case 'no_pull_request':
      return (
        <>
          <BranchName branch={view.branch} />
          <span className="shrink-0 text-muted-foreground text-xs">No pull request</span>
          <span className="flex-1" />
          {view.branch === null ? null : (
            <CreatePullRequestButton projectId={projectId} branch={view.branch} />
          )}
        </>
      )
    case 'notice': {
      const Icon = NOTICE_ICON[view.reason]
      return (
        <span
          className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs"
          role={view.reason === 'error' ? 'alert' : undefined}
          title={view.branch === null ? undefined : `Branch ${view.branch}`}
          data-pull-request-notice={view.reason}
        >
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{view.title}</span>
        </span>
      )
    }
  }
}

export function PullRequestHeader({ projectId }: { projectId: string }): React.JSX.Element {
  useLiveCurrentPullRequest(projectId)
  const entry = useCurrentPullRequestStore((state) =>
    selectProjectCurrentPullRequest(state, projectId)
  )
  const view = pullRequestHeaderView(entry)
  const ready = view.kind === 'pull_request' && view.status === 'ready'
  return (
    <div
      className={cn(
        'flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-border border-b px-3 transition-colors',
        ready && 'border-success/30 bg-success/10',
        isElectron && 'drag-region wco:pr-(--workspace-native-controls-inset)'
      )}
      data-right-panel-region="header"
      data-ready={ready ? '' : undefined}
    >
      <HeaderContent projectId={projectId} view={view} />
    </div>
  )
}
