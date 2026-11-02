/**
 * The All files tab: the project's files (tracked plus untracked, not
 * ignored) as a folder tree that starts closed. Picking a file shows its
 * contents read only, with line numbers, in place of the tree; a back
 * control returns to the tree as it was left. A binary file, a file over
 * the size limit, or a path main refuses shows a notice instead.
 *
 * The list is read when the tab is shown and when the window regains focus.
 */
import { ArrowLeftIcon, FileIcon, FolderTreeIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { Button } from '@renderer/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { MiddleTruncate } from '@renderer/components/ui/middle-truncate'
import {
  selectOpenProjectFile,
  selectProjectFileList,
  useProjectFileListStore,
  useProjectFilesStore,
  type OpenProjectFile
} from '@renderer/projectFilesStore'
import { allFilesView, fileContentView } from './allFilesTab.logic'
import { FileTree } from './FileTree'

function Notice({
  icon,
  title,
  description
}: {
  icon: React.ReactNode
  title: string
  description: string
}): React.JSX.Element {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function FileView({
  file,
  onBack
}: {
  file: OpenProjectFile
  onBack: () => void
}): React.JSX.Element {
  const view = fileContentView(file)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-file-view="">
      <div className="flex h-8 shrink-0 items-center gap-1 border-border border-b px-1">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Back to all files"
          title="Back to all files"
          onClick={onBack}
        >
          <ArrowLeftIcon aria-hidden className="size-3.5" />
        </Button>
        <MiddleTruncate
          value={file.path}
          className="min-w-0 flex-1 font-medium text-foreground text-xs"
          data-file-view-path=""
        />
      </div>
      {view.kind === 'loading' ? (
        <p className="px-3 py-2 text-muted-foreground text-xs" aria-busy="true">
          Reading file…
        </p>
      ) : view.kind === 'notice' ? (
        <Notice icon={<FileIcon />} title={view.title} description={view.description} />
      ) : (
        <div
          className="flex min-h-0 flex-1 overflow-auto font-mono text-[11px] leading-[18px]"
          aria-label={`Contents of ${file.path}`}
          role="region"
        >
          <pre
            aria-hidden
            className="sticky left-0 shrink-0 select-none bg-background px-2 py-1 text-right text-muted-foreground/70"
            data-file-view-gutter=""
          >
            {view.lineNumbers}
          </pre>
          <pre className="min-w-0 flex-1 py-1 pr-3 text-foreground" data-file-view-text="">
            {view.text}
          </pre>
        </div>
      )}
    </div>
  )
}

export function AllFilesTab({ projectId }: { projectId: string }): React.JSX.Element {
  const refresh = useProjectFileListStore((state) => state.refresh)
  const openFile = useProjectFilesStore((state) => state.openFile)
  const closeFile = useProjectFilesStore((state) => state.closeFile)
  const list = useProjectFileListStore((state) => selectProjectFileList(state, projectId))
  const opened = useProjectFilesStore((state) => selectOpenProjectFile(state, projectId))
  // Folders start closed: a workspace is long, and the reader opens what they need.
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(() => new Set())
  const entries = useMemo(
    () => (list.response?.ok ? list.response.files.map((path) => ({ path })) : []),
    [list.response]
  )

  useEffect(() => {
    const read = (): void => {
      void refresh(projectId)
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [projectId, refresh])

  if (opened !== null) return <FileView file={opened} onBack={() => closeFile(projectId)} />

  const view = allFilesView(list)
  if (view.kind === 'loading') {
    return (
      <p className="px-3 py-2 text-muted-foreground text-xs" aria-busy="true">
        Reading files…
      </p>
    )
  }
  if (view.kind === 'empty') {
    return <Notice icon={<FolderTreeIcon />} title={view.title} description={view.description} />
  }
  const toggleFolder = (path: string): void =>
    setOpenFolders((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  return (
    <>
      {view.notice ? (
        <p className="border-border border-b px-3 py-1 text-[11px] text-muted-foreground">
          {view.notice}
        </p>
      ) : null}
      <FileTree
        label="Project files"
        entries={entries}
        isOpen={(path) => openFolders.has(path)}
        onToggleFolder={toggleFolder}
        renderFile={(file, indent) => (
          <button
            type="button"
            className="flex h-7 w-full items-center gap-1 pr-3 text-left text-foreground/90 hover:bg-accent/60"
            style={indent}
            title={file.path}
            data-tree-row=""
            onClick={() => void openFile(projectId, file.path)}
          >
            <FileIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate" data-tree-name="">
              {file.name}
            </span>
          </button>
        )}
      />
    </>
  )
}
