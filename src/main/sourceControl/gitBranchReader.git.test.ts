// The branch reader against real git, in temporary repositories with a global
// config that is a temp file, so the user's own Git config is never read.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CommandTimeoutError, runCommand } from '../providers/runCommand'
import { createGitBranchReader } from './gitBranchReader'
import { REAL_GIT_TIMEOUT_MS } from '../git/realGit.testing'

let root: string
let env: NodeJS.ProcessEnv

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-branch-reader-'))
  const configPath = join(root, 'global.gitconfig')
  await writeFile(configPath, '[init]\n\tdefaultBranch = main\n')
  const base: NodeJS.ProcessEnv = { ...process.env }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete base[key]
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

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
}

async function repoWithCommit(): Promise<string> {
  const dir = join(root, 'repo')
  await mkdir(dir)
  git(dir, ['init', '-q', '-b', 'main'])
  await writeFile(join(dir, 'README.md'), 'hello\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'first'])
  return dir
}

describe.skipIf(!hasGit())('createGitBranchReader', { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  const reader = (): ReturnType<typeof createGitBranchReader> =>
    createGitBranchReader({ runCommand, env: () => env })

  it('reads the checked-out branch and its commit', async () => {
    const dir = await repoWithCommit()
    git(dir, ['checkout', '-q', '-b', 'feat/header'])
    await expect(reader().read(dir)).resolves.toEqual({
      kind: 'branch',
      name: 'feat/header',
      headSha: git(dir, ['rev-parse', 'HEAD'])
    })
  })

  it('reads an unborn branch with no commit', async () => {
    const dir = join(root, 'empty')
    await mkdir(dir)
    git(dir, ['init', '-q', '-b', 'main'])
    await expect(reader().read(dir)).resolves.toEqual({
      kind: 'branch',
      name: 'main',
      headSha: null
    })
  })

  it('reads a detached HEAD', async () => {
    const dir = await repoWithCommit()
    git(dir, ['checkout', '-q', '--detach'])
    await expect(reader().read(dir)).resolves.toEqual({ kind: 'detached' })
  })

  it('reads a folder that is not a repository', async () => {
    const dir = join(root, 'plain')
    await mkdir(dir)
    await expect(reader().read(dir)).resolves.toEqual({ kind: 'not_a_repository' })
  })
})

describe('createGitBranchReader without git', () => {
  it('answers git_unavailable when git is missing, and timeout when it hangs', async () => {
    const missing = createGitBranchReader({
      runCommand: async () => {
        throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
      },
      env: () => ({})
    })
    await expect(missing.read('/x')).resolves.toMatchObject({ kind: 'git_unavailable' })
    const slow = createGitBranchReader({
      runCommand: async () => {
        throw new CommandTimeoutError('git', 5000)
      },
      env: () => ({})
    })
    await expect(slow.read('/x')).resolves.toMatchObject({ kind: 'timeout' })
  })
})
