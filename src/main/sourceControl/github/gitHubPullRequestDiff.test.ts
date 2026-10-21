import { describe, expect, it } from 'vitest'

import type { PullRequestDiffFile } from '@shared/contracts/pullRequestDiff'

import {
  decodePullRequestFilesPage,
  decodePullRequestRefs,
  parseUnifiedDiff,
  quoteGitPatchPath
} from './gitHubPullRequestDiff'

const MODIFIED = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,4 +1,4 @@',
  ' keep',
  '--- a removed line that starts with dashes',
  '+++ an added line that starts with pluses',
  '-old',
  '+new',
  '\\ No newline at end of file',
  ''
].join('\n')

describe('parseUnifiedDiff', () => {
  it('splits a diff into files, counting lines only inside hunks', () => {
    expect(parseUnifiedDiff('')).toEqual([])
    expect(parseUnifiedDiff(MODIFIED)).toEqual([
      {
        path: 'src/app.ts',
        previousPath: null,
        status: 'modified',
        additions: 2,
        deletions: 2,
        patch: MODIFIED,
        binary: false,
        patchMissing: false
      }
    ])
  })

  it('reads added, removed, renamed, copied and mode-only files', () => {
    const diff = [
      'diff --git a/new.txt b/new.txt',
      'new file mode 100644',
      'index 0000000..1111111',
      '--- /dev/null',
      '+++ b/new.txt',
      '@@ -0,0 +1 @@',
      '+hello',
      'diff --git a/gone.txt b/gone.txt',
      'deleted file mode 100644',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-bye',
      'diff --git a/old name.ts b/new name.ts',
      'similarity index 100%',
      'rename from old name.ts',
      'rename to new name.ts',
      'diff --git a/src/a.ts b/src/b.ts',
      'similarity index 90%',
      'copy from src/a.ts',
      'copy to src/b.ts',
      '--- a/src/a.ts',
      '+++ b/src/b.ts',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git a/run.sh b/run.sh',
      'old mode 100644',
      'new mode 100755',
      ''
    ].join('\n')
    const files = parseUnifiedDiff(diff)
    expect(
      files.map(({ path, previousPath, status, additions, deletions }) => ({
        path,
        previousPath,
        status,
        additions,
        deletions
      }))
    ).toEqual([
      { path: 'new.txt', previousPath: null, status: 'added', additions: 1, deletions: 0 },
      { path: 'gone.txt', previousPath: null, status: 'removed', additions: 0, deletions: 1 },
      {
        path: 'new name.ts',
        previousPath: 'old name.ts',
        status: 'renamed',
        additions: 0,
        deletions: 0
      },
      { path: 'src/b.ts', previousPath: 'src/a.ts', status: 'copied', additions: 1, deletions: 1 },
      { path: 'run.sh', previousPath: null, status: 'changed', additions: 0, deletions: 0 }
    ])
    // A file with no hunks has no patch to render.
    expect(files[2]!.patch).toBeNull()
    expect(files[4]!.patch).toBeNull()
    expect(files[0]!.patch?.startsWith('diff --git a/new.txt b/new.txt\n')).toBe(true)
    expect(files[0]!.patch?.endsWith('+hello\n')).toBe(true)
  })

  it('flags a binary file and reads its path from the header', () => {
    const files = parseUnifiedDiff(
      [
        'diff --git a/assets/logo with space.png b/assets/logo with space.png',
        'new file mode 100644',
        'index 0000000..1111111',
        'Binary files /dev/null and b/assets/logo with space.png differ',
        ''
      ].join('\n')
    )
    expect(files).toEqual([
      {
        path: 'assets/logo with space.png',
        previousPath: null,
        status: 'added',
        additions: 0,
        deletions: 0,
        patch: null,
        binary: true,
        patchMissing: false
      }
    ])
  })

  it("undoes git's quoting and the tab after a name with a space", () => {
    const files = parseUnifiedDiff(
      [
        'diff --git "a/caf\\303\\251\\tmenu.md" "b/caf\\303\\251\\tmenu.md"',
        '--- "a/caf\\303\\251\\tmenu.md"',
        '+++ "b/caf\\303\\251\\tmenu.md"',
        '@@ -1 +1 @@',
        '-a',
        '+b',
        'diff --git a/my notes.md b/my notes.md',
        '--- a/my notes.md\t',
        '+++ b/my notes.md\t',
        '@@ -1 +1 @@',
        '-a',
        '+b',
        ''
      ].join('\n')
    )
    expect(files.map((file) => file.path)).toEqual(['café\tmenu.md', 'my notes.md'])
  })
  it('reads a quoted header name when no other line names the file', () => {
    const files = parseUnifiedDiff(
      [
        'diff --git "a/img\\t\\"x\\".png" "b/img\\t\\"x\\".png"',
        'Binary files "a/img\\t\\"x\\".png" and "b/img\\t\\"x\\".png" differ',
        ''
      ].join('\n')
    )
    expect(files).toMatchObject([{ path: 'img\t"x".png', status: 'modified', binary: true }])
  })
})

