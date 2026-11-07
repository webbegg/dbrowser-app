// The local changes service against real git: each case builds a temporary
// repository (a clone of a temporary "remote" when the case needs
// `origin/HEAD`) with a global config that is a temp file, so the user's own
// Git config is never read or written.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Project } from '@shared/contracts'
import type { LocalChangesResponse } from '@shared/contracts/localChanges'
import { CommandTimeoutError, runCommand, type RunCommand } from '../providers/runCommand'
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
  root = await mkdtemp(join(tmpdir(), 'dbrowser-local-changes-'))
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

/** A repository on `branch` with one commit holding `files`. */
async function initRepo(
  name: string,
  files: Record<string, string | Buffer>,
  branch = 'main'
): Promise<string> {
  const dir = join(root, name)
  await mkdir(dir)
  git(dir, ['init', '-q', '-b', branch])
  for (const [path, content] of Object.entries(files)) await write(dir, path, content)
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'initial'])
  return dir
}

/** A clone of a fresh repository holding `files`, so `origin/HEAD` points at `main`. */
async function cloneRepo(files: Record<string, string | Buffer>): Promise<string> {
  const origin = await initRepo('origin', files)
  const dir = join(root, 'work')
  git(root, ['clone', '-q', origin, dir])
  return dir
}

function service(dir: string): ReturnType<typeof createLocalChangesService> {
  return createLocalChangesService({
    runCommand,
    env: () => env,
    getProject: async (id) => (id === 'project-1' ? ({ id, workspaceRoot: dir } as Project) : null)
  })
}

async function changes(dir: string): Promise<LocalChangesResponse> {
  return service(dir).changes({ projectId: 'project-1' })
}

function files(response: LocalChangesResponse): unknown {
  if (!response.ok) throw new Error(`Expected changes, got ${response.error.kind}`)
  return response.files
}

