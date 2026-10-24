// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The selected pull request beside the list: a header with its identity,
 * state and branches, a tab bar, and the active tab. Upstream's panel lives in
 * the right panel with checkout, merge and agent actions; dbrowser keeps the
 * header and tab structure only and reads through `usePullRequestDetail`.
 * Tabs are listed in `DETAIL_TABS` and rendered by `DetailTabContent`, so a
 * new tab is one entry and one case. The Code tab, which brings the diff
 * viewer and its workers, loads on first use.
 *
 * `PullRequestDetailView` draws a state it is handed; `PullRequestDetailPanel`
 * connects it to the detail read and the pull request opener.
 */
import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  FileDiffIcon,
  KeyRoundIcon,
  LockIcon,
  XIcon
} from 'lucide-react'
import { lazy, Suspense, useState, type ReactNode } from 'react'

import type { PullRequestDetail, PullRequestDetailError } from '@shared/contracts'
import { usePullRequestDetail } from '../../hooks/usePullRequestDetail'
import { cn } from '../../lib/utils'
import { ipcErrorMessage } from '../../projectsStore'
import { usePullRequestsStore } from '../../pullRequestsStore'
import { DiffPanelLoadingState } from '../diffs/DiffPanelLoadingState'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { RefreshIcon } from '../ui/refresh-icon'
import { Skeleton } from '../ui/skeleton'
import { toastManager } from '../ui/toast'
import { Toggle, ToggleGroup } from '../ui/toggle-group'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import { PullRequestsUnavailableState } from './PullRequestsUnavailableState'
import { PullRequestSummaryTab } from './PullRequestSummaryTab'
import {
  PULL_REQUEST_READ_ONLY_HINT,
  isPullRequestReadOnly,
  pullRequestErrorPresentation,
  type PullRequestSelection
} from './pullRequestDetail.logic'
import {
  PullRequestActorAvatar,
  PullRequestDiffStat,
  PullRequestLabelChip,
  pullRequestReviewDecisionPresentation,
  resolvePullRequestConflict,
  resolvePullRequestState
} from './pullRequestPresentation'

type PullRequestDetailTab = 'summary' | 'code'

const DETAIL_TABS: ReadonlyArray<{ readonly value: PullRequestDetailTab; readonly label: string }> =
  [
    { value: 'summary', label: 'Summary' },
    { value: 'code', label: 'Code' }
  ]

const PullRequestCodeTab = lazy(() => import('./PullRequestCodeTab'))

const FAILED_TITLE = 'Could not load the pull request'

function HeaderIconButton({
  label,
  onClick,
  disabled,
  children
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            onClick={onClick}
            disabled={disabled}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  )
}

function CloseButton({ onClose }: { onClose: () => void }): React.JSX.Element {
  return (
    <HeaderIconButton label="Close pull request" onClick={onClose}>
      <XIcon aria-hidden className="size-4" />
    </HeaderIconButton>
  )
}

function ReadOnlyIndicator(): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger render={<Badge size="sm" variant="warning" tabIndex={0} />}>
        <LockIcon aria-hidden />
        Read-only
        <span className="sr-only">. {PULL_REQUEST_READ_ONLY_HINT}</span>
      </TooltipTrigger>
      <TooltipPopup className="max-w-64">{PULL_REQUEST_READ_ONLY_HINT}</TooltipPopup>
    </Tooltip>
  )
}

/** Whether an open pull request can merge cleanly; nothing for closed, merged or draft ones. */
function MergeabilityLine({ detail }: { detail: PullRequestDetail }): React.JSX.Element | null {
  if (detail.state !== 'open' || detail.isDraft) return null
  const conflict = resolvePullRequestConflict(detail)
  if (conflict) {
    return (
      <span className={cn('inline-flex items-center gap-1', conflict.toneClassName)}>
        <conflict.Icon aria-hidden className="size-3.5" />
        {conflict.label}
      </span>
    )
  }
  return (
    <span>{detail.mergeability === 'mergeable' ? 'No conflicts' : 'Checking for conflicts'}</span>
  )
}

