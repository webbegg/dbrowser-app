/**
 * The Changes tab: the files the project changed against the merge-base of
 * its default branch, like a pull request, one compact row each: the
 * directory dimmed and truncated in the middle, the file name emphasized,
 * the added and removed lines in green and red, and a small square status
 * badge. Binary files show their status but no counts. The list/tree
 * toggle lays the same rows out as a folder tree whose folders start open.
 *
 * The panel's file tabs keep the changes live (see `RightPanelFileTabs`):
 * they are read again when this tab is shown, when the window regains focus,
 * and every few seconds while the window is visible, so changes an agent
 * makes appear without a reload.
 *
 * Clicking a file, in the list or the tree, opens its diff in its place (`ChangeDiff`);
 * its back control returns to the list where it was scrolled to.
 */
import { FileDiffIcon } from 'lucide-react'
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'

import type { LocalChangedFile } from '@shared/contracts/localChanges'
import { DiffPanelLoadingState } from '@renderer/components/diffs/DiffPanelLoadingState'
import { PullRequestDiffStat } from '@renderer/components/pullRequest/pullRequestPresentation'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { selectProjectLocalChanges, useLocalChangesStore } from '@renderer/localChangesStore'
import type { RightPanelChangesView } from '@renderer/rightPanelStore'
import { ChangedFilePath, ChangeStatusBadge } from './ChangedFileParts'
import { changesView, NO_COMMITS_TITLE } from './changesTab.logic'
import { FileTree } from './FileTree'

// The diff viewer and its worker load when a file is first opened, as the
// pull request Code tab does, not with the panel.
const ChangeDiff = lazy(() => import('./ChangeDiff'))

function changeTitle(file: LocalChangedFile): string {
  return file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`
}

/** A row's trailing line counts (none for a binary file) and square status badge. */
function ChangeStatAndBadge({ file }: { file: LocalChangedFile }): React.JSX.Element {
  return (
    <>
      <span className="shrink-0 text-[11px]" data-change-stat="">
        {file.binary ? null : (
          <PullRequestDiffStat additions={file.additions} deletions={file.deletions} />
        )}
      </span>
      <ChangeStatusBadge status={file.status} />
    </>
  )
}

const ROW_FOCUS =
  'cursor-pointer outline-none hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset'

function ChangeRow({
  file,
  onOpen
}: {
  file: LocalChangedFile
  onOpen: (file: LocalChangedFile) => void
}): React.JSX.Element {
  return (
    <li title={changeTitle(file)} data-change-row="">
      <button
        type="button"
        className={`flex h-7 w-full items-center gap-2 px-3 text-left text-xs ${ROW_FOCUS}`}
        onClick={() => onOpen(file)}
      >
        <ChangedFilePath path={file.path} />
        <ChangeStatAndBadge file={file} />
      </button>
    </li>
  )
}

/** The changed files as a folder tree; clicking a file opens its diff, as in the list. */
function ChangesTree({
  files,
  closedFolders,
  onToggleFolder,
  onOpen
}: {
  files: readonly LocalChangedFile[]
  closedFolders: ReadonlySet<string>
  onToggleFolder: (path: string) => void
  onOpen: (file: LocalChangedFile) => void
}): React.JSX.Element {
  return (
    <FileTree
      label="Changed files tree"
      entries={files}
      isOpen={(path) => !closedFolders.has(path)}
      onToggleFolder={onToggleFolder}
      renderFile={({ entry, name }, indent) => (
        <button
          type="button"
          className={`flex h-7 w-full items-center gap-2 pr-3 text-left ${ROW_FOCUS}`}
          style={indent}
          title={changeTitle(entry)}
          data-tree-row=""
          onClick={() => onOpen(entry)}
        >
          <span className="min-w-0 flex-1 truncate font-medium text-foreground" data-tree-name="">
            {name}
          </span>
          <ChangeStatAndBadge file={entry} />
        </button>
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
  const entry = useLocalChangesStore((state) => selectProjectLocalChanges(state, projectId))
  const view = changesView(entry)
  const [openFile, setOpenFile] = useState<LocalChangedFile | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const listScrollTop = useRef(0)
  // The tree's folders start open; the ones closed stay closed across opening a file.
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(() => new Set())
  const toggleFolder = (path: string): void =>
    setClosedFolders((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  // The list unmounts while a file is open; coming back puts it where it was.
  useLayoutEffect(() => {
    if (openFile === null && list.current) list.current.scrollTop = listScrollTop.current
  }, [openFile])

  if (openFile !== null) {
    return (
      <Suspense fallback={<DiffPanelLoadingState label="Loading file changes" />}>
        <ChangeDiff
          key={openFile.path}
          projectId={projectId}
          file={openFile}
          onBack={() => setOpenFile(null)}
        />
      </Suspense>
    )
  }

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
  const noCommits = entry.response?.ok === true && entry.response.noCommits === true
  const open = (file: LocalChangedFile): void => {
    listScrollTop.current = list.current?.scrollTop ?? 0
    setOpenFile(file)
  }
  return (
    <div ref={list} className="min-h-0 flex-1 overflow-auto" data-changes-list="">
      {noCommits ? (
        <p className="px-3 pt-2 text-muted-foreground text-xs" data-changes-notice="">
          {NO_COMMITS_TITLE}
        </p>
      ) : null}
      {layout === 'tree' ? (
        <ChangesTree
          files={files}
          closedFolders={closedFolders}
          onToggleFolder={toggleFolder}
          onOpen={open}
        />
      ) : (
        <ul aria-label="Changed files" className="py-1">
          {files.map((file) => (
            <ChangeRow key={file.path} file={file} onOpen={open} />
          ))}
        </ul>
      )}
    </div>
  )
}