describe.runIf(hasGit())('local changes service with git', { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it('lists committed-but-unpushed changes against the merge-base with origin/HEAD', async () => {
    const dir = await cloneRepo({ 'src/app.ts': 'one\ntwo\nthree\n' })
    git(dir, ['checkout', '-q', '-b', 'feature'])
    await write(dir, 'src/app.ts', 'one\nTWO\nthree\nfour\n')
    git(dir, ['commit', '-q', '-am', 'edit'])

    const response = await changes(dir)

    expect(response).toMatchObject({
      ok: true,
      branch: 'feature',
      defaultBranch: 'main',
      defaultBranchRef: 'origin/main',
      mergeBase: git(dir, ['rev-parse', 'origin/main'])
    })
    expect(files(response)).toEqual([
      {
        path: 'src/app.ts',
        previousPath: null,
        status: 'modified',
        additions: 2,
        deletions: 1,
        binary: false
      }
    ])
  })
  it('includes uncommitted edits and untracked files, which count as added', async () => {
    const dir = await initRepo('repo', {
      'README.md': 'hello\n',
      '.gitignore': 'dist/\n'
    })
    await write(dir, 'README.md', 'hello\nworld\n')
    await write(dir, 'src/new.ts', 'a\nb\nc')
    await write(dir, 'dist/bundle.js', 'ignored\n')

    const response = await changes(dir)

    expect(response).toMatchObject({ ok: true, defaultBranch: 'main', defaultBranchRef: 'main' })
    expect(files(response)).toEqual([
      {
        path: 'README.md',
        previousPath: null,
        status: 'modified',
        additions: 1,
        deletions: 0,
        binary: false
      },
      {
        path: 'src/new.ts',
        previousPath: null,
        status: 'added',
        additions: 3,
        deletions: 0,
        binary: false
      }
    ])
  })

  it('lists a deleted file with its removed lines', async () => {
    const dir = await initRepo('repo', { 'keep.txt': 'k\n', 'gone.txt': 'one\ntwo\n' })
    await rm(join(dir, 'gone.txt'))

    expect(files(await changes(dir))).toEqual([
      {
        path: 'gone.txt',
        previousPath: null,
        status: 'deleted',
        additions: 0,
        deletions: 2,
        binary: false
      }
    ])
  })

  it('lists a rename with its previous path', async () => {
    const body = Array.from({ length: 20 }, (_, line) => `line ${line}`).join('\n') + '\n'
    const dir = await initRepo('repo', { 'old/name.ts': body })
    git(dir, ['checkout', '-q', '-b', 'feature'])
    await mkdir(join(dir, 'new'))
    git(dir, ['mv', 'old/name.ts', 'new/name.ts'])
    git(dir, ['commit', '-q', '-m', 'move'])

    expect(files(await changes(dir))).toEqual([
      {
        path: 'new/name.ts',
        previousPath: 'old/name.ts',
        status: 'renamed',
        additions: 0,
        deletions: 0,
        binary: false
      }
    ])
  })

  it('shows binary files, tracked or untracked, with no counts', async () => {
    const dir = await initRepo('repo', { 'logo.png': Buffer.from([0x89, 0x50, 0, 1, 2]) })
    await write(dir, 'logo.png', Buffer.from([0x89, 0x50, 0, 3, 4, 5]))
    await write(dir, 'icon.bin', Buffer.from([0, 0, 0, 10, 10]))

    expect(files(await changes(dir))).toEqual([
      {
        path: 'icon.bin',
        previousPath: null,
        status: 'added',
        additions: 0,
        deletions: 0,
        binary: true
      },
      {
        path: 'logo.png',
        previousPath: null,
        status: 'modified',
        additions: 0,
        deletions: 0,
        binary: true
      }
    ])
  })

  it('answers an empty list when the branch matches the default branch', async () => {
    const dir = await cloneRepo({ 'a.txt': 'a\n' })

    const response = await changes(dir)

    expect(response).toMatchObject({ ok: true, branch: 'main', files: [] })
  })

  it('falls back to a local master, and reports a detached HEAD as no branch', async () => {
    const dir = await initRepo('repo', { 'a.txt': 'a\n' }, 'master')
    git(dir, ['checkout', '-q', '--detach'])

    expect(await changes(dir)).toMatchObject({
      ok: true,
      branch: null,
      defaultBranch: 'master',
      defaultBranchRef: 'master'
    })
  })

  it('reports a missing default branch instead of guessing', async () => {
    const dir = await initRepo('repo', { 'a.txt': 'a\n' }, 'trunk')

    expect(await changes(dir)).toMatchObject({
      ok: false,
      error: { kind: 'no_default_branch' }
    })
  })

  describe('a repository with no commits yet', () => {
    async function unbornRepo(): Promise<string> {
      const dir = join(root, 'unborn')
      await mkdir(dir)
      git(dir, ['init', '-q', '-b', 'main'])
      return dir
    }

    it('lists untracked and staged files as added, and the status still counts them', async () => {
      const dir = await unbornRepo()
      await write(dir, 'src/new.ts', 'a\nb\nc')
      await write(dir, 'staged.txt', 'x\ny\n')
      git(dir, ['add', 'staged.txt'])

      const response = await changes(dir)

      expect(response).toMatchObject({
        ok: true,
        branch: 'main',
        defaultBranch: '',
        defaultBranchRef: '',
        noCommits: true
      })
      expect(files(response)).toEqual([
        {
          path: 'src/new.ts',
          previousPath: null,
          status: 'added',
          additions: 3,
          deletions: 0,
          binary: false
        },
        {
          path: 'staged.txt',
          previousPath: null,
          status: 'added',
          additions: 2,
          deletions: 0,
          binary: false
        }
      ])
      expect(await service(dir).status({ projectId: 'project-1' })).toMatchObject({
        ok: true,
        branch: 'main',
        uncommittedFiles: 2
      })
    })

    it('shows a file’s patch against the empty tree', async () => {
      const dir = await unbornRepo()
      await write(dir, 'staged.txt', 'x\ny\n')
      git(dir, ['add', 'staged.txt'])
      await write(dir, 'loose.txt', 'z\n')

      const staged = await service(dir).filePatch({ projectId: 'project-1', path: 'staged.txt' })
      const loose = await service(dir).filePatch({ projectId: 'project-1', path: 'loose.txt' })

      expect(staged).toMatchObject({ ok: true, status: 'added', binary: false })
      expect(staged.ok && staged.patch).toContain('+x\n+y')
      expect(loose).toMatchObject({ ok: true, status: 'added', binary: false })
      expect(loose.ok && loose.patch).toContain('+z')
    })

    it('answers an empty list for an empty repository', async () => {
      const dir = await unbornRepo()

      expect(await changes(dir)).toMatchObject({ ok: true, noCommits: true, files: [] })
    })

    it('does not mistake a branch whose ref points at a missing commit for one with no commits', async () => {
      const dir = await unbornRepo()
      await write(dir, 'a.txt', 'a\n')
      await write(dir, '.git/refs/heads/main', '0123456789abcdef0123456789abcdef01234567\n')

      const response = await changes(dir)

      expect(response.ok).toBe(false)
      expect(response).not.toHaveProperty('noCommits')
    })
  })

  it('reports a folder that is not a git repository', async () => {
    const dir = join(root, 'plain')
    await mkdir(dir)
    await write(dir, 'a.txt', 'a\n')

    expect(await changes(dir)).toMatchObject({ ok: false, error: { kind: 'not_a_repository' } })
  })

  it('counts a staged new file as added', async () => {
    const dir = await initRepo('repo', { 'a.txt': 'a\n' })
    await write(dir, 'staged.txt', 'x\ny\n')
    git(dir, ['add', 'staged.txt'])

    expect(files(await changes(dir))).toEqual([
      {
        path: 'staged.txt',
        previousPath: null,
        status: 'added',
        additions: 2,
        deletions: 0,
        binary: false
      }
    ])
  })

  it('reports an unknown project', async () => {
    const response = await service(root).changes({ projectId: 'project-9' })

    expect(response).toMatchObject({ ok: false, error: { kind: 'project_not_found' } })
  })
})