function DetailHeader({
  detail,
  refreshing,
  onRefresh,
  onClose,
  onOpenGitHub
}: {
  detail: PullRequestDetail
  refreshing: boolean
  onRefresh: () => void
  onClose: () => void
  onOpenGitHub: () => void
}): React.JSX.Element {
  const state = resolvePullRequestState(detail)
  const decision =
    detail.reviewDecision === null
      ? null
      : pullRequestReviewDecisionPresentation(detail.reviewDecision)
  return (
    <header className="space-y-2 px-4 pt-3 pb-3">
      <div className="flex min-w-0 items-center gap-2">
        <Badge size="sm" variant="outline" className={state.toneClassName}>
          <state.Icon aria-hidden />
          {state.label}
        </Badge>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          #{detail.number}
        </span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{detail.repository}</span>
        {isPullRequestReadOnly(detail.viewerPermission) ? <ReadOnlyIndicator /> : null}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <HeaderIconButton label="Refresh pull request" onClick={onRefresh} disabled={refreshing}>
            <RefreshIcon size="md" refreshing={refreshing} />
          </HeaderIconButton>
          <HeaderIconButton label="Open on GitHub" onClick={onOpenGitHub}>
            <ExternalLinkIcon aria-hidden className="size-4" />
          </HeaderIconButton>
          <CloseButton onClose={onClose} />
        </div>
      </div>
      <h2 className="text-base leading-snug font-semibold break-words text-foreground">
        {detail.title}
      </h2>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <PullRequestActorAvatar actor={detail.author} />
          <span className="truncate">{detail.author?.login ?? 'ghost'}</span>
        </span>
        <span className="inline-flex min-w-0 items-center gap-1 font-mono">
          <span className="truncate">{detail.baseBranch}</span>
          <ArrowLeftIcon aria-label="receives changes from" className="size-3.5 shrink-0" />
          <span className="truncate">{detail.headBranch}</span>
        </span>
        {decision ? (
          <span className={cn('inline-flex items-center gap-1', decision.toneClassName)}>
            <decision.Icon aria-hidden className="size-3.5" />
            {decision.label}
          </span>
        ) : null}
        <MergeabilityLine detail={detail} />
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <FileDiffIcon aria-hidden className="size-3.5" />
          {detail.changedFiles} {detail.changedFiles === 1 ? 'file' : 'files'}
          <PullRequestDiffStat
            additions={detail.additions}
            deletions={detail.deletions}
            className="font-mono"
          />
        </span>
      </div>
      {detail.labels.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {detail.labels.map((label) => (
            <PullRequestLabelChip key={label.name} label={label} />
          ))}
        </div>
      ) : null}
    </header>
  )
}

