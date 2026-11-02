/**
 * Clones a local bare repository with the real `git` binary and the real
 * spawn runner. No network: the remote is a path in a temp directory, and
 * Git only reads a temp global config (temp HOME, no system config).
 */
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { spawnGitClone } from './gitCloneRunner'
import { createProjectCloneTracker } from './projectCloneTracker'
import { REAL_GIT_TIMEOUT_MS } from '../../git/realGit.testing'

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe.runIf(hasGit())(
  'git clone of a local bare repository',
  { timeout: REAL_GIT_TIMEOUT_MS },
  () => {
    let root: string
    let env: NodeJS.ProcessEnv
    let remote: string

    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), 'dbrowser-clone-git-'))
      const configPath = join(root, 'global.gitconfig')
      await writeFile(configPath, '[init]\n\tdefaultBranch = main\n')
      env = {
        ...process.env,
        HOME: root,
        GIT_CONFIG_GLOBAL: configPath,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@test.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@test.com'
      }
      const git = (cwd: string, args: string[]): void => {
        execFileSync('git', args, { cwd, env, stdio: 'ignore' })
      }
      remote = join(root, 'remote', 'sample.git')
      await mkdir(remote, { recursive: true })
      git(remote, ['init', '--bare'])
      const work = join(root, 'work')
      await mkdir(work)
      git(work, ['init'])
      await writeFile(join(work, 'README.md'), '# sample\n')
      git(work, ['add', 'README.md'])
      git(work, ['commit', '-m', 'Initial commit'])
      git(work, ['push', remote, 'HEAD:main'])
      await mkdir(join(root, 'projects'))
    })

    afterAll(async () => {
      await rm(root, { recursive: true, force: true })
    })

    it('clones into <parent>/<repo> and adds the project', async () => {
      const addProject = vi.fn(async (workspaceRoot: string) => ({
        created: true,
        project: {
          id: 'project-1',
          title: 'sample',
          workspaceRoot,
          createdAt: '2026-10-14T12:00:00.000Z',
          lastOpenedAt: '2026-10-14T12:00:00.000Z'
        }
      }))
      const clones = createProjectCloneTracker({
        addProject,
        runGitClone: spawnGitClone,
        gitEnv: () => env,
        homeDirectory: root,
        progressThrottleMs: 0
      })

      const snapshot = await clones.start({ remoteUrl: remote, parentPath: '~/projects' })
      await clones.whenSettled(snapshot.cloneId)

      const destination = join(root, 'projects', 'sample')
      expect(clones.list()[0]).toMatchObject({
        phase: 'done',
        destinationPath: destination,
        projectId: 'project-1',
        error: null
      })
      expect(addProject).toHaveBeenCalledWith(destination)
      expect(await readFile(join(destination, 'README.md'), 'utf8')).toBe('# sample\n')
    })

    it('reports git’s own error for a repository that does not exist', async () => {
      const clones = createProjectCloneTracker({
        addProject: vi.fn(),
        runGitClone: spawnGitClone,
        gitEnv: () => env,
        homeDirectory: root,
        progressThrottleMs: 0
      })

      const snapshot = await clones.start({
        remoteUrl: join(root, 'remote', 'missing.git'),
        parentPath: join(root, 'projects')
      })
      await clones.whenSettled(snapshot.cloneId)

      const failed = clones.list()[0]
      expect(failed?.phase).toBe('failed')
      expect(failed?.error).toMatch(
        /does not exist|does not appear to be a git repository|not found/i
      )
    })
  }
)
