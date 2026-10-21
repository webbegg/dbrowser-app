import { describe, expect, it } from 'vitest'

import type { PullRequestDiff, PullRequestDiffFile } from '@shared/contracts'
import {
  buildCodeTabFiles,
  codeTabFileNoticeText,
  codeTabTreeEntries,
  codeTabTruncatedNotice
} from './pullRequestCodeTab.logic'

function patchFor(path: string, previous = path, lines = ['+x']): string {
  return [
    `diff --git a/${previous} b/${path}`,
    ...(previous === path ? [] : [`rename from ${previous}`, `rename to ${path}`]),
    `--- a/${previous}`,
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines,
    ''
  ].join('\n')
}

function file(patch: Partial<PullRequestDiffFile> & { path: string }): PullRequestDiffFile {
  return {
    previousPath: null,
    status: 'modified',
    additions: 1,
    deletions: 0,
    patch: patchFor(patch.path, patch.previousPath ?? patch.path),
    binary: false,
    patchMissing: false,
    ...patch
  }
}

function diff(files: PullRequestDiffFile[], patch: Partial<PullRequestDiff> = {}): PullRequestDiff {
  return {
    projectId: 'p1',
    repository: 'owner/repo',
    number: 7,
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    source: 'diff',
    files,
    additions: 0,
    deletions: 0,
    changedFiles: files.length,
    truncated: false,
    ...patch
  }
}

describe('buildCodeTabFiles', () => {
  it('parses each patch under the path and previous path GitHub reports', () => {
    const [renamed] = buildCodeTabFiles(
      diff([
        file({
          path: 'src/new.ts',
          previousPath: 'src/old.ts',
          status: 'renamed',
          additions: 3,
          deletions: 2
        })
      ]),
      'scope'
    )
    expect(renamed).toMatchObject({
      path: 'src/new.ts',
      previousPath: 'src/old.ts',
      status: 'renamed',
      additions: 3,
      deletions: 2,
      notice: null
    })
    expect(renamed?.fileDiff.name).toBe('src/new.ts')
    expect(renamed?.fileDiff.prevName).toBe('src/old.ts')
    expect(renamed?.fileDiff.hunks.length).toBe(1)
  })

  it('keeps binary, withheld, mode-only and unreadable files, each with its notice', () => {
    const files = buildCodeTabFiles(
      diff([
        file({ path: 'logo.png', status: 'added', patch: null, binary: true, additions: 0 }),
        file({ path: 'big.json', patch: null, patchMissing: true, additions: 9000 }),
        file({ path: 'run.sh', status: 'changed', patch: null, additions: 0 }),
        file({
          path: 'moved.ts',
          previousPath: 'was.ts',
          status: 'renamed',
          patch: null,
          additions: 0
        }),
        file({ path: 'odd.ts', patch: 'not a patch at all' })
      ]),
      'scope'
    )
    const byPath = new Map(files.map((entry) => [entry.path, entry]))
    expect(byPath.get('logo.png')).toMatchObject({ notice: 'binary' })
    expect(byPath.get('logo.png')?.fileDiff).toMatchObject({ type: 'new', hunks: [] })
    expect(byPath.get('big.json')).toMatchObject({ notice: 'patch_missing', additions: 9000 })
    expect(byPath.get('run.sh')).toMatchObject({ notice: 'mode_changed' })
    expect(byPath.get('moved.ts')).toMatchObject({ notice: 'no_line_changes' })
    expect(byPath.get('moved.ts')?.fileDiff).toMatchObject({
      type: 'rename-pure',
      name: 'moved.ts',
      prevName: 'was.ts'
    })
    expect(byPath.get('odd.ts')).toMatchObject({ notice: 'unreadable' })
    expect(new Set(files.map((entry) => entry.id)).size).toBe(5)
  })

  it('orders files for reading: source in import order, then tests, then generated', () => {
    const files = buildCodeTabFiles(
      diff([
        file({ path: 'pnpm-lock.yaml' }),
        file({ path: 'src/a.test.ts' }),
        file({
          path: 'src/a.ts',
          patch: patchFor('src/a.ts', 'src/a.ts', ['+import { b } from "./b"'])
        }),
        file({ path: 'src/b.ts' })
      ]),
      'scope'
    )
    expect(files.map((entry) => entry.path)).toEqual([
      'src/b.ts',
      'src/a.ts',
      'src/a.test.ts',
      'pnpm-lock.yaml'
    ])
  })

  it('keeps both halves of a type change, which share a path', () => {
    const files = buildCodeTabFiles(
      diff([
        file({
          path: 'AGENTS.md',
          status: 'removed',
          patch: null,
          binary: false,
          additions: 0,
          deletions: 1
        }),
        file({ path: 'AGENTS.md', status: 'added', patch: null, additions: 1 })
      ]),
      'scope'
    )
    expect(files.map((entry) => entry.fileDiff.type)).toEqual(['deleted', 'new'])
    expect(new Set(files.map((entry) => entry.id)).size).toBe(2)
    expect(codeTabTreeEntries(files)).toEqual([{ path: 'AGENTS.md', status: 'modified' }])
  })
})

describe('codeTabTreeEntries', () => {
  it('lists every file, binary and renamed ones included, in reading order', () => {
    const files = buildCodeTabFiles(
      diff([
        file({ path: 'assets/logo.png', status: 'added', patch: null, binary: true }),
        file({ path: 'src/new.ts', previousPath: 'src/old.ts', status: 'renamed' }),
        file({
          path: 'src/gone.ts',
          status: 'removed',
          patch: null,
          additions: 0,
          deletions: 4,
          patchMissing: true
        })
      ]),
      'scope'
    )
    expect(codeTabTreeEntries(files)).toEqual([
      { path: 'assets/logo.png', status: 'added' },
      { path: 'src/gone.ts', status: 'deleted' },
      { path: 'src/new.ts', status: 'renamed' }
    ])
  })
})

describe('notices', () => {
  it('names why a file shows no lines', () => {
    expect(codeTabFileNoticeText('binary')).toBe('Binary file not shown.')
    expect(codeTabFileNoticeText('patch_missing')).toBe(
      'GitHub left this file’s changes out because they are too large.'
    )
    expect(codeTabFileNoticeText('mode_changed')).toBe('Only the file mode changed.')
    expect(codeTabFileNoticeText('no_line_changes')).toBe('No lines changed.')
    expect(codeTabFileNoticeText('unreadable')).toBe('This file’s changes could not be read.')
  })

  it('says how many files GitHub listed when it listed only some', () => {
    expect(codeTabTruncatedNotice(diff([file({ path: 'a.ts' })]))).toBeNull()
    expect(
      codeTabTruncatedNotice(
        diff([file({ path: 'a.ts' }), file({ path: 'b.ts' })], {
          source: 'files',
          changedFiles: 3500,
          truncated: true
        })
      )
    ).toBe('GitHub lists 2 of 3,500 changed files here. The rest are on GitHub.')
  })
})