describe('local changes service when git cannot run', () => {
  function failingService(error: Error): ReturnType<typeof createLocalChangesService> {
    const failing: RunCommand = async () => {
      throw error
    }
    return createLocalChangesService({
      runCommand: failing,
      env: () => ({}),
      getProject: async (id) => ({ id, workspaceRoot: '/projects/app' }) as Project
    })
  }

  it('reports git unavailable when the binary is missing', async () => {
    const missing = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })

    expect(await failingService(missing).changes({ projectId: 'p' })).toMatchObject({
      ok: false,
      error: { kind: 'git_unavailable' }
    })
  })

  it('reports a timeout when git takes too long', async () => {
    expect(
      await failingService(new CommandTimeoutError('git', 15_000)).changes({ projectId: 'p' })
    ).toMatchObject({ ok: false, error: { kind: 'timeout' } })
  })

  it('runs git without prompts, in the C locale, with a timeout, after the PATH is ready', async () => {
    const calls: Parameters<RunCommand>[] = []
    let ready = false
    let release: () => void = () => undefined
    const recording: RunCommand = async (...args) => {
      expect(ready).toBe(true)
      calls.push(args)
      return { code: 128, stdout: '', stderr: 'fatal: not a git repository' }
    }
    const pending = createLocalChangesService({
      runCommand: recording,
      env: () => ({ PATH: '/bin' }),
      getProject: async (id) => ({ id, workspaceRoot: '/projects/app' }) as Project,
      ready: new Promise<void>((resolve) => {
        release = () => {
          ready = true
          resolve()
        }
      })
    }).changes({ projectId: 'p' })
    release()

    expect(await pending).toMatchObject({ ok: false, error: { kind: 'not_a_repository' } })
    const [command, args, options] = calls[0] ?? []
    expect(command).toBe('git')
    expect(args?.slice(0, 2)).toEqual(['-C', '/projects/app'])
    expect(options?.env).toMatchObject({ PATH: '/bin', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' })
    expect(options?.timeoutMs).toBeGreaterThan(0)
  })
})
