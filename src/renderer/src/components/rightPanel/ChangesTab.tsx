/**
 * The Changes tab: the files the project changed against the merge-base of
 * its default branch, like a pull request, one compact row each: the
 * directory dimmed and truncated in the middle, the file name emphasized,
 * the added and removed lines in green and red, and a small square status
 * badge. Binary files show their status but no counts.
 *
 * The tab is mounted only while it is shown, and reads again when it is
 * shown, when the window regains focus, and every few seconds while the
 * window is visible, so changes an agent makes appear without a reload.
 *
 * Clicking a row opens that file's diff in place of the list (`ChangeDiff`);
 * its back control returns to the list where it was scrolled to.
 */
import { FileDiffIcon } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'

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
import { ChangedFilePath, ChangeStatusBadge } from './ChangedFileParts'
import { CHANGES_REFRESH_INTERVAL_MS, changesView } from './changesTab.logic'

// The diff viewer and its worker load when a file is first opened, as the
// pull request Code tab does, not with the panel.
const ChangeDiff = lazy(() => import('./ChangeDiff'))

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

function ChangeRow({
  file,
  onOpen
}: {
  file: LocalChangedFile
  onOpen: (file: LocalChangedFile) => void
}): React.JSX.Element {
  const title = file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`
  return (
    <li title={title} data-change-row="">
      <button
        type="button"
        className="flex h-7 w-full cursor-pointer items-center gap-2 px-3 text-left text-xs outline-none hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => onOpen(file)}
      >
        <ChangedFilePath path={file.path} />
        <span className="shrink-0 text-[11px]" data-change-stat="">
          {file.binary ? null : (
            <PullRequestDiffStat additions={file.additions} deletions={file.deletions} />
          )}
        </span>
        <ChangeStatusBadge status={file.status} />
      </button>
    </li>
  )
}

export function ChangesTab({ projectId }: { projectId: string }): React.JSX.Element {
  useLiveLocalChanges(projectId)
  const entry = useLocalChangesStore((state) => selectProjectLocalChanges(state, projectId))
  const view = changesView(entry)
  const [openFile, setOpenFile] = useState<LocalChangedFile | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const listScrollTop = useRef(0)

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
  const open = (file: LocalChangedFile): void => {
    listScrollTop.current = list.current?.scrollTop ?? 0
    setOpenFile(file)
  }
  return (
    <div ref={list} className="min-h-0 flex-1 overflow-auto" data-changes-list="">
      <ul aria-label="Changed files" className="py-1">
        {files.map((file) => (
          <ChangeRow key={file.path} file={file} onOpen={open} />
        ))}
      </ul>
    </div>
  )
}
