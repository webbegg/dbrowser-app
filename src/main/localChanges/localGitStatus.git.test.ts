// The local changes service's git status read against real git: how many
// files have uncommitted changes and how many commits no remote has yet,
// which the Checks tab shows as local merge readiness. Each case builds a
// temporary repository (a clone of a temporary "remote" when the case needs
// one) with a global config that is a temp file, so the user's own Git config
// is never read or written.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Project } from '@shared/contracts'
import type { LocalGitStatusResponse } from '@shared/contracts/localChanges'
import { runCommand } from '../providers/runCommand'
import { createLocalChangesService } from './localChangesService'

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
  root = await mkdtemp(join(tmpdir(), 'dbrowser-local-git-status-'))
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

async function write(dir: string, path: string, content: string): Promise<void> {
  const full = join(dir, path)
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, content)
}

/** A repository on `main` with one commit holding `files`. */
async function initRepo(name: string, files: Record<string, string>): Promise<string> {
  const dir = join(root, name)
  await mkdir(dir)
  git(dir, ['init', '-q', '-b', 'main'])
  for (const [path, content] of Object.entries(files)) await write(dir, path, content)
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'initial'])
  return dir
}

/** A clone of a fresh repository that accepts pushes, so `main` tracks `origin/main`. */
async function cloneRepo(files: Record<string, string>): Promise<string> {
  const origin = await initRepo('origin', files)
  git(origin, ['config', 'receive.denyCurrentBranch', 'ignore'])
  const dir = join(root, 'work')
  git(root, ['clone', '-q', origin, dir])
  return dir
}

async function commit(dir: string, path: string, content: string): Promise<void> {
  await write(dir, path, content)
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', `edit ${path}`])
}

async function status(dir: string): Promise<LocalGitStatusResponse> {
  return createLocalChangesService({
    runCommand,
    env: () => env,
    getProject: async (id) => (id === 'project-1' ? ({ id, workspaceRoot: dir } as Project) : null)
  }).status({ projectId: 'project-1' })
}

// Every case spawns 10 to 20 real git processes; at about 90ms a spawn on
// macOS one case takes 2 to 3s alone, so the 5s default times out under the
// full suite's parallel load.
const REAL_GIT_TIMEOUT_MS = 30_000

describe.runIf(hasGit())('local git status with git', { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it('reports a clean branch level with its upstream', async () => {
    const dir = await cloneRepo({ 'README.md': 'hello\n' })

    expect(await status(dir)).toMatchObject({
      ok: true,
      branch: 'main',
      upstream: 'origin/main',
      uncommittedFiles: 0,
      unpushedCommits: 0
    })
  })

  it('counts each file with uncommitted changes once: staged, unstaged, untracked', async () => {
    const dir = await cloneRepo({ 'a.ts': 'a\n', 'b.ts': 'b\n', 'c.ts': 'c\n' })
    await write(dir, 'a.ts', 'staged\n')
    git(dir, ['add', 'a.ts'])
    await write(dir, 'a.ts', 'staged then edited\n')
    await write(dir, 'b.ts', 'unstaged\n')
    git(dir, ['rm', '-q', 'c.ts'])
    await write(dir, 'new/one.ts', 'one\n')
    await write(dir, 'new/two.ts', 'two\n')
    await write(dir, '.gitignore', 'ignored.log\n')
    await write(dir, 'ignored.log', 'not counted\n')

    // a, b, c, new/one, new/two and .gitignore; ignored.log is not counted.
    expect(await status(dir)).toMatchObject({ ok: true, uncommittedFiles: 6 })
  })

  it('counts a staged rename as one file', async () => {
    const dir = await cloneRepo({ 'old.ts': 'same content\n' })
    git(dir, ['mv', 'old.ts', 'new.ts'])

    expect(await status(dir)).toMatchObject({ ok: true, uncommittedFiles: 1 })
  })

  it('counts commits ahead of the upstream as unpushed', async () => {
    const dir = await cloneRepo({ 'README.md': 'hello\n' })
    await commit(dir, 'one.ts', '1\n')
    await commit(dir, 'two.ts', '2\n')

    expect(await status(dir)).toMatchObject({
      ok: true,
      upstream: 'origin/main',
      uncommittedFiles: 0,
      unpushedCommits: 2
    })

    git(dir, ['push', '-q', 'origin', 'main'])
    expect(await status(dir)).toMatchObject({ ok: true, unpushedCommits: 0 })
  })

  it('counts commits no remote branch has when the branch was never pushed', async () => {
    const dir = await cloneRepo({ 'README.md': 'hello\n' })
    git(dir, ['checkout', '-q', '-b', 'feature'])
    await commit(dir, 'one.ts', '1\n')
    await commit(dir, 'two.ts', '2\n')
    await commit(dir, 'three.ts', '3\n')

    expect(await status(dir)).toMatchObject({
      ok: true,
      branch: 'feature',
      upstream: null,
      unpushedCommits: 3
    })
  })

  it('has no unpushed count when the repository has no remote', async () => {
    const dir = await initRepo('repo', { 'README.md': 'hello\n' })
    await write(dir, 'notes.md', 'draft\n')

    expect(await status(dir)).toMatchObject({
      ok: true,
      branch: 'main',
      upstream: null,
      uncommittedFiles: 1,
      unpushedCommits: null
    })
  })

  it('reports a detached HEAD as no branch', async () => {
    const dir = await cloneRepo({ 'README.md': 'hello\n' })
    git(dir, ['checkout', '-q', '--detach'])

    expect(await status(dir)).toMatchObject({
      ok: true,
      branch: null,
      upstream: null,
      unpushedCommits: 0
    })
  })

  it("counts only the project's own files when it sits inside a larger repository", async () => {
    const repo = await initRepo('mono', {
      'apps/web/index.ts': 'web\n',
      'apps/api/index.ts': 'api\n'
    })
    await write(repo, 'apps/web/index.ts', 'web edited\n')
    await write(repo, 'apps/api/index.ts', 'api edited\n')
    await write(repo, 'apps/api/new.ts', 'new\n')

    expect(await status(join(repo, 'apps/web'))).toMatchObject({ ok: true, uncommittedFiles: 1 })
  })

  it('reports a folder that is not a git repository', async () => {
    const dir = join(root, 'plain')
    await mkdir(dir)

    expect(await status(dir)).toMatchObject({ ok: false, error: { kind: 'not_a_repository' } })
  })

  it('reports an unknown project', async () => {
    const response = await createLocalChangesService({
      runCommand,
      env: () => env,
      getProject: async () => null
    }).status({ projectId: 'gone' })

    expect(response).toMatchObject({ ok: false, error: { kind: 'project_not_found' } })
  })
})
