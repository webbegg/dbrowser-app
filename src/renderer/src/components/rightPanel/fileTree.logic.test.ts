import { describe, expect, it } from 'vitest'

import { buildFileTree, fileTreeRows, type FileTreeNode } from './fileTree.logic'

function entries(...paths: string[]): Array<{ path: string }> {
  return paths.map((path) => ({ path }))
}

/** Each visible row as `depth:name`, folders with a trailing slash. */
function outline(nodes: ReadonlyArray<FileTreeNode<{ path: string }>>, open: string[]): string[] {
  return fileTreeRows(nodes, (path) => open.includes(path)).map(
    ({ node, depth }) => `${depth}:${node.name}${node.kind === 'directory' ? '/' : ''}`
  )
}

describe('buildFileTree', () => {
  it('lists folders before files, each by name, ignoring case', () => {
    const tree = buildFileTree(entries('b.ts', 'A.ts', 'lib/x.ts', 'Zeta/y.ts', 'app/z.ts'))
    expect(outline(tree, [])).toEqual(['0:app/', '0:lib/', '0:Zeta/', '0:A.ts', '0:b.ts'])
  })

  it('shows a folder holding only one folder as one row, keyed by the deepest folder', () => {
    const tree = buildFileTree(entries('docs/guide/intro.md', 'src/a.ts', 'src/ui/b.ts'))
    expect(tree.map((node) => [node.name, node.path])).toEqual([
      ['docs/guide', 'docs/guide/'],
      ['src', 'src/']
    ])
    expect(outline(tree, ['docs/guide/', 'src/', 'src/ui/'])).toEqual([
      '0:docs/guide/',
      '1:intro.md',
      '0:src/',
      '1:ui/',
      '2:b.ts',
      '1:a.ts'
    ])
  })

  it('keeps each file entry, and hides what sits under a closed folder', () => {
    const tree = buildFileTree([{ path: 'src/a.ts', size: 1 }])
    expect(outline(tree, [])).toEqual(['0:src/'])
    const [file] = fileTreeRows(tree, () => true).filter(({ node }) => node.kind === 'file')
    expect(file?.node).toEqual({
      kind: 'file',
      path: 'src/a.ts',
      name: 'a.ts',
      entry: { path: 'src/a.ts', size: 1 }
    })
  })
})
