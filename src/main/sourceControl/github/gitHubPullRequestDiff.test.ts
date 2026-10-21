import { describe, expect, it } from 'vitest'

import {
  decodePullRequestFilesPage,
  decodePullRequestRefs,
  parseUnifiedDiff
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
