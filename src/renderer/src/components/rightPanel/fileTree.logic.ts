/**
 * A folder tree of paths for the right panel: All files browses the
 * project's files with it, and the list/tree toggle lays Changes out with it.
 *
 * Unlike the pull request diff's tree (which keeps the diff's reading order),
 * this one sorts like a file browser: folders before files, each by name,
 * ignoring case. A folder holding only one folder reads as one row
 * (`docs/guide`), keyed by the deepest folder. Folder paths carry a trailing
 * slash, so they never collide with a file's path.
 */

export type FileTreeNode<T> =
  | {
      readonly kind: 'directory'
      /** The deepest folder this row stands for, with a trailing slash. */
      readonly path: string
      /** One folder, or a chain of folders that hold nothing else. */
      readonly name: string
      readonly children: ReadonlyArray<FileTreeNode<T>>
    }
  | {
      readonly kind: 'file'
      readonly path: string
      readonly name: string
      readonly entry: T
    }

export interface FileTreeRow<T> {
  readonly node: FileTreeNode<T>
  readonly depth: number
}

interface MutableFolder<T> {
  readonly path: string
  readonly name: string
  readonly folders: Map<string, MutableFolder<T>>
  readonly files: Array<FileTreeNode<T> & { readonly kind: 'file' }>
}

const byName = (left: { name: string }, right: { name: string }): number =>
  left.name.localeCompare(right.name, undefined, { sensitivity: 'base', numeric: true }) ||
  (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)

function toNodes<T>(folder: MutableFolder<T>): FileTreeNode<T>[] {
  return [
    ...[...folder.folders.values()].map(toFolderNode).sort(byName),
    ...folder.files.toSorted(byName)
  ]
}

function toFolderNode<T>(source: MutableFolder<T>): FileTreeNode<T> {
  let current = source
  let name = source.name
  while (current.files.length === 0 && current.folders.size === 1) {
    const only = [...current.folders.values()][0]!
    name = `${name}/${only.name}`
    current = only
  }
  return { kind: 'directory', path: current.path, name, children: toNodes(current) }
}

/** The entries as a tree; each entry's path is relative, with `/` separators. */
export function buildFileTree<T extends { readonly path: string }>(
  entries: ReadonlyArray<T>
): ReadonlyArray<FileTreeNode<T>> {
  const root: MutableFolder<T> = { path: '', name: '', folders: new Map(), files: [] }
  for (const entry of entries) {
    const segments = entry.path.split('/')
    let parent = root
    for (const segment of segments.slice(0, -1)) {
      let child = parent.folders.get(segment)
      if (child === undefined) {
        child = { path: `${parent.path}${segment}/`, name: segment, folders: new Map(), files: [] }
        parent.folders.set(segment, child)
      }
      parent = child
    }
    parent.files.push({
      kind: 'file',
      path: entry.path,
      name: segments.at(-1) ?? entry.path,
      entry
    })
  }
  return toNodes(root)
}

/** The rows on screen: every node, except what sits under a folder that is not open. */
export function fileTreeRows<T>(
  nodes: ReadonlyArray<FileTreeNode<T>>,
  isOpen: (folderPath: string) => boolean,
  depth = 0
): FileTreeRow<T>[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.kind === 'directory' && isOpen(node.path)
      ? fileTreeRows(node.children, isOpen, depth + 1)
      : [])
  ])
}
