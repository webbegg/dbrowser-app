// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The detail panel's Code tab: the pull request's changes rendered by
 * `@pierre/diffs` (virtualized, highlighted in the worker pool), files in
 * reading order, a header per file with GitHub's counts, and a file tree
 * beside it. A file with no lines to show says why in its header; a list
 * GitHub cut short, or a diff too large to read, points to GitHub.
 *
 * Each file header carries a "Viewed" tick kept on GitHub
 * (`usePullRequestFilesViewed`); a viewed file starts folded, as on GitHub,
 * until the reader opens it, and one changed since it was viewed says so.
 * Review conversations (`usePullRequestReviewThreads`) sit under their line
 * as annotations; those the diff has no line for (outdated, outside the
 * hunks) are listed above it, and each file header counts its own.
 * Selecting lines (or the gutter's button) opens a comment there; it becomes
 * pending beside the threads (`usePullRequestReview`), and the submit bar at
 * the foot sends every pending comment with a verdict as one review.
 * Upstream's tab also pages slices and scopes by commit.
 *
 * `PullRequestCodeTabView` draws a state it is handed; `PullRequestCodeTab`
 * connects it to the diff read.
 */
import type { CodeViewItem, SelectedLineRange } from '@pierre/diffs'
import type { CodeViewDiffItem, CodeViewHandle } from '@pierre/diffs/react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Columns2Icon,
  ExternalLinkIcon,
  FolderTreeIcon,
  KeyRoundIcon,
  MessageSquareIcon,
  Rows3Icon,
  TriangleAlertIcon
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { PullRequestDiff, PullRequestDiffError } from '@shared/contracts'
import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import { useLocalStorage } from '../../hooks/useLocalStorage'
import { usePullRequestDiff } from '../../hooks/usePullRequestDiff'
import {
  usePullRequestReview,
  type PendingReviewComment,
  type PullRequestReviewView
} from '../../hooks/usePullRequestReview'
import {
  usePullRequestReviewThreads,
  type PullRequestReviewThreadsView
} from '../../hooks/usePullRequestReviewThreads'
import { useTheme } from '../../hooks/useTheme'
import { resolveDiffThemeName } from '../../lib/diffRendering'
import { ipcErrorMessage } from '../../projectsStore'
import { DiffFileTree } from '../diffs/DiffFileTree'
import { DiffPanelLoadingState } from '../diffs/DiffPanelLoadingState'
import { StyledDiffCodeView } from '../diffs/StyledDiffCodeView'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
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
import {
  PullRequestPendingCommentCard,
  PullRequestReviewComposer,
  type ReviewCommentActions
} from './PullRequestReviewComments'
import { PullRequestReviewSubmitBar } from './PullRequestReviewSubmitBar'
import { PullRequestReviewThreadCard } from './PullRequestReviewThreadCard'
import { placePendingReview, reviewCommentAnchor } from './pullRequestReview.logic'
import {
  placeReviewThreads,
  reviewItemVersion,
  type ReviewThreadAnnotation,
  type ReviewThreadGroup
} from './pullRequestReviewThreads.logic'
import {
  usePullRequestFilesViewed,
  type PullRequestFilesViewedView
} from './usePullRequestFilesViewed'

type DiffLayout = 'unified' | 'split'

const FILE_TREE_STORAGE_KEY = 'dbrowser:pull-request-code.file-tree-open'
const LAYOUT_STORAGE_KEY = 'dbrowser:pull-request-code.layout'
const FAILED_TITLE = 'Could not load the changes'
const TOO_LARGE_TITLE = 'Too large to show here'

const NO_THREADS: ReadonlyArray<PullRequestReviewThread> = []
const NO_ANNOTATIONS: ReviewThreadAnnotation[] = []
const NO_PENDING: ReadonlyArray<PendingReviewComment> = []
const noop = (): void => undefined
/** Stand-ins while no review is shown, so the callbacks below keep one identity. */
const NO_REVIEW_ACTIONS: ReviewCommentActions & Pick<PullRequestReviewView, 'startComment'> = {
  addComment: noop,
  cancelComment: noop,
  updateComment: noop,
  removeComment: noop,
  text: () => '',
  setText: noop,
  startComment: noop
}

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

/** One file's "Viewed" tick; when it cannot be pressed, the reason shows on hover and focus. */
function ViewedToggle({
  path,
  checked,
  disabledReason,
  onChange
}: {
  path: string
  checked: boolean
  disabledReason: string | null
  onChange: (viewed: boolean) => void
}): React.JSX.Element {
  const toggle = (
    <label
      className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground"
      // The header around it reacts to clicks of its own.
      onClick={(event) => event.stopPropagation()}
    >
      <Checkbox
        checked={checked}
        disabled={disabledReason !== null}
        aria-label={`Viewed ${path}`}
        onCheckedChange={(next) => onChange(next === true)}
      />
      Viewed
    </label>
  )
  if (disabledReason === null) return toggle
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            data-viewed-disabled
            tabIndex={0}
            aria-label={disabledReason}
            className="inline-flex"
          />
        }
      >
        {toggle}
      </TooltipTrigger>
      <TooltipPopup className="max-w-64">{disabledReason}</TooltipPopup>
    </Tooltip>
  )
}

