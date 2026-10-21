// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The detail panel's Code tab: the pull request's changes rendered by
 * `@pierre/diffs` (virtualized, highlighted in the worker pool), files in
 * reading order, a header per file with GitHub's counts, and a file tree
 * beside it. A file with no lines to show says why in its header; a list
 * GitHub cut short, or a diff too large to read, points to GitHub.
 *
 * Upstream's tab also pages slices, scopes by commit and carries review
 * threads, viewed ticks and pending comments. Those land with T5–T7: they
 * attach to `items` (annotations) and to `renderHeaderMetadata` (the viewed
 * tick), which are kept in one place each for that.
 *
 * `PullRequestCodeTabView` draws a state it is handed; `PullRequestCodeTab`
 * connects it to the diff read.
 */
import type { CodeViewItem } from '@pierre/diffs'
import type { CodeViewDiffItem, CodeViewHandle } from '@pierre/diffs/react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Columns2Icon,
  ExternalLinkIcon,
  FolderTreeIcon,
  KeyRoundIcon,
  Rows3Icon,
  TriangleAlertIcon
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { PullRequestDiff, PullRequestDiffError } from '@shared/contracts'
import { useLocalStorage } from '../../hooks/useLocalStorage'
import { usePullRequestDiff } from '../../hooks/usePullRequestDiff'
import { useTheme } from '../../hooks/useTheme'
import { resolveDiffThemeName } from '../../lib/diffRendering'
import { ipcErrorMessage } from '../../projectsStore'
import { DiffFileTree } from '../diffs/DiffFileTree'
import { DiffPanelLoadingState } from '../diffs/DiffPanelLoadingState'
import { StyledDiffCodeView } from '../diffs/StyledDiffCodeView'
import { Button } from '../ui/button'
import { toastManager } from '../ui/toast'
import { Toggle, ToggleGroup } from '../ui/toggle-group'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import { PullRequestsUnavailableState } from './PullRequestsUnavailableState'
import {
  buildCodeTabFiles,
  codeTabFileNoticeText,
  codeTabStatusLabel,
  codeTabTreeEntries,
  codeTabTruncatedNotice,
  type CodeTabFile
} from './pullRequestCodeTab.logic'
import { pullRequestErrorPresentation, type PullRequestSelection } from './pullRequestDetail.logic'
import { PullRequestDiffStat } from './pullRequestPresentation'

type DiffLayout = 'unified' | 'split'

const FILE_TREE_STORAGE_KEY = 'dbrowser:pull-request-code.file-tree-open'
const LAYOUT_STORAGE_KEY = 'dbrowser:pull-request-code.layout'
const FAILED_TITLE = 'Could not load the changes'
const TOO_LARGE_TITLE = 'Too large to show here'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isDiffLayout = (value: unknown): value is DiffLayout =>
  value === 'unified' || value === 'split'

/**
 * The viewer's own per-file counts are hunk sums, so a file whose hunks GitHub
 * withheld would read as no change; they are hidden and GitHub's drawn instead.
 */
const REPLACE_FILE_COUNTS_CSS = `
[data-diffs-header] [data-additions-count],
[data-diffs-header] [data-deletions-count] {
  display: none !important;
}`

function OpenOnGitHubButton({
  onOpen,
  size = 'sm'
}: {
  onOpen: () => void
  size?: 'sm' | 'xs'
}): React.JSX.Element {
  return (
    <Button size={size} variant="outline" onClick={onOpen}>
      <ExternalLinkIcon aria-hidden className="size-3.5" />
      Open on GitHub
    </Button>
  )
}

function FileHeaderMetadata({ file }: { file: CodeTabFile }): React.JSX.Element {
  const status = codeTabStatusLabel(file.status)
  return (
    <span className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
      {file.notice ? (
        <span data-file-notice={file.notice} className="min-w-0 truncate">
          {codeTabFileNoticeText(file.notice)}
        </span>
      ) : null}
      {status ? <span className="shrink-0">{status}</span> : null}
      <PullRequestDiffStat
        additions={file.additions}
        deletions={file.deletions}
        className="shrink-0 font-mono"
      />
    </span>
  )
}

