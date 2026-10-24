// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The file tree beside a diff, apart from its markup. Upstream hands paths to
 * `@pierre/trees` (a beta); dbrowser builds the tree itself with the same
 * rules: a path appears once, a folder sits where its first file appears in
 * the diff's reading order, and a folder holding only one folder is shown as
 * one row (`apps/web/src`). Directory ids carry a trailing slash.
 */
import type { FileDiffMetadata } from '@pierre/diffs'

import { resolveFileDiffPath } from '../../lib/diffRendering'

export type DiffFileTreeStatus = 'added' | 'deleted' | 'renamed' | 'modified'

/** One changed file as the tree shows it: its current path and how it changed. */
export interface DiffFileTreeEntry {
  readonly path: string
  readonly status: DiffFileTreeStatus
}

export type DiffFileTreeNode =
  | {
      readonly kind: 'directory'
      /** The deepest folder this row stands for, with a trailing slash. */
      readonly path: string
      /** The row's label: one folder, or a chain of folders that hold nothing else. */
      readonly name: string
      readonly children: ReadonlyArray<DiffFileTreeNode>
    }
  | {
      readonly kind: 'file'
      readonly path: string
      readonly name: string
      readonly status: DiffFileTreeStatus
    }

function toStatus(file: Pick<FileDiffMetadata, 'type'>): DiffFileTreeStatus {
  switch (file.type) {
    case 'new':
      return 'added'
    case 'deleted':
      return 'deleted'
    case 'rename-pure':
    case 'rename-changed':
      return 'renamed'
    case 'change':
      return 'modified'
  }
}

/**
 * Parsed diff files as tree entries, in the diff's order. A path appears
 * once: a type change (regular file to symlink) is a deletion plus an
 * addition of the same path, and the tree shows the surviving file as modified.
 */
export function diffFileTreeEntries(
  files: ReadonlyArray<Pick<FileDiffMetadata, 'type' | 'name' | 'prevName'>>
): ReadonlyArray<DiffFileTreeEntry> {
  const statusByPath = new Map<string, DiffFileTreeStatus>()
  for (const file of files) {
    const path = resolveFileDiffPath(file)
    const status = toStatus(file)
    const previous = statusByPath.get(path)
    statusByPath.set(path, previous === undefined || previous === status ? status : 'modified')
  }
  return [...statusByPath].map(([path, status]) => ({ path, status }))
}

/** Every directory on the way to each file, parents first, each with a trailing slash. */
export function collectDirectoryPaths(paths: ReadonlyArray<string>): ReadonlyArray<string> {
  const directories = new Set<string>()
  for (const path of paths) {
    let directory = ''
    for (const segment of path.split('/').slice(0, -1)) {
      directory += `${segment}/`
      directories.add(directory)
    }
  }
  return [...directories]
}

interface MutableDirectory {
  readonly path: string
  readonly name: string
  readonly position: number
  readonly directories: Map<string, MutableDirectory>
  readonly files: Array<DiffFileTreeNode & { readonly kind: 'file'; readonly position: number }>
}

function directory(path: string, name: string, position: number): MutableDirectory {
  return { path, name, position, directories: new Map(), files: [] }
}

function toNodes(parent: MutableDirectory): DiffFileTreeNode[] {
  const children: Array<{ readonly position: number; readonly node: DiffFileTreeNode }> = [
    ...[...parent.directories.values()].map((child) => ({
      position: child.position,
      node: toDirectoryNode(child)
    })),
    ...parent.files.map(({ position, ...node }) => ({ position, node }))
  ]
  // Reading order first; a folder and a file at the same position cannot both be first, but
  // the comparison stays total so the tree never depends on insertion order.
  return children
    .toSorted(
      (left, right) =>
        left.position - right.position || left.node.path.localeCompare(right.node.path)
    )
    .map((child) => child.node)
}

function toDirectoryNode(source: MutableDirectory): DiffFileTreeNode {
  let current = source
  let name = source.name
  // A folder whose only content is one folder reads as one row.
  while (current.files.length === 0 && current.directories.size === 1) {
    const only = [...current.directories.values()][0]!
    name = `${name}/${only.name}`
    current = only
  }
  return { kind: 'directory', path: current.path, name, children: toNodes(current) }
}

/** The entries as a tree, each folder placed where its first file appears. */
export function buildDiffFileTree(
  entries: ReadonlyArray<DiffFileTreeEntry>
): ReadonlyArray<DiffFileTreeNode> {
  const root = directory('', '', 0)
  entries.forEach((entry, position) => {
    const segments = entry.path.split('/')
    let parent = root
    let path = ''
    for (const segment of segments.slice(0, -1)) {
      path += `${segment}/`
      let child = parent.directories.get(segment)
      if (child === undefined) {
        child = directory(path, segment, position)
        parent.directories.set(segment, child)
      }
      parent = child
    }
    parent.files.push({
      kind: 'file',
      path: entry.path,
      name: segments.at(-1) ?? entry.path,
      status: entry.status,
      position
    })
  })
  return toNodes(root)
}

export interface DiffFileTreeRow {
  readonly node: DiffFileTreeNode
  readonly depth: number
}

/** The rows on screen: every node, except what sits under a collapsed folder. */
export function visibleDiffFileTreeRows(
  nodes: ReadonlyArray<DiffFileTreeNode>,
  collapsed: ReadonlySet<string>,
  depth = 0
): DiffFileTreeRow[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.kind === 'directory' && !collapsed.has(node.path)
      ? visibleDiffFileTreeRows(node.children, collapsed, depth + 1)
      : [])
  ])
}

/** Every folder row's path, nested ones included: what "collapse all" folds. */
export function diffFileTreeFolderPaths(nodes: ReadonlyArray<DiffFileTreeNode>): string[] {
  return nodes.flatMap((node) =>
    node.kind === 'directory' ? [node.path, ...diffFileTreeFolderPaths(node.children)] : []
  )
}

/** Whether a folder row on screen is folded; a folded folder hidden under another does not count. */
export function hasFoldedFolderRow(
  rows: ReadonlyArray<DiffFileTreeRow>,
  collapsed: ReadonlySet<string>
): boolean {
  return rows.some(({ node }) => node.kind === 'directory' && collapsed.has(node.path))
}