describe('decodePullRequestFilesPage', () => {
  const page = [
    {
      filename: 'src/app.ts',
      status: 'modified',
      additions: 1,
      deletions: 1,
      patch: '@@ -1 +1 @@\n-old\n+new'
    },
    {
      filename: 'src/renamed.ts',
      previous_filename: 'src/original.ts',
      status: 'renamed',
      additions: 1,
      deletions: 0,
      patch: '@@ -1 +1,2 @@\n keep\n+added'
    },
    { filename: 'big.json', status: 'modified', additions: 9000, deletions: 12 },
    { filename: 'logo.png', status: 'added', additions: 0, deletions: 0 },
    {
      filename: 'moved.ts',
      previous_filename: 'was.ts',
      status: 'renamed',
      additions: 0,
      deletions: 0
    },
    {
      filename: 'tab\there.md',
      status: 'added',
      additions: 1,
      deletions: 0,
      patch: '@@ -0,0 +1 @@\n+x'
    },
    { status: 'modified' },
    'not a file'
  ]

  it('turns each file into a diff section, flagging what GitHub withheld', () => {
    const decoded = decodePullRequestFilesPage(JSON.stringify(page))
    expect(decoded?.rawCount).toBe(8)
    expect(decoded?.files.map((file) => file.path)).toEqual([
      'src/app.ts',
      'src/renamed.ts',
      'big.json',
      'logo.png',
      'moved.ts',
      'tab\there.md'
    ])
    const [modified, renamed, big, logo, moved, tabbed] = decoded!.files
    expect(modified).toEqual({
      path: 'src/app.ts',
      previousPath: null,
      status: 'modified',
      additions: 1,
      deletions: 1,
      patch: [
        'diff --git a/src/app.ts b/src/app.ts',
        '--- a/src/app.ts',
        '+++ b/src/app.ts',
        '@@ -1 +1 @@',
        '-old',
        '+new',
        ''
      ].join('\n'),
      binary: false,
      patchMissing: false
    })
    expect(renamed).toMatchObject({ previousPath: 'src/original.ts', status: 'renamed' })
    expect(renamed!.patch).toContain('rename from src/original.ts\nrename to src/renamed.ts\n')
    expect(big).toMatchObject({ patch: null, patchMissing: true, binary: false, additions: 9000 })
    expect(logo).toMatchObject({ patch: null, binary: true, patchMissing: false })
    expect(moved).toMatchObject({
      previousPath: 'was.ts',
      patch: null,
      binary: false,
      patchMissing: false
    })
    expect(tabbed!.patch).toContain('diff --git "a/tab\\there.md" "b/tab\\there.md"\n')
  })

  it('builds sections the diff parser reads back as the same files', () => {
    const decoded = decodePullRequestFilesPage(JSON.stringify(page))!
    for (const file of decoded.files.filter((entry) => entry.patch !== null)) {
      expect(parseUnifiedDiff(file.patch!)).toEqual([file])
    }
  })

  it('refuses a body that is not a list of files', () => {
    expect(decodePullRequestFilesPage('{"message":"nope"}')).toBeNull()
    expect(decodePullRequestFilesPage('[{"filename":"a"')).toBeNull()
  })
})