function FileHeaderMetadata({
  file,
  viewed,
  conversations,
  onViewedChange
}: {
  file: CodeTabFile
  viewed: PullRequestFilesViewedView | null
  /** The file's review conversations, when it has any. */
  conversations: { readonly total: number; readonly unresolved: number } | undefined
  onViewedChange: (file: CodeTabFile, viewed: boolean) => void
}): React.JSX.Element {
  const status = codeTabStatusLabel(file.status)
  return (
    <span className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
      {conversations ? (
        <span
          data-thread-count
          className="inline-flex shrink-0 items-center gap-1 tabular-nums"
          aria-label={`${conversations.total} ${conversations.total === 1 ? 'conversation' : 'conversations'}, ${conversations.unresolved} open`}
        >
          <MessageSquareIcon aria-hidden className="size-3" />
          {conversations.unresolved > 0 ? conversations.unresolved : conversations.total}
        </span>
      ) : null}
      {viewed?.isStale(file.path) ? (
        <span data-viewed-stale className="shrink-0 text-warning-foreground">
          Changed since viewed
        </span>
      ) : null}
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
      {viewed ? (
        <ViewedToggle
          path={file.path}
          checked={viewed.isViewed(file.path)}
          disabledReason={viewed.disabledReason}
          onChange={(next) => onViewedChange(file, next)}
        />
      ) : null}
    </span>
  )
}

