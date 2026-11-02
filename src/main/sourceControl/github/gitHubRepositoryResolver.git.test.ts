/**
 * Resolves the GitHub repository of real temp checkouts with the real `git`
 * binary. No network: remotes are only configured, never fetched, and Git
 * reads a temp global config (temp HOME, no system config).
 */
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { runCommand, type RunCommand } from '../../providers/runCommand'
import { createGitHubRepositoryResolver } from './gitHubRepositoryResolver'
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
  'GitHub repository resolution over real checkouts',
  { timeout: REAL_GIT_TIMEOUT_MS },
  () => {
    let root: string
    let env: NodeJS.ProcessEnv
    const git = (cwd: string, args: string[]): void => {
      execFileSync('git', args, { cwd, env, stdio: 'ignore' })
    }

    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), 'dbrowser-remotes-git-'))
      const configPath = join(root, 'global.gitconfig')
      await writeFile(configPath, '[init]\n\tdefaultBranch = main\n')
      env = {
        ...process.env,
        HOME: root,
        GIT_CONFIG_GLOBAL: configPath,
        GIT_CONFIG_NOSYSTEM: '1'
      }
      const fork = join(root, 'fork')
      await mkdir(fork)
      git(fork, ['init'])
      git(fork, ['remote', 'add', 'origin', 'https://user:ghp_secret@github.com/me/web.git'])
      git(fork, ['remote', 'add', 'upstream', 'git@github.com:Acme/Web.git'])

      const gitlab = join(root, 'gitlab')
      await mkdir(gitlab)
      git(gitlab, ['init'])
      git(gitlab, ['remote', 'add', 'origin', 'git@gitlab.com:acme/web.git'])

      const noRemote = join(root, 'no-remote')
      await mkdir(noRemote)
      git(noRemote, ['init'])

      await mkdir(join(root, 'plain'))
    })

    afterAll(async () => {
      await rm(root, { recursive: true, force: true })
    })

    const resolver = (
      run: RunCommand = runCommand
    ): ReturnType<typeof createGitHubRepositoryResolver> =>
      createGitHubRepositoryResolver({ runCommand: run, env: () => env })

    it('prefers upstream over origin in a fork', async () => {
      await expect(resolver().resolve(join(root, 'fork'))).resolves.toEqual({
        remoteName: 'upstream',
        host: 'github.com',
        owner: 'Acme',
        name: 'Web',
        repository: 'Acme/Web'
      })
    })

    it('skips non-GitHub remotes, checkouts without a remote, and plain folders', async () => {
      const instance = resolver()
      await expect(instance.resolve(join(root, 'gitlab'))).resolves.toBeNull()
      await expect(instance.resolve(join(root, 'no-remote'))).resolves.toBeNull()
      await expect(instance.resolve(join(root, 'plain'))).resolves.toBeNull()
      await expect(instance.resolve(join(root, 'missing'))).resolves.toBeNull()
    })

    it('runs git without a prompt or a translated message, and caches the answer', async () => {
      const run = vi.fn<RunCommand>((command, args, options) => runCommand(command, args, options))
      const instance = resolver(run)
      await instance.resolve(join(root, 'fork'))
      await instance.resolve(join(root, 'fork'))
      expect(run).toHaveBeenCalledTimes(1)
      const [command, args, options] = run.mock.calls[0]!
      expect(command).toBe('git')
      expect(args).toEqual(['-C', join(root, 'fork'), 'remote', '-v'])
      expect(options.env?.GIT_TERMINAL_PROMPT).toBe('0')
      expect(options.env?.LC_ALL).toBe('C')
      expect(options.timeoutMs).toBeGreaterThan(0)
      await instance.resolve(join(root, 'fork'), { refresh: true })
      expect(run).toHaveBeenCalledTimes(2)
    })
  }
)
