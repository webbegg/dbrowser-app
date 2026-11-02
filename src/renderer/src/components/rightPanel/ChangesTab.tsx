/**
 * The Changes tab: the files the project changed against the merge-base of
 * its default branch, like a pull request, one compact row each: the
 * directory dimmed and truncated in the middle, the file name emphasized,
 * the added and removed lines in green and red, and a small square status
 * badge. Binary files show their status but no counts. The list/tree
 * toggle lays the same rows out as a folder tree whose folders start open.
 *
 * The tab is mounted only while it is shown, and reads again when it is
 * shown, when the window regains focus, and every few seconds while the
 * window is visible, so changes an agent makes appear without a reload.
 */
import { FileDiffIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { LocalChangedFile } from '@shared/contracts/localChanges'
import { PullRequestDiffStat } from '@renderer/components/pullRequest/pullRequestPresentation'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { MiddleTruncate } from '@renderer/components/ui/middle-truncate'
import { cn } from '@renderer/lib/utils'
import { selectProjectLocalChanges, useLocalChangesStore } from '@renderer/localChangesStore'
import type { RightPanelChangesView } from '@renderer/rightPanelStore'
import {
  CHANGE_STATUS_BADGE,
  CHANGES_REFRESH_INTERVAL_MS,
  changesView,
  splitChangedPath
} from './changesTab.logic'
import { FileTree } from './FileTree'

/** Reads now, on window focus, and on an interval while the window is visible. */
function useLiveLocalChanges(projectId: string): void {
  const refresh = useLocalChangesStore((state) => state.refresh)
  useEffect(() => {
    const read = (): void => {
      void refresh(projectId)
    }
    const onInterval = (): void => {
      if (document.visibilityState === 'visible') read()
    }
    read()
    const timer = setInterval(onInterval, CHANGES_REFRESH_INTERVAL_MS)
    window.addEventListener('focus', read)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', read)
    }
  }, [projectId, refresh])
}

function changeTitle(file: LocalChangedFile): string {
  return file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`
}

/** A row's trailing line counts (none for a binary file) and square status badge. */
function ChangeStatAndBadge({ file }: { file: LocalChangedFile }): React.JSX.Element {
  const badge = CHANGE_STATUS_BADGE[file.status]
  return (
    <>
      <span className="shrink-0 text-[11px]" data-change-stat="">
        {file.binary ? null : (
          <PullRequestDiffStat additions={file.additions} deletions={file.deletions} />
        )}
      </span>
      <span
        role="img"
        aria-label={badge.label}
        className={cn(
          'inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] font-mono font-semibold text-[10px] leading-none',
          badge.className
        )}
        data-change-badge=""
      >
        {badge.letter}
      </span>
    </>
  )
}

function ChangeRow({ file }: { file: LocalChangedFile }): React.JSX.Element {
  const { directory, name } = splitChangedPath(file.path)
  const title = changeTitle(file)
  return (
    <li
      className="flex h-7 items-center gap-2 px-3 text-xs hover:bg-accent/60"
      title={title}
      data-change-row=""
    >
      <span className="flex min-w-0 flex-1 items-baseline">
        {directory ? (
          <MiddleTruncate
            value={directory}
            className="shrink text-muted-foreground"
            data-change-directory=""
          />
        ) : null}
        <span className="min-w-0 shrink-0 truncate font-medium text-foreground" data-change-name="">
          {name}
        </span>
      </span>
      <ChangeStatAndBadge file={file} />
    </li>
  )
}

/** The changed files as a folder tree; every folder starts open, since a change is short. */
function ChangesTree({ files }: { files: readonly LocalChangedFile[] }): React.JSX.Element {
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(() => new Set())
  const toggleFolder = (path: string): void =>
    setClosedFolders((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  return (
    <FileTree
      label="Changed files tree"
      entries={files}
      isOpen={(path) => !closedFolders.has(path)}
      onToggleFolder={toggleFolder}
      renderFile={({ entry, name }, indent) => (
        <div
          className="flex h-7 items-center gap-2 pr-3 hover:bg-accent/60"
          style={indent}
          title={changeTitle(entry)}
          data-tree-row=""
        >
          <span className="min-w-0 flex-1 truncate font-medium text-foreground" data-tree-name="">
            {name}
          </span>
          <ChangeStatAndBadge file={entry} />
        </div>
      )}
    />
  )
}

export function ChangesTab({
  projectId,
  view: layout = 'list'
}: {
  projectId: string
  /** The list/tree toggle's choice. */
  view?: RightPanelChangesView
}): React.JSX.Element {
  useLiveLocalChanges(projectId)
  const entry = useLocalChangesStore((state) => selectProjectLocalChanges(state, projectId))
  const view = changesView(entry)

  if (view.kind === 'loading') {
    return (
      <p className="px-3 py-2 text-muted-foreground text-xs" aria-busy="true">
        Reading changes…
      </p>
    )
  }
  if (view.kind === 'empty') {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileDiffIcon />
          </EmptyMedia>
          <EmptyTitle>{view.title}</EmptyTitle>
          <EmptyDescription>{view.description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  const files = entry.response?.ok ? entry.response.files : []
  if (layout === 'tree') return <ChangesTree files={files} />
  return (
    <ul aria-label="Changed files" className="py-1">
      {files.map((file) => (
        <ChangeRow key={file.path} file={file} />
      ))}
    </ul>
  )
}
