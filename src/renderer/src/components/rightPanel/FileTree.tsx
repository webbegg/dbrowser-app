/**
 * The right panel's folder tree: compact rows indented by depth, a folder
 * row that opens and closes with a chevron, and file rows the caller draws
 * (All files shows a file name to open; Changes adds the line counts and the
 * status badge). Which folders are open is the caller's, so All files can
 * start closed and Changes open.
 */
import { ChevronDownIcon, ChevronRightIcon, FolderIcon } from 'lucide-react'
import { useMemo } from 'react'

import { buildFileTree, fileTreeRows, type FileTreeNode } from './fileTree.logic'

export type FileTreeFile<T> = FileTreeNode<T> & { readonly kind: 'file' }

/** A row's left padding: its depth, plus the chevron's width for a file so it lines up. */
function fileTreeIndent(depth: number, file: boolean): React.CSSProperties {
  return { paddingInlineStart: `${depth * 12 + 8 + (file ? 18 : 0)}px` }
}

export function FileTree<T extends { readonly path: string }>({
  label,
  entries,
  isOpen,
  onToggleFolder,
  renderFile
}: {
  readonly label: string
  readonly entries: ReadonlyArray<T>
  readonly isOpen: (folderPath: string) => boolean
  readonly onToggleFolder: (folderPath: string) => void
  /** The file's row, carrying `data-tree-row` and its name in `data-tree-name`. */
  readonly renderFile: (file: FileTreeFile<T>, indent: React.CSSProperties) => React.ReactNode
}): React.JSX.Element {
  const tree = useMemo(() => buildFileTree(entries), [entries])
  const rows = fileTreeRows(tree, isOpen)
  return (
    <ul aria-label={label} className="py-1 text-xs">
      {rows.map(({ node, depth }) => {
        if (node.kind === 'file') {
          return <li key={node.path}>{renderFile(node, fileTreeIndent(depth, true))}</li>
        }
        const open = isOpen(node.path)
        const Chevron = open ? ChevronDownIcon : ChevronRightIcon
        return (
          <li key={node.path}>
            <button
              type="button"
              aria-expanded={open}
              className="flex h-7 w-full items-center gap-1 pr-3 text-left text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              style={fileTreeIndent(depth, false)}
              title={node.path}
              data-tree-row=""
              onClick={() => onToggleFolder(node.path)}
            >
              <Chevron aria-hidden className="size-3.5 shrink-0" />
              <FolderIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate" data-tree-name="">
                {node.name}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