function CodeTabToolbar({
  diff,
  layout,
  onLayoutChange,
  treeOpen,
  onTreeOpenChange
}: {
  diff: PullRequestDiff
  layout: DiffLayout
  onLayoutChange: (layout: DiffLayout) => void
  treeOpen: boolean
  onTreeOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-border/60 px-4 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {diff.changedFiles} {diff.changedFiles === 1 ? 'file' : 'files'}
      </span>
      <PullRequestDiffStat
        additions={diff.additions}
        deletions={diff.deletions}
        className="font-mono"
      />
      <div className="ml-auto flex items-center gap-1">
        <ToggleGroup
          size="sm"
          aria-label="Diff layout"
          value={[layout]}
          onValueChange={(next) => {
            if (isDiffLayout(next[0])) onLayoutChange(next[0])
          }}
        >
          <Toggle value="unified" aria-label="Unified diff">
            <Rows3Icon aria-hidden />
          </Toggle>
          <Toggle value="split" aria-label="Split diff">
            <Columns2Icon aria-hidden />
          </Toggle>
        </ToggleGroup>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={treeOpen ? 'Hide file tree' : 'Show file tree'}
                aria-pressed={treeOpen}
                onClick={() => onTreeOpenChange(!treeOpen)}
              />
            }
          >
            <FolderTreeIcon aria-hidden className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup>{treeOpen ? 'Hide file tree' : 'Show file tree'}</TooltipPopup>
        </Tooltip>
      </div>
    </div>
  )
}

function Notice({
  children,
  action
}: {
  children: React.ReactNode
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role="note"
      className="mx-4 my-2 flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs"
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0 text-warning-foreground" />
        <span>{children}</span>
      </span>
      {action}
    </div>
  )
}