function DetailTabBar({
  value,
  onValueChange
}: {
  value: PullRequestDetailTab
  onValueChange: (tab: PullRequestDetailTab) => void
}): React.JSX.Element {
  return (
    <nav
      aria-label="Pull request tabs"
      className="flex min-w-0 items-center gap-2 border-y border-border/60 px-4 py-2"
    >
      <ToggleGroup
        value={[value]}
        onValueChange={(next) => {
          const tab = DETAIL_TABS.find((item) => item.value === next[0])?.value
          if (tab) onValueChange(tab)
        }}
      >
        {DETAIL_TABS.map((tab) => (
          <Toggle key={tab.value} value={tab.value}>
            {tab.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </nav>
  )
}

function DetailTabContent({
  tab,
  detail,
  refreshToken,
  onOpenGitHub,
  onConnectGitHub
}: {
  tab: PullRequestDetailTab
  detail: PullRequestDetail
  /** Bumped by the header's refresh, for tabs that read more than the detail. */
  refreshToken: number
  onOpenGitHub: (url: string) => Promise<void>
  onConnectGitHub: () => void
}): React.JSX.Element {
  switch (tab) {
    case 'summary':
      return <PullRequestSummaryTab detail={detail} onOpenGitHub={onOpenGitHub} />
    case 'code':
      return (
        <Suspense fallback={<DiffPanelLoadingState label="Loading pull request changes" />}>
          <PullRequestCodeTab
            selection={{
              projectId: detail.projectId,
              repository: detail.repository,
              number: detail.number
            }}
            pullRequestUrl={detail.url}
            refreshToken={refreshToken}
            readOnly={isPullRequestReadOnly(detail.viewerPermission)}
            viewerDidAuthor={detail.viewerDidAuthor}
            onOpenGitHub={onOpenGitHub}
            onConnectGitHub={onConnectGitHub}
          />
        </Suspense>
      )
  }
}

function DetailGhost(): React.JSX.Element {
  return (
    <div role="status" aria-label="Loading pull request" className="space-y-3 px-4 py-3">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-3.5 w-1/2" />
      <div className="space-y-2 pt-4">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-5/6" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    </div>
  )
}

export function PullRequestDetailView({
  detail,
  error,
  loading,
  refreshing,
  onRefresh,
  onClose,
  onOpenGitHub,
  onConnectGitHub
}: {
  detail: PullRequestDetail | null
  error: PullRequestDetailError | null
  loading: boolean
  refreshing: boolean
  onRefresh: () => void
  onClose: () => void
  /** The pull request opener; main allows `https://github.com/` pages only. */
  onOpenGitHub: (url: string) => Promise<void>
  /** Settings → Source control, where a token is added. */
  onConnectGitHub: () => void
}): React.JSX.Element {
  const [tab, setTab] = useState<PullRequestDetailTab>('summary')
  const [refreshToken, setRefreshToken] = useState(0)
  const refresh = (): void => {
    setRefreshToken((token) => token + 1)
    onRefresh()
  }
  const presentation = error ? pullRequestErrorPresentation(error, FAILED_TITLE) : null

  if (detail === null) {
    return (
      <section aria-label="Pull request" className="flex h-full min-h-0 flex-col">
        <div className="flex justify-end px-2 pt-2">
          <CloseButton onClose={onClose} />
        </div>
        {presentation && !loading ? (
          <PullRequestsUnavailableState
            title={presentation.title}
            error={presentation.detail}
            refreshing={refreshing}
            onRetry={onRefresh}
            {...(presentation.connect
              ? {
                  action: (
                    <Button size="sm" onClick={onConnectGitHub}>
                      <KeyRoundIcon aria-hidden className="size-3.5" />
                      Connect GitHub
                    </Button>
                  )
                }
              : {})}
          />
        ) : (
          <DetailGhost />
        )}
      </section>
    )
  }

  const openOnGitHub = (): void => {
    onOpenGitHub(detail.url).catch((cause: unknown) => {
      toastManager.add({
        type: 'error',
        title: 'Could not open the pull request',
        description: ipcErrorMessage(cause)
      })
    })
  }

  return (
    <section aria-label={`Pull request #${detail.number}`} className="flex h-full min-h-0 flex-col">
      <DetailHeader
        detail={detail}
        refreshing={refreshing}
        onRefresh={refresh}
        onClose={onClose}
        onOpenGitHub={openOnGitHub}
      />
      {presentation ? (
        <div className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>{presentation.detail} Showing the last detail loaded.</span>
          {presentation.connect ? (
            <Button size="xs" variant="outline" onClick={onConnectGitHub}>
              Connect GitHub
            </Button>
          ) : null}
        </div>
      ) : null}
      <DetailTabBar value={tab} onValueChange={setTab} />
      {/* The Code tab's viewer owns its scrolling; the other tabs scroll here. */}
      <div
        className={cn(
          'min-h-0 flex-1',
          tab === 'code' ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'
        )}
      >
        <DetailTabContent
          tab={tab}
          detail={detail}
          refreshToken={refreshToken}
          onOpenGitHub={onOpenGitHub}
          onConnectGitHub={onConnectGitHub}
        />
      </div>
    </section>
  )
}

/** The detail panel for the selected pull request, connected to its read and the opener. */
export function PullRequestDetailPanel({
  selection,
  onClose,
  onConnectGitHub
}: {
  selection: PullRequestSelection
  onClose: () => void
  onConnectGitHub: () => void
}): React.JSX.Element {
  const view = usePullRequestDetail(selection)
  const openUrl = usePullRequestsStore((store) => store.openUrl)
  return (
    <PullRequestDetailView
      // A new selection starts on the first tab.
      key={`${selection.projectId}:${selection.repository}#${selection.number}`}
      detail={view.detail}
      error={view.error}
      loading={view.loading}
      refreshing={view.refreshing}
      onRefresh={() => void view.refresh()}
      onClose={onClose}
      onOpenGitHub={openUrl}
      onConnectGitHub={onConnectGitHub}
    />
  )
}
