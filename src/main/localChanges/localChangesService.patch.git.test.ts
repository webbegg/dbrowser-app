// One changed file's patch from the local changes service, against real git:
// each case builds a temporary repository with a global config that is a
// temp file, so the user's own Git config is never read or written.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Project } from '@shared/contracts'
import type { LocalFilePatchResponse } from '@shared/contracts/localChanges'
import { runCommand, type RunCommand } from '../providers/runCommand'
import { createLocalChangesService } from './localChangesService'
import { REAL_GIT_TIMEOUT_MS } from '../git/realGit.testing'

const IDENTITY_KEYS = [
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'EMAIL',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE'
]

let root: string
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-local-patch-'))
  const configPath = join(root, 'global.gitconfig')
  await writeFile(configPath, '[init]\n\tdefaultBranch = main\n')
  const base: NodeJS.ProcessEnv = { ...process.env }
  for (const key of IDENTITY_KEYS) delete base[key]
  env = {
    ...base,
    HOME: root,
    GIT_CONFIG_GLOBAL: configPath,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@test.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@test.com'
  }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
}

async function write(dir: string, path: string, content: string | Buffer): Promise<void> {
  const full = join(dir, path)
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, content)
}

/** A repository on `main` with one commit holding `files`. */
async function initRepo(files: Record<string, string | Buffer>): Promise<string> {
  const dir = join(root, 'repo')
  await mkdir(dir)
  git(dir, ['init', '-q', '-b', 'main'])
  for (const [path, content] of Object.entries(files)) await write(dir, path, content)
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'initial'])
  return dir
}

async function patch(dir: string, path: string): Promise<LocalFilePatchResponse> {
  return createLocalChangesService({
    runCommand,
    env: () => env,
    getProject: async (id) => (id === 'project-1' ? ({ id, workspaceRoot: dir } as Project) : null)
  }).filePatch({ projectId: 'project-1', path })
}