function DiffBody({
  diff,
  layout,
  treeOpen,
  number
}: {
  diff: PullRequestDiff
  layout: DiffLayout
  treeOpen: boolean
  number: number
}): React.JSX.Element {
  const { resolvedTheme } = useTheme()
  // The viewer caches parses and highlighting by key: the head and the theme are part of it.
  const scope = `pull-request:${diff.repository}#${diff.number}:${diff.headSha ?? 'head'}:${resolvedTheme}`
  const files = useMemo(() => buildCodeTabFiles(diff, scope), [diff, scope])
  const filesById = useMemo(() => new Map(files.map((file) => [file.id, file])), [files])
  const treeEntries = useMemo(() => codeTabTreeEntries(files), [files])
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [viewer, setViewer] = useState<CodeViewHandle<undefined, undefined> | null>(null)
  /** A file picked before the viewer could scroll; it is scrolled to once the viewer is there. */
  const pendingReveal = useRef<string | null>(null)
  const attachViewer = useCallback((handle: CodeViewHandle<undefined, undefined> | null) => {
    setViewer(handle)
    if (handle === null || pendingReveal.current === null) return
    handle.scrollTo({ type: 'item', id: pendingReveal.current, align: 'start' })
    pendingReveal.current = null
  }, [])

  // One item per file; review threads and pending comments attach here as annotations.
  const items = useMemo<CodeViewDiffItem<undefined>[]>(
    () =>
      files.map((file) => ({
        id: file.id,
        type: 'diff' as const,
        fileDiff: file.fileDiff,
        collapsed: collapsedIds.has(file.id)
      })),
    [collapsedIds, files]
  )

  // Stable: the viewer memoizes each header's portal on these callbacks.
  const toggleFile = useCallback(
    (id: string) =>
      setCollapsedIds((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    []
  )

  const renderHeaderPrefix = useCallback(
    (item: CodeViewItem<undefined>) => {
      const collapsed = item.collapsed === true
      const Chevron = collapsed ? ChevronRightIcon : ChevronDownIcon
      return (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand diff' : 'Collapse diff'}
          className="mr-1"
          onClick={(event) => {
            event.stopPropagation()
            toggleFile(item.id)
          }}
        >
          <Chevron aria-hidden className="size-4" />
        </Button>
      )
    },
    [toggleFile]
  )

  // The viewed tick joins GitHub's counts here.
  const renderHeaderMetadata = useCallback(
    (item: CodeViewItem<undefined>) => {
      const file = filesById.get(item.id)
      return file ? <FileHeaderMetadata file={file} /> : null
    },
    [filesById]
  )

  const revealFile = (path: string): void => {
    const file = files.find((candidate) => candidate.path === path)
    if (file === undefined) return
    setSelectedPath(path)
    if (collapsedIds.has(file.id)) toggleFile(file.id)
    if (viewer === null) pendingReveal.current = file.id
    else viewer.scrollTo({ type: 'item', id: file.id, align: 'start' })
  }

  const options = useMemo(
    () => ({
      diffStyle: layout,
      lineDiffType: 'none' as const,
      overflow: 'scroll' as const,
      theme: resolveDiffThemeName(resolvedTheme),
      themeType: resolvedTheme,
      stickyHeaders: true
    }),
    [layout, resolvedTheme]
  )

  if (files.length === 0) {
    return (
      <p className="px-4 py-5 text-sm text-muted-foreground">
        This pull request has no file changes.
      </p>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="relative min-h-0 min-w-0 flex-1">
        {/* The viewer virtualizes against its own scroll container, so it owns the scrolling. */}
        <StyledDiffCodeView<undefined>
          className="h-full overflow-auto [scrollbar-gutter:stable]"
          viewerRef={attachViewer}
          items={items}
          options={options}
          renderHeaderPrefix={renderHeaderPrefix}
          renderHeaderMetadata={renderHeaderMetadata}
          unsafeCSSExtra={REPLACE_FILE_COUNTS_CSS}
        />
      </div>
      {treeOpen ? (
        <aside className="flex w-[min(16rem,40%)] min-w-40 shrink-0 border-l border-border/60">
          <DiffFileTree
            ariaLabel={`Pull request #${number} files`}
            entries={treeEntries}
            selectedPath={selectedPath}
            onSelectFile={revealFile}
          />
        </aside>
      ) : null}
    </div>
  )
}

export function PullRequestCodeTabView({
  diff,
  error,
  loading,
  refreshing,
  number,
  pullRequestUrl,
  onRetry,
  onOpenGitHub,
  onConnectGitHub
}: {
  diff: PullRequestDiff | null
  error: PullRequestDiffError | null
  loading: boolean
  refreshing: boolean
  number: number
  /** The pull request's page; its files page is where a diff too large for here can be read. */
  pullRequestUrl: string
  onRetry: () => void
  onOpenGitHub: (url: string) => Promise<void>
  onConnectGitHub: () => void
}): React.JSX.Element {
  const [treeOpen, setTreeOpen] = useLocalStorage(FILE_TREE_STORAGE_KEY, false, isBoolean)
  const [layout, setLayout] = useLocalStorage<DiffLayout>(
    LAYOUT_STORAGE_KEY,
    'unified',
    isDiffLayout
  )

  const openFilesOnGitHub = (): void => {
    onOpenGitHub(`${pullRequestUrl}/files`).catch((cause: unknown) => {
      toastManager.add({
        type: 'error',
        title: 'Could not open the pull request',
        description: ipcErrorMessage(cause)
      })
    })
  }

  if (diff === null) {
    if (loading || error === null) {
      return <DiffPanelLoadingState label="Loading pull request changes" />
    }
    if (error.kind === 'too_large') {
      return (
        <PullRequestsUnavailableState
          title={TOO_LARGE_TITLE}
          error={`${error.message} Read them on GitHub instead.`}
          action={<OpenOnGitHubButton onOpen={openFilesOnGitHub} />}
        />
      )
    }
    const presentation = pullRequestErrorPresentation(error, FAILED_TITLE)
    return (
      <PullRequestsUnavailableState
        title={presentation.title}
        error={presentation.detail}
        refreshing={refreshing}
        onRetry={onRetry}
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
    )
  }

  const truncated = codeTabTruncatedNotice(diff)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <CodeTabToolbar
        diff={diff}
        layout={layout}
        onLayoutChange={setLayout}
        treeOpen={treeOpen}
        onTreeOpenChange={setTreeOpen}
      />
      {truncated ? (
        <Notice action={<OpenOnGitHubButton size="xs" onOpen={openFilesOnGitHub} />}>
          {truncated}
        </Notice>
      ) : null}
      {error ? <Notice>{error.message} Showing the last changes loaded.</Notice> : null}
      {/* Folds, the selected file and the tree's folders belong to one pull request. */}
      <DiffBody
        key={JSON.stringify([diff.projectId, diff.repository, diff.number])}
        diff={diff}
        layout={layout}
        treeOpen={treeOpen}
        number={number}
      />
    </div>
  )
}

/** The Code tab for the selected pull request, connected to its diff read. */
export function PullRequestCodeTab({
  selection,
  pullRequestUrl,
  refreshToken,
  onOpenGitHub,
  onConnectGitHub
}: {
  selection: PullRequestSelection
  pullRequestUrl: string
  /** Bumped by the panel's refresh: the diff is read again too. */
  refreshToken: number
  onOpenGitHub: (url: string) => Promise<void>
  onConnectGitHub: () => void
}): React.JSX.Element {
  const view = usePullRequestDiff(selection)
  const { refresh } = view
  const answeredToken = useRef(refreshToken)
  useEffect(() => {
    if (answeredToken.current === refreshToken) return
    answeredToken.current = refreshToken
    void refresh()
  }, [refresh, refreshToken])

  return (
    <PullRequestCodeTabView
      diff={view.diff}
      error={view.error}
      loading={view.loading}
      refreshing={view.refreshing}
      number={selection.number}
      pullRequestUrl={pullRequestUrl}
      onRetry={() => void view.refresh()}
      onOpenGitHub={onOpenGitHub}
      onConnectGitHub={onConnectGitHub}
    />
  )
}

export default PullRequestCodeTab
