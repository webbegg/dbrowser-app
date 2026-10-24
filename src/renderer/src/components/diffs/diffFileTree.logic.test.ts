// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import type { FileDiffMetadata } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'

import {
  buildDiffFileTree,
  collectDirectoryPaths,
  diffFileTreeEntries,
  visibleDiffFileTreeRows,
  type DiffFileTreeEntry
} from './diffFileTree.logic'

function file(type: FileDiffMetadata['type'], name: string, prevName = name): FileDiffMetadata {
  return { type, name, prevName } as FileDiffMetadata
}

function entries(paths: ReadonlyArray<string>): DiffFileTreeEntry[] {
  return paths.map((path) => ({ path, status: 'modified' }))
}

function rows(
  paths: ReadonlyArray<string>,
  collapsed: ReadonlySet<string> = new Set()
): Array<string> {
  return visibleDiffFileTreeRows(buildDiffFileTree(entries(paths)), collapsed).map(
    (row) => `${'  '.repeat(row.depth)}${row.node.name}${row.node.kind === 'directory' ? '/' : ''}`
  )
}

describe('diffFileTreeEntries', () => {
  it('maps each change type to its status under the file’s current path, renames included', () => {
    expect(
      diffFileTreeEntries([
        file('new', 'a/src/a.ts'),
        file('deleted', 'src/b.ts'),
        file('rename-pure', 'src/c.ts', 'src/old-c.ts'),
        file('rename-changed', 'src/d.ts', 'src/old-d.ts'),
        file('change', 'README.md')
      ])
    ).toEqual([
      { path: 'a/src/a.ts', status: 'added' },
      { path: 'src/b.ts', status: 'deleted' },
      { path: 'src/c.ts', status: 'renamed' },
      { path: 'src/d.ts', status: 'renamed' },
      { path: 'README.md', status: 'modified' }
    ])
  })

  it('folds a file-to-symlink type change into one modified entry', () => {
    expect(
      diffFileTreeEntries([
        file('change', 'CLAUDE.md'),
        file('deleted', 'AGENTS.md'),
        file('new', 'AGENTS.md'),
        file('new', 'docs/new.md')
      ])
    ).toEqual([
      { path: 'CLAUDE.md', status: 'modified' },
      { path: 'AGENTS.md', status: 'modified' },
      { path: 'docs/new.md', status: 'added' }
    ])
  })
})

describe('collectDirectoryPaths', () => {
  it('lists every ancestor once, parents first, with a trailing slash', () => {
    expect(collectDirectoryPaths(['apps/web/src/a.ts', 'apps/web/b.ts', 'README.md'])).toEqual([
      'apps/',
      'apps/web/',
      'apps/web/src/'
    ])
  })
})

describe('buildDiffFileTree', () => {
  it('places folders and files where their first diff appears, folding single-folder chains', () => {
    expect(
      rows([
        'apps/mobile/src/state/shell.ts',
        'apps/mobile/src/features/threads/route.ts',
        'apps/mobile/src/features/threads/screen.tsx'
      ])
    ).toEqual([
      'apps/mobile/src/',
      '  state/',
      '    shell.ts',
      '  features/threads/',
      '    route.ts',
      '    screen.tsx'
    ])
  })

  it('nests directories several levels deep and keeps top-level files beside them', () => {
    expect(rows(['src/lib/a.ts', 'README.md', 'src/b.ts', 'src/lib/deep/c.ts'])).toEqual([
      'src/',
      '  lib/',
      '    a.ts',
      '    deep/',
      '      c.ts',
      '  b.ts',
      'README.md'
    ])
  })

  it('keeps a directory’s full path as its id and the files’ paths as theirs', () => {
    const tree = buildDiffFileTree([
      { path: 'src/new.ts', status: 'renamed' },
      { path: 'assets/logo.png', status: 'added' }
    ])
    expect(tree).toEqual([
      {
        kind: 'directory',
        path: 'src/',
        name: 'src',
        children: [{ kind: 'file', path: 'src/new.ts', name: 'new.ts', status: 'renamed' }]
      },
      {
        kind: 'directory',
        path: 'assets/',
        name: 'assets',
        children: [{ kind: 'file', path: 'assets/logo.png', name: 'logo.png', status: 'added' }]
      }
    ])
  })

  it('hides what is under a collapsed directory', () => {
    expect(rows(['src/lib/a.ts', 'src/b.ts', 'c.ts'], new Set(['src/lib/']))).toEqual([
      'src/',
      '  lib/',
      '  b.ts',
      'c.ts'
    ])
  })

  it('answers an empty diff with an empty tree', () => {
    expect(buildDiffFileTree([])).toEqual([])
  })
})
