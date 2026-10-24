// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * A directory tree of the files in a diff, in the diff's reading order. Every
 * folder starts open: a diff is a short list compared to a workspace, and the
 * reader came for the files. Upstream renders the tree with `@pierre/trees`;
 * this one is plain buttons over `diffFileTree.logic`.
 */
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  FileIcon,
  FolderIcon
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import {
  buildDiffFileTree,
  diffFileTreeFolderPaths,
  hasFoldedFolderRow,
  visibleDiffFileTreeRows,
  type DiffFileTreeEntry,
  type DiffFileTreeStatus
} from './diffFileTree.logic'

export type { DiffFileTreeEntry } from './diffFileTree.logic'

const STATUS: Readonly<
  Record<
    DiffFileTreeStatus,
    { readonly letter: string; readonly label: string; readonly className: string }
  >
> = {
  added: { letter: 'A', label: 'Added', className: 'text-diff-addition-foreground' },
  deleted: { letter: 'D', label: 'Deleted', className: 'text-diff-deletion' },
  renamed: { letter: 'R', label: 'Renamed', className: 'text-info-foreground' },
  modified: { letter: 'M', label: 'Modified', className: 'text-warning-foreground' }
}

export function DiffFileTree({
  entries,
  onSelectFile,
  selectedPath = null,
  ariaLabel,
  className
}: {
  readonly entries: ReadonlyArray<DiffFileTreeEntry>
  /** Called with the file's path when the reader picks a file row. */
  readonly onSelectFile: (path: string) => void
  /** The file the diff last scrolled to, marked in the tree. */
  readonly selectedPath?: string | null
  readonly ariaLabel: string
  readonly className?: string
}): React.JSX.Element {
  const tree = useMemo(() => buildDiffFileTree(entries), [entries])
  const folders = useMemo(() => diffFileTreeFolderPaths(tree), [tree])
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const rows = useMemo(() => visibleDiffFileTreeRows(tree, collapsed), [tree, collapsed])
  // Judged by the rows on screen: a folded folder inside a folded one is out of sight.
  const anyFolderRowFolded = hasFoldedFolderRow(rows, collapsed)
  const toggle = (path: string): void =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col bg-background', className)}>
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/60 px-2 text-xs text-muted-foreground">
        <span className="px-1 font-medium text-foreground">Files</span>
        <span className="ml-auto tabular-nums">{entries.length}</span>
        {folders.length > 0 ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={anyFolderRowFolded ? 'Expand all folders' : 'Collapse all folders'}
                  onClick={() => setCollapsed(anyFolderRowFolded ? new Set() : new Set(folders))}
                />
              }
            >
              {anyFolderRowFolded ? (
                <ChevronsUpDownIcon aria-hidden className="size-3.5" />
              ) : (
                <ChevronsDownUpIcon aria-hidden className="size-3.5" />
              )}
            </TooltipTrigger>
            <TooltipPopup>
              {anyFolderRowFolded ? 'Expand all folders' : 'Collapse all folders'}
            </TooltipPopup>
          </Tooltip>
        ) : null}
      </div>
      <ul aria-label={ariaLabel} className="min-h-0 flex-1 overflow-y-auto py-1 text-xs">
        {rows.map(({ node, depth }) => {
          const indent = { paddingInlineStart: `${depth * 12 + 8}px` }
          if (node.kind === 'directory') {
            const open = !collapsed.has(node.path)
            const Chevron = open ? ChevronDownIcon : ChevronRightIcon
            return (
              <li key={node.path}>
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex w-full items-center gap-1 py-1 pr-2 text-left text-muted-foreground hover:bg-accent hover:text-foreground"
                  style={indent}
                  onClick={() => toggle(node.path)}
                >
                  <Chevron aria-hidden className="size-3.5 shrink-0" />
                  <FolderIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="min-w-0 truncate">{node.name}</span>
                </button>
              </li>
            )
          }
          const status = STATUS[node.status]
          const selected = node.path === selectedPath
          return (
            <li key={node.path}>
              <button
                type="button"
                aria-current={selected ? 'true' : undefined}
                title={node.path}
                className={cn(
                  'flex w-full items-center gap-1 py-1 pr-2 text-left hover:bg-accent',
                  selected ? 'bg-accent text-foreground' : 'text-foreground/90'
                )}
                // The chevron's width, so a file lines up with its folder's name.
                style={{ paddingInlineStart: `${depth * 12 + 8 + 18}px` }}
                onClick={() => onSelectFile(node.path)}
              >
                <FileIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{node.name}</span>
                <span
                  aria-hidden
                  className={cn('shrink-0 font-mono text-[10px]', status.className)}
                >
                  {status.letter}
                </span>
                <span className="sr-only">{status.label}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