describe('decodePullRequestRefs', () => {
  it('reads the head and base commits and the changed file count', () => {
    const sha = 'B42EB9280ADA50DF482998E9A4B3E62C94151ADD'
    expect(
      decodePullRequestRefs(
        JSON.stringify({ head: { sha }, base: { sha: sha.toLowerCase() }, changed_files: 44 })
      )
    ).toEqual({ headSha: sha.toLowerCase(), baseSha: sha.toLowerCase(), changedFiles: 44 })
    expect(decodePullRequestRefs('{"head":{"sha":"nope"},"changed_files":-1}')).toEqual({
      headSha: null,
      baseSha: null,
      changedFiles: null
    })
    expect(decodePullRequestRefs('not json')).toEqual({
      headSha: null,
      baseSha: null,
      changedFiles: null
    })
  })
})

/** A file as the parser reads it, with `patch` reduced to whether the section was kept. */
function summary(file: PullRequestDiffFile): Omit<PullRequestDiffFile, 'patch'> & {
  patch: boolean
} {
  return { ...file, patch: file.patch !== null }
}

function lines(...rows: string[]): string {
  return `${rows.join('\n')}\n`
}

const EDIT = ['@@ -1 +1 @@', '-a', '+b']

describe('parseUnifiedDiff edge cases', () => {
  const file = (
    path: string,
    overrides: Partial<Omit<PullRequestDiffFile, 'patch'> & { patch: boolean }> = {}
  ): Omit<PullRequestDiffFile, 'patch'> & { patch: boolean } => ({
    path,
    previousPath: null,
    status: 'modified',
    additions: 1,
    deletions: 1,
    patch: true,
    binary: false,
    patchMissing: false,
    ...overrides
  })

  it.each<[string, string, Array<ReturnType<typeof file>>]>([
    [
      "a name with spaces and git's trailing tab",
      lines(
        'diff --git a/my file.txt b/my file.txt',
        '--- a/my file.txt\t',
        '+++ b/my file.txt\t',
        ...EDIT
      ),
      [file('my file.txt')]
    ],
    [
      'a header whose name holds " b/"',
      lines('diff --git a/x b/y.txt b/x b/y.txt', 'old mode 100644', 'new mode 100755'),
      [file('x b/y.txt', { status: 'changed', additions: 0, deletions: 0, patch: false })]
    ],
    [
      'quoted names with a tab, a quote and a backslash',
      lines(
        'diff --git "a/t\\tq\\"b\\\\.txt" "b/t\\tq\\"b\\\\.txt"',
        '--- "a/t\\tq\\"b\\\\.txt"',
        '+++ "b/t\\tq\\"b\\\\.txt"',
        ...EDIT
      ),
      [file('t\tq"b\\.txt')]
    ],
    [
      'octal UTF-8 escapes',
      lines(
        'diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"',
        '--- "a/caf\\303\\251.txt"',
        '+++ "b/caf\\303\\251.txt"',
        ...EDIT,
        'diff --git "a/\\360\\237\\230\\200.txt" "b/\\360\\237\\230\\200.txt"',
        '--- "a/\\360\\237\\230\\200.txt"',
        '+++ "b/\\360\\237\\230\\200.txt"',
        ...EDIT
      ),
      [file('café.txt'), file('😀.txt')]
    ],
    [
      'a raw unicode name',
      lines('diff --git a/naïve.txt b/naïve.txt', '--- a/naïve.txt', '+++ b/naïve.txt', ...EDIT),
      [file('naïve.txt')]
    ],
    [
      'a missing newline at the end',
      lines(
        'diff --git a/n.txt b/n.txt',
        '--- a/n.txt',
        '+++ b/n.txt',
        '@@ -1 +1 @@',
        '-a',
        '\\ No newline at end of file',
        '+b',
        '\\ No newline at end of file'
      ),
      [file('n.txt')]
    ],
    [
      'a mode-only change',
      lines('diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755'),
      [file('run.sh', { status: 'changed', additions: 0, deletions: 0, patch: false })]
    ],
    [
      'new and modified binary files',
      lines(
        'diff --git a/new.png b/new.png',
        'new file mode 100644',
        'index 0000000..1111111',
        'Binary files /dev/null and b/new.png differ',
        'diff --git a/old.png b/old.png',
        'index 1111111..2222222 100644',
        'Binary files a/old.png and b/old.png differ'
      ),
      [
        file('new.png', {
          status: 'added',
          additions: 0,
          deletions: 0,
          patch: false,
          binary: true
        }),
        file('old.png', { additions: 0, deletions: 0, patch: false, binary: true })
      ]
    ],
    [
      'a pure rename with spaces',
      lines(
        'diff --git a/a dir/old name.ts b/b dir/new name.ts',
        'similarity index 100%',
        'rename from a dir/old name.ts',
        'rename to b dir/new name.ts'
      ),
      [
        file('b dir/new name.ts', {
          previousPath: 'a dir/old name.ts',
          status: 'renamed',
          additions: 0,
          deletions: 0,
          patch: false
        })
      ]
    ],
    [
      'a rename with edits',
      lines(
        'diff --git a/old.ts b/new.ts',
        'similarity index 90%',
        'rename from old.ts',
        'rename to new.ts',
        'index 1111111..2222222 100644',
        '--- a/old.ts',
        '+++ b/new.ts',
        ...EDIT
      ),
      [file('new.ts', { previousPath: 'old.ts', status: 'renamed' })]
    ],
    [
      'a quoted rename source',
      lines(
        'diff --git "a/old\\tname.ts" b/new.ts',
        'similarity index 100%',
        'rename from "old\\tname.ts"',
        'rename to new.ts'
      ),
      [
        file('new.ts', {
          previousPath: 'old\tname.ts',
          status: 'renamed',
          additions: 0,
          deletions: 0,
          patch: false
        })
      ]
    ],
    [
      'a copy',
      lines(
        'diff --git a/src/a.ts b/src/b.ts',
        'similarity index 100%',
        'copy from src/a.ts',
        'copy to src/b.ts'
      ),
      [
        file('src/b.ts', {
          previousPath: 'src/a.ts',
          status: 'copied',
          additions: 0,
          deletions: 0,
          patch: false
        })
      ]
    ],
    [
      'CRLF content',
      lines(
        'diff --git a/w.txt b/w.txt',
        '--- a/w.txt',
        '+++ b/w.txt',
        '@@ -1 +1 @@',
        '-old\r',
        '+new\r'
      ),
      [file('w.txt')]
    ],
    [
      'header-like lines inside a hunk',
      lines(
        'diff --git a/doc.md b/doc.md',
        '--- a/doc.md',
        '+++ b/doc.md',
        '@@ -1,3 +1,3 @@',
        ' diff --git a/c b/c',
        '----',
        '++++',
        '-diff --git a/z b/z',
        '+diff --git a/z b/z'
      ),
      [file('doc.md', { additions: 2, deletions: 2 })]
    ],
    [
      'two files, one deleted',
      lines(
        'diff --git a/keep.ts b/keep.ts',
        '--- a/keep.ts',
        '+++ b/keep.ts',
        ...EDIT,
        'diff --git a/gone.ts b/gone.ts',
        'deleted file mode 100644',
        '--- a/gone.ts',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-bye'
      ),
      [file('keep.ts'), file('gone.ts', { status: 'removed', additions: 0 })]
    ],
    [
      'a mail header before the first file',
      lines(
        'From 1111111 Mon Sep 17 00:00:00 2001',
        'Subject: [PATCH] edit',
        '',
        '---',
        ' f.txt | 2 +-',
        '',
        'diff --git a/f.txt b/f.txt',
        '--- a/f.txt',
        '+++ b/f.txt',
        ...EDIT
      ),
      [file('f.txt')]
    ],
    ['empty input', '', []],
    [
      'an empty new file',
      lines('diff --git a/empty.txt b/empty.txt', 'new file mode 100644', 'index 0000000..e69de29'),
      [file('empty.txt', { status: 'added', additions: 0, deletions: 0, patch: false })]
    ],
    [
      '/dev/null with a trailing tab',
      lines(
        'diff --git a/n.txt b/n.txt',
        'new file mode 100644',
        '--- /dev/null\t',
        '+++ b/n.txt\t',
        '@@ -0,0 +1 @@',
        '+x'
      ),
      [file('n.txt', { status: 'added', deletions: 0 })]
    ]
  ])('reads %s', (_name, diff, expected) => {
    const files = parseUnifiedDiff(diff)
    expect(files.map(summary)).toEqual(expected)
    // A single file with hunks keeps its whole section, from its `diff --git` line on.
    if (files.length === 1 && files[0]!.patch !== null) {
      expect(files[0]!.patch).toBe(diff.slice(diff.indexOf('diff --git ')))
    }
  })

  it('quotes a name with a newline and a control byte, and reads it back', () => {
    const name = 'x\ny\u0001z.txt'
    const old = quoteGitPatchPath(`a/${name}`)
    const next = quoteGitPatchPath(`b/${name}`)
    expect(old).toBe('"a/x\\ny\\001z.txt"')
    expect(quoteGitPatchPath('plain name.txt')).toBe('plain name.txt')
    const diff = lines(`diff --git ${old} ${next}`, `--- ${old}`, `+++ ${next}`, ...EDIT)
    expect(parseUnifiedDiff(diff).map(summary)).toEqual([file(name)])
  })
})