function CodeTabToolbar({
  diff,
  viewedCount,
  layout,
  onLayoutChange,
  treeOpen,
  onTreeOpenChange
}: {
  diff: PullRequestDiff
  /** Files marked viewed among those listed; absent when viewed marks are not shown. */
  viewedCount: number | null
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
      {viewedCount === null ? null : (
        <span data-viewed-count className="tabular-nums">
          {viewedCount} of {diff.files.length} viewed
        </span>
      )}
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

/** Conversations the diff on screen has no line for, folded behind their count. */
function OffDiffThreads({
  threads,
  actions,
  onOpenGitHub,
  onOpenSettings
}: {
  threads: ReadonlyArray<PullRequestReviewThread>
  actions: PullRequestReviewThreadsView
  onOpenGitHub: (url: string) => Promise<void>
  onOpenSettings: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const unresolved = threads.filter((thread) => !thread.isResolved).length
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon
  return (
    <section data-off-diff-threads className="shrink-0 border-b border-border/60">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(!open)}
      >
        <Chevron aria-hidden className="size-3.5" />
        <MessageSquareIcon aria-hidden className="size-3.5" />
        {threads.length === 1
          ? '1 conversation not on a line of this diff'
          : `${threads.length} conversations not on a line of this diff`}
        {unresolved > 0 ? ` (${unresolved} open)` : ''}
      </button>
      {open ? (
        <div className="max-h-80 overflow-auto pb-2">
          {threads.map((thread) => (
            <PullRequestReviewThreadCard
              key={thread.id}
              thread={thread}
              actions={actions}
              showLocation
              onOpenGitHub={onOpenGitHub}
              onOpenSettings={onOpenSettings}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}

function DiffBody({
  diff,
  layout,
  treeOpen,
  number,
  viewed,
  threads,
  review,
  onOpenGitHub,
  onOpenSettings
}: {
  diff: PullRequestDiff
  layout: DiffLayout
  treeOpen: boolean
  number: number
  viewed: PullRequestFilesViewedView | null
  threads: PullRequestReviewThreadsView | null
  review: PullRequestReviewView | null
  onOpenGitHub: (url: string) => Promise<void>
  onOpenSettings: () => void
}): React.JSX.Element {
  const { resolvedTheme } = useTheme()
  // The viewer caches parses and highlighting by key: the head and the theme are part of it.
  const scope = `pull-request:${diff.repository}#${diff.number}:${diff.headSha ?? 'head'}:${resolvedTheme}`
  const files = useMemo(() => buildCodeTabFiles(diff, scope), [diff, scope])
  const filesById = useMemo(() => new Map(files.map((file) => [file.id, file])), [files])
  const treeEntries = useMemo(() => codeTabTreeEntries(files), [files])
  const threadList = threads?.threads ?? NO_THREADS
  const placed = useMemo(() => placeReviewThreads(files, threadList), [files, threadList])
  const pendingComments = review?.comments ?? NO_PENDING
  const composer = review?.composer ?? null
  const pending = useMemo(
    () => placePendingReview(files, placed.annotations, pendingComments, composer),
    [composer, files, pendingComments, placed]
  )
  const { addComment, cancelComment, updateComment, removeComment, text, setText, startComment } =
    review ?? NO_REVIEW_ACTIONS
  const commentActions = useMemo<ReviewCommentActions>(
    () => ({ addComment, cancelComment, updateComment, removeComment, text, setText }),
    [addComment, cancelComment, removeComment, setText, text, updateComment]
  )
  const canSelectLines =
    review !== null && review.commentDisabledReason === null && composer === null
  /** Folds the reader chose; any other file is folded exactly when it is marked viewed. */
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const isFolded = useCallback(
    (file: CodeTabFile) => folds.get(file.id) ?? viewed?.isViewed(file.path) ?? false,
    [folds, viewed]
  )
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [viewer, setViewer] = useState<CodeViewHandle<ReviewThreadGroup, undefined> | null>(null)
  /** A file picked before the viewer could scroll; it is scrolled to once the viewer is there. */
  const pendingReveal = useRef<string | null>(null)
  const attachViewer = useCallback(
    (handle: CodeViewHandle<ReviewThreadGroup, undefined> | null) => {
      setViewer(handle)
      if (handle === null || pendingReveal.current === null) return
      handle.scrollTo({ type: 'item', id: pendingReveal.current, align: 'start' })
      pendingReveal.current = null
    },
    []
  )

  // One item per file, its review threads and pending comments as annotations. The viewer redraws
  // a reused item only when its version changes (ids are paths, the same across heads), so the
  // diff's scope, the fold and what sits at each line are all part of it.
  const items = useMemo<CodeViewDiffItem<ReviewThreadGroup>[]>(
    () =>
      files.map((file) => {
        const collapsed = isFolded(file)
        const annotations = pending.annotations.get(file.id) ?? NO_ANNOTATIONS
        return {
          id: file.id,
          type: 'diff' as const,
          fileDiff: file.fileDiff,
          annotations,
          collapsed,
          version: reviewItemVersion(scope, collapsed, annotations)
        }
      }),
    [files, isFolded, pending, scope]
  )

  // Stable: the viewer memoizes each header's portal on these callbacks.
  const setFold = useCallback(
    (id: string, folded: boolean) => setFolds((current) => new Map(current).set(id, folded)),
    []
  )

  // A tick folds the file, an untick opens it, as on GitHub: the reader's own fold gives way.
  const changeViewed = useCallback(
    (file: CodeTabFile, next: boolean) => {
      setFolds((current) => {
        if (!current.has(file.id)) return current
        const rest = new Map(current)
        rest.delete(file.id)
        return rest
      })
      viewed?.setViewed(file.path, next)
    },
    [viewed]
  )

  const renderHeaderPrefix = useCallback(
    (item: CodeViewItem<ReviewThreadGroup>) => {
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
            setFold(item.id, !collapsed)
          }}
        >
          <Chevron aria-hidden className="size-4" />
        </Button>
      )
    },
    [setFold]
  )

  // The viewed tick sits beside GitHub's counts.
  const renderHeaderMetadata = useCallback(
    (item: CodeViewItem<ReviewThreadGroup>) => {
      const file = filesById.get(item.id)
      return file ? (
        <FileHeaderMetadata
          file={file}
          viewed={viewed}
          conversations={placed.counts.get(file.path)}
          onViewedChange={changeViewed}
        />
      ) : null
    },
    [changeViewed, filesById, placed, viewed]
  )

  /** A comment opened, added or cancelled: the viewer's line selection goes. */
  const clearSelection = useCallback(() => viewer?.setSelectedLines(null), [viewer])

  // A new identity redraws the cards on screen, which is how a read-only token reaches them.
  const renderAnnotation = useCallback(
    (annotation: { readonly metadata?: ReviewThreadGroup }) => (
      <>
        {threads === null
          ? null
          : (annotation.metadata?.threads ?? NO_THREADS).map((thread) => (
              <PullRequestReviewThreadCard
                key={thread.id}
                thread={thread}
                actions={threads}
                onOpenGitHub={onOpenGitHub}
                onOpenSettings={onOpenSettings}
              />
            ))}
        {(annotation.metadata?.pending ?? NO_PENDING).map((comment) => (
          <PullRequestPendingCommentCard
            key={comment.id}
            comment={comment}
            actions={commentActions}
            onOpenGitHub={onOpenGitHub}
          />
        ))}
        {annotation.metadata?.composer === true && composer !== null ? (
          <PullRequestReviewComposer
            anchor={composer}
            actions={commentActions}
            onClose={clearSelection}
          />
        ) : null}
      </>
    ),
    [clearSelection, commentActions, composer, onOpenGitHub, onOpenSettings, threads]
  )

  // Dragging over line numbers selects a range and the gutter's button one line; both open a
  // comment there, on a line of the diff.
  const beginComment = useCallback(
    (range: SelectedLineRange | null, context: { item: CodeViewItem<ReviewThreadGroup> }) => {
      if (range === null) return
      const file = filesById.get(context.item.id)
      const anchor = file === undefined ? null : reviewCommentAnchor(file, range)
      if (anchor !== null) startComment(anchor)
    },
    [filesById, startComment]
  )

  const revealFile = (path: string): void => {
    const file = files.find((candidate) => candidate.path === path)
    if (file === undefined) return
    setSelectedPath(path)
    if (isFolded(file)) setFold(file.id, false)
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
      stickyHeaders: true,
      enableLineSelection: canSelectLines,
      enableGutterUtility: canSelectLines,
      onLineSelectionEnd: beginComment,
      onGutterUtilityClick: beginComment
    }),
    [beginComment, canSelectLines, layout, resolvedTheme]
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
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {threads !== null && placed.unplaced.length > 0 ? (
          <OffDiffThreads
            threads={placed.unplaced}
            actions={threads}
            onOpenGitHub={onOpenGitHub}
            onOpenSettings={onOpenSettings}
          />
        ) : null}
        {pending.unplaced.length > 0 ? (
          <section
            data-off-diff-pending
            className="max-h-60 shrink-0 overflow-auto border-b border-border/60 py-1"
          >
            <p className="px-4 py-1 text-xs text-muted-foreground">
              {pending.unplaced.length === 1
                ? '1 pending comment not on a line of this diff'
                : `${pending.unplaced.length} pending comments not on a line of this diff`}
            </p>
            {pending.unplaced.map((comment) => (
              <PullRequestPendingCommentCard
                key={comment.id}
                comment={comment}
                actions={commentActions}
                onOpenGitHub={onOpenGitHub}
              />
            ))}
          </section>
        ) : null}
        <div className="relative min-h-0 min-w-0 flex-1">
          {/* The viewer virtualizes against its own scroll container, so it owns the scrolling. */}
          <StyledDiffCodeView<ReviewThreadGroup>
            className="h-full overflow-auto [scrollbar-gutter:stable]"
            viewerRef={attachViewer}
            items={items}
            options={options}
            renderHeaderPrefix={renderHeaderPrefix}
            renderHeaderMetadata={renderHeaderMetadata}
            renderAnnotation={renderAnnotation}
            unsafeCSSExtra={REPLACE_FILE_COUNTS_CSS}
          />
        </div>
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
  onConnectGitHub,
  viewed = null,
  threads = null,
  review = null,
  viewerDidAuthor = false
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
  /** The viewed ticks; without them the headers show none. */
  viewed?: PullRequestFilesViewedView | null
  /** The review conversations; without them the diff shows none. */
  threads?: PullRequestReviewThreadsView | null
  /** The review being written; without it lines cannot be commented on. */
  review?: PullRequestReviewView | null
  /** The reader opened this pull request, so GitHub refuses their approval. */
  viewerDidAuthor?: boolean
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
        viewedCount={viewed?.viewedCount ?? null}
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
      {viewed?.error ? <Notice>{viewed.error} Viewed marks may be out of date.</Notice> : null}
      {threads?.error ? (
        <Notice>{threads.error} Review conversations may be missing.</Notice>
      ) : null}
      {review !== null && review.discarded > 0 ? (
        <Notice
          action={
            <Button size="xs" variant="outline" onClick={review.dismissDiscarded}>
              Dismiss
            </Button>
          }
        >
          {review.discarded === 1
            ? 'The pull request changed, so 1 pending comment was discarded.'
            : `The pull request changed, so ${review.discarded} pending comments were discarded.`}
        </Notice>
      ) : null}
      {threads?.truncated ? (
        <Notice action={<OpenOnGitHubButton size="xs" onOpen={openFilesOnGitHub} />}>
          Only the first 500 review conversations are shown.
        </Notice>
      ) : null}
      {/* Folds, the selected file and the tree's folders belong to one pull request. */}
      <DiffBody
        key={JSON.stringify([diff.projectId, diff.repository, diff.number])}
        diff={diff}
        layout={layout}
        treeOpen={treeOpen}
        number={number}
        viewed={viewed}
        threads={threads}
        review={review}
        onOpenGitHub={onOpenGitHub}
        onOpenSettings={onConnectGitHub}
      />
      {review !== null ? (
        <PullRequestReviewSubmitBar
          review={review}
          readOnlyReason={threads?.readOnlyReason ?? null}
          viewerDidAuthor={viewerDidAuthor}
          onOpenSettings={onConnectGitHub}
        />
      ) : null}
    </div>
  )
}

/** The Code tab for the selected pull request, connected to its diff read. */
export function PullRequestCodeTab({
  selection,
  pullRequestUrl,
  refreshToken,
  readOnly = false,
  viewerDidAuthor = false,
  onOpenGitHub,
  onConnectGitHub
}: {
  selection: PullRequestSelection
  pullRequestUrl: string
  /** Bumped by the panel’s refresh: the diff, the viewed marks and the conversations are read again too. */
  refreshToken: number
  /** The viewer's access to the repository is read-only, so files cannot be marked viewed. */
  readOnly?: boolean
  /** The reader opened this pull request, so GitHub refuses their approval. */
  viewerDidAuthor?: boolean
  onOpenGitHub: (url: string) => Promise<void>
  onConnectGitHub: () => void
}): React.JSX.Element {
  const view = usePullRequestDiff(selection)
  const paths = useMemo(() => view.diff?.files.map((file) => file.path) ?? [], [view.diff])
  const viewed = usePullRequestFilesViewed({
    ref: selection,
    headSha: view.diff?.headSha ?? null,
    paths,
    readOnly
  })
  const threads = usePullRequestReviewThreads(selection)
  const review = usePullRequestReview(selection, {
    headSha: view.diff?.headSha ?? null,
    threads
  })
  const { refresh } = view
  const refreshViewed = viewed.refresh
  const refreshThreads = threads.refresh
  const answeredToken = useRef(refreshToken)
  useEffect(() => {
    if (answeredToken.current === refreshToken) return
    answeredToken.current = refreshToken
    void refresh()
    refreshViewed()
    refreshThreads()
  }, [refresh, refreshThreads, refreshToken, refreshViewed])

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
      viewed={viewed}
      threads={threads}
      review={review}
      viewerDidAuthor={viewerDidAuthor}
    />
  )
}

export default PullRequestCodeTab
