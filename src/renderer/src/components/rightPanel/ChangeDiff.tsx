/**
 * One changed file opened from the Changes tab, in place of the list: a
 * compact header with a back control, the file's path and its status badge,
 * above the file's diff in the same code view the pull request Code tab
 * uses (unified, for the narrow panel). The patch is read from main when the
 * file opens. A binary file, or one too large to show, gets a notice instead
 * of a diff; a failed read gets an inline error with a retry, and the back
 * control keeps working whatever the read did.
 */
import { ArrowLeftIcon } from 'lucide-react'
import { useMemo } from 'react'
import type { CodeViewDiffItem } from '@pierre/diffs'

import type { LocalChangedFile } from '@shared/contracts/localChanges'
import { DiffPanelLoadingState } from '@renderer/components/diffs/DiffPanelLoadingState'
import { StyledDiffCodeView } from '@renderer/components/diffs/StyledDiffCodeView'
import { Button } from '@renderer/components/ui/button'
import { useTheme } from '@renderer/hooks/useTheme'
import { resolveDiffThemeName } from '@renderer/lib/diffRendering'
import { changeDiffView } from './changeDiff.logic'
import { ChangedFilePath, ChangeStatusBadge } from './ChangedFileParts'
import { useLocalFilePatch } from './useLocalFilePatch'

export function ChangeDiff({
  projectId,
  file,
  onBack
}: {
  projectId: string
  file: LocalChangedFile
  onBack: () => void
}): React.JSX.Element {
  const { resolvedTheme } = useTheme()
  const { response, loadError, retry } = useLocalFilePatch(projectId, file.path)
  const view = useMemo(
    () => changeDiffView({ response, loadError }, `local-changes:${projectId}:${resolvedTheme}`),
    [loadError, projectId, resolvedTheme, response]
  )
  const items = useMemo<CodeViewDiffItem<undefined>[]>(
    () =>
      view.kind === 'diff'
        ? [{ id: file.path, type: 'diff', fileDiff: view.fileDiff, version: view.version }]
        : [],
    [file.path, view]
  )
  const options = useMemo(
    () => ({
      diffStyle: 'unified' as const,
      lineDiffType: 'none' as const,
      overflow: 'scroll' as const,
      theme: resolveDiffThemeName(resolvedTheme),
      themeType: resolvedTheme
    }),
    [resolvedTheme]
  )
  const title = file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-change-diff={file.path}>
      <div
        className="flex h-8 shrink-0 items-center gap-1.5 border-border border-b pr-3 pl-1 text-xs"
        title={title}
        data-change-diff-header=""
      >
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Back to changes"
          title="Back to changes"
          onClick={onBack}
        >
          <ArrowLeftIcon />
        </Button>
        <ChangedFilePath path={file.path} />
        <ChangeStatusBadge status={file.status} />
      </div>
      {view.kind === 'loading' ? <DiffPanelLoadingState label="Loading file changes" /> : null}
      {view.kind === 'error' ? (
        <div
          role="alert"
          className="m-3 flex items-start justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs"
        >
          <span className="min-w-0 break-words">{view.message}</span>
          <Button variant="outline" size="xs" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : null}
      {view.kind === 'notice' ? (
        <p className="px-3 py-4 text-muted-foreground text-xs" data-change-diff-notice="">
          {view.text}
        </p>
      ) : null}
      {view.kind === 'diff' ? (
        <div className="relative min-h-0 flex-1">
          {/* The viewer virtualizes against its own scroll container, so it owns the scrolling. */}
          <StyledDiffCodeView
            className="h-full overflow-auto [scrollbar-gutter:stable]"
            items={items}
            options={options}
          />
        </div>
      ) : null}
    </div>
  )
}

export default ChangeDiff