describe('decodePullRequestFilesPage edge cases', () => {
  const decode = (entries: unknown[]): ReturnType<typeof decodePullRequestFilesPage> =>
    decodePullRequestFilesPage(JSON.stringify(entries))

  it('quotes a previous name holding a quote, and the parser reads it back', () => {
    const [file] = decode([
      {
        filename: 'new.ts',
        previous_filename: 'o"ld.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        patch: '@@ -1 +1 @@\n-a\n+b'
      }
    ])!.files
    expect(file).toEqual({
      path: 'new.ts',
      previousPath: 'o"ld.ts',
      status: 'renamed',
      additions: 1,
      deletions: 1,
      patch: lines(
        'diff --git "a/o\\"ld.ts" b/new.ts',
        'rename from "o\\"ld.ts"',
        'rename to new.ts',
        '--- "a/o\\"ld.ts"',
        '+++ b/new.ts',
        ...EDIT
      ),
      binary: false,
      patchMissing: false
    })
    expect(parseUnifiedDiff(file!.patch!)).toEqual([file])
  })

  it.each<[string, Record<string, unknown>, Partial<PullRequestDiffFile>]>([
    [
      'an added file with no patch is binary',
      { filename: 'a.bin', status: 'added', additions: 0, deletions: 0 },
      { status: 'added', patch: null, binary: true, patchMissing: false }
    ],
    [
      'counted lines with no patch were withheld',
      { filename: 'big.txt', status: 'modified', additions: 5000, deletions: 0 },
      { additions: 5000, patch: null, binary: false, patchMissing: true }
    ],
    [
      'an unknown status reads as modified',
      { filename: 'x.ts', status: 'weird', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+x' },
      { status: 'modified', additions: 1 }
    ],
    [
      'negative and fractional counts read as zero',
      { filename: 'x.ts', status: 'modified', additions: -1, deletions: 1.5, patch: '@@ -1 +1 @@' },
      { additions: 0, deletions: 0 }
    ]
  ])('%s', (_name, entry, expected) => {
    expect(decode([entry])!.files).toEqual([expect.objectContaining(expected)])
  })

  it('quotes a tab in the name in every header line', () => {
    const [file] = decode([
      {
        filename: 'a\tb.ts',
        status: 'modified',
        additions: 1,
        deletions: 1,
        patch: EDIT.join('\n')
      }
    ])!.files
    expect(file!.patch).toBe(
      lines('diff --git "a/a\\tb.ts" "b/a\\tb.ts"', '--- "a/a\\tb.ts"', '+++ "b/a\\tb.ts"', ...EDIT)
    )
    expect(parseUnifiedDiff(file!.patch!)).toEqual([file])
  })

  it('drops an overlong or empty name and entries that are not files', () => {
    const decoded = decode([
      { filename: 'x'.repeat(5000), status: 'modified' },
      { filename: '', status: 'modified' },
      7,
      null,
      { filename: 'ok.ts', status: 'modified', additions: 0, deletions: 0 }
    ])
    expect(decoded?.rawCount).toBe(5)
    expect(decoded?.files.map((file) => file.path)).toEqual(['ok.ts'])
  })
})