describe.runIf(hasGit())(
  'local changes service: one file’s patch',
  { timeout: REAL_GIT_TIMEOUT_MS },
  () => {
    it('answers a modified file’s unified diff against the merge-base', async () => {
      const dir = await initRepo({ 'src/app.ts': 'one\ntwo\nthree\n' })
      git(dir, ['checkout', '-q', '-b', 'feature'])
      await write(dir, 'src/app.ts', 'one\nTWO\nthree\n')
      git(dir, ['commit', '-q', '-am', 'edit'])
      await write(dir, 'src/app.ts', 'one\nTWO\nthree\nfour\n')

      const response = await patch(dir, 'src/app.ts')

      expect(response).toMatchObject({
        ok: true,
        path: 'src/app.ts',
        previousPath: null,
        status: 'modified',
        binary: false,
        tooLarge: false
      })
      if (!response.ok) return
      expect(response.patch).toMatch(/^diff --git a\/src\/app\.ts b\/src\/app\.ts\n/)
      expect(response.patch).toContain('@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n three\n+four\n')
    })
    it('answers an untracked file as added, compared with nothing', async () => {
      const dir = await initRepo({ 'a.txt': 'a\n' })
      await write(dir, 'src/new.ts', 'x\ny\n')

      const response = await patch(dir, 'src/new.ts')

      expect(response).toMatchObject({
        ok: true,
        status: 'added',
        previousPath: null,
        binary: false
      })
      if (!response.ok) return
      expect(response.patch).toMatch(/^diff --git a\/src\/new\.ts b\/src\/new\.ts\n/)
      expect(response.patch).toContain('new file mode')
      expect(response.patch).toContain('--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1,2 @@\n+x\n+y\n')
    })

    it('answers a committed new file as added', async () => {
      const dir = await initRepo({ 'a.txt': 'a\n' })
      git(dir, ['checkout', '-q', '-b', 'feature'])
      await write(dir, 'b.txt', 'b\n')
      git(dir, ['add', 'b.txt'])
      git(dir, ['commit', '-q', '-m', 'add'])

      const response = await patch(dir, 'b.txt')

      expect(response).toMatchObject({ ok: true, status: 'added' })
      if (!response.ok) return
      expect(response.patch).toContain('--- /dev/null\n+++ b/b.txt\n@@ -0,0 +1 @@\n+b\n')
    })

    it('answers a deleted file with its removed lines', async () => {
      const dir = await initRepo({ 'keep.txt': 'k\n', 'gone.txt': 'one\ntwo\n' })
      await rm(join(dir, 'gone.txt'))

      const response = await patch(dir, 'gone.txt')

      expect(response).toMatchObject({ ok: true, status: 'deleted', previousPath: null })
      if (!response.ok) return
      expect(response.patch).toContain('deleted file mode')
      expect(response.patch).toContain(
        '--- a/gone.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-one\n-two\n'
      )
    })

    it('answers a rename as one section that pairs both paths', async () => {
      const body = Array.from({ length: 20 }, (_, line) => `line ${line}`).join('\n') + '\n'
      const dir = await initRepo({ 'old/name.ts': body })
      git(dir, ['checkout', '-q', '-b', 'feature'])
      await mkdir(join(dir, 'new'))
      git(dir, ['mv', 'old/name.ts', 'new/name.ts'])
      git(dir, ['commit', '-q', '-m', 'move'])
      await write(dir, 'new/name.ts', body.replace('line 3\n', 'line three\n'))

      const response = await patch(dir, 'new/name.ts')

      expect(response).toMatchObject({
        ok: true,
        path: 'new/name.ts',
        previousPath: 'old/name.ts',
        status: 'renamed'
      })
      if (!response.ok) return
      expect(response.patch).toMatch(/^diff --git a\/old\/name\.ts b\/new\/name\.ts\n/)
      expect(response.patch).toContain('rename from old/name.ts\nrename to new/name.ts\n')
      expect(response.patch).toContain('-line 3\n+line three\n')
      expect(response.patch?.match(/^diff --git /gm)).toHaveLength(1)
    })

    it('answers a binary file, tracked or untracked, with no patch', async () => {
      const dir = await initRepo({ 'logo.png': Buffer.from([0x89, 0x50, 0, 1, 2]) })
      await write(dir, 'logo.png', Buffer.from([0x89, 0x50, 0, 3, 4, 5]))
      await write(dir, 'icon.bin', Buffer.from([0, 0, 0, 10, 10]))

      expect(await patch(dir, 'logo.png')).toMatchObject({
        ok: true,
        status: 'modified',
        binary: true,
        patch: null
      })
      expect(await patch(dir, 'icon.bin')).toMatchObject({
        ok: true,
        status: 'added',
        binary: true,
        patch: null
      })
    })

    it.each([
      ['an unchanged file', 'a.txt'],
      ['an ignored file', 'dist/bundle.js'],
      ['a path outside the project', '../global.gitconfig'],
      ['a pathspec pattern', '*.txt']
    ])('refuses %s, which the listing does not name', async (_case, path) => {
      const dir = await initRepo({ 'a.txt': 'a\n', '.gitignore': 'dist/\n' })
      await write(dir, 'dist/bundle.js', 'ignored\n')
      await write(dir, 'b.txt', 'b\n')

      expect(await patch(dir, path)).toMatchObject({ ok: false, error: { kind: 'not_changed' } })
    })

    it('reports a failed listing of untracked files instead of calling the file unchanged', async () => {
      const dir = await initRepo({ 'a.txt': 'a\n' })
      await write(dir, 'b.txt', 'b\n')
      const failingUntracked: RunCommand = (command, args, options) =>
        args.includes('--others')
          ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: index file corrupt' })
          : runCommand(command, args, options)

      const response = await createLocalChangesService({
        runCommand: failingUntracked,
        env: () => env,
        getProject: async (id) => ({ id, workspaceRoot: dir }) as Project
      }).filePatch({ projectId: 'project-1', path: 'b.txt' })

      expect(response).toMatchObject({ ok: false, error: { kind: 'failed' } })
    })

    it('reports a folder that is not a git repository', async () => {
      const dir = join(root, 'plain')
      await mkdir(dir)
      await write(dir, 'a.txt', 'a\n')

      expect(await patch(dir, 'a.txt')).toMatchObject({
        ok: false,
        error: { kind: 'not_a_repository' }
      })
    })
  }
)
