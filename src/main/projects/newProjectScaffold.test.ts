// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// The named-project cases of the upstream managed-folder tests, run against a
// temp parent folder with a real `git` whose global config is a temp file, so
// the user's own Git config is never read or written.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { CommandOutput, RunCommand } from '../providers/runCommand'
import {
  describeCommitFailure,
  newProjectFolderCandidate,
  scaffoldNewProject
} from './newProjectScaffold'

let root: string
let parent: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-new-project-'))
  parent = join(root, 'projects')
  await mkdir(parent)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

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

const TEST_IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@test.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@test.com'
}

/** An environment whose only Git config is `globalConfig` (no system config, temp HOME). */
async function isolatedGitEnv(
  globalConfig: string,
  extra: NodeJS.ProcessEnv = {}
): Promise<NodeJS.ProcessEnv> {
  const configPath = join(root, 'global.gitconfig')
  await writeFile(configPath, globalConfig)
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of IDENTITY_KEYS) delete env[key]
  return {
    ...env,
    HOME: root,
    GIT_CONFIG_GLOBAL: configPath,
    GIT_CONFIG_NOSYSTEM: '1',
    ...extra
  }
}

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
}

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

describe('newProjectFolderCandidate', () => {
  it('uses the slug first, then numbered suffixes', () => {
    expect(newProjectFolderCandidate('pinball-stats', 1)).toBe('pinball-stats')
    expect(newProjectFolderCandidate('pinball-stats', 2)).toBe('pinball-stats-2')
    expect(newProjectFolderCandidate('pinball-stats', 3)).toBe('pinball-stats-3')
  })
})

describe('describeCommitFailure', () => {
  it('explains a missing identity and otherwise keeps the last stderr line', () => {
    expect(describeCommitFailure('*** Please tell me who you are.\n\nRun\n')).toContain(
      'no name or email'
    )
    expect(describeCommitFailure('hint: x\nerror: gpg failed to sign the data\n')).toBe(
      'error: gpg failed to sign the data'
    )
    expect(describeCommitFailure('')).toBe('Git could not make the first commit.')
  })
})

describe.runIf(hasGit())('scaffoldNewProject with git', () => {
  it('starts a committed repository on main, and suffixes a taken name', async () => {
    const env = await isolatedGitEnv('', TEST_IDENTITY)

    const first = await scaffoldNewProject({
      parentDirectory: parent,
      name: 'Pinball Stats',
      env: () => env
    })
    const second = await scaffoldNewProject({
      parentDirectory: parent,
      name: 'pinball stats',
      env: () => env
    })

    expect(first).toEqual({ workspaceRoot: join(parent, 'pinball-stats'), warning: null })
    expect(second.workspaceRoot).toBe(join(parent, 'pinball-stats-2'))
    expect(await readFile(join(first.workspaceRoot, 'README.md'), 'utf8')).toBe('# Pinball Stats\n')
    expect(git(first.workspaceRoot, ['log', '--format=%s'], env)).toBe('Initial commit')
    expect(git(first.workspaceRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], env)).toBe('main')
    expect(git(first.workspaceRoot, ['status', '--porcelain'], env)).toBe('')
  })

  it("uses the user's init.defaultBranch", async () => {
    const env = await isolatedGitEnv('[init]\n\tdefaultBranch = trunk\n', TEST_IDENTITY)

    const result = await scaffoldNewProject({
      parentDirectory: parent,
      name: 'Trunk',
      env: () => env
    })

    expect(git(result.workspaceRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], env)).toBe('trunk')
  })

  it('skips a name taken by a file', async () => {
    const env = await isolatedGitEnv('', TEST_IDENTITY)
    await writeFile(join(parent, 'notes'), 'x')

    const result = await scaffoldNewProject({
      parentDirectory: parent,
      name: 'Notes',
      env: () => env
    })

    expect(result.workspaceRoot).toBe(join(parent, 'notes-2'))
  })

  it('keeps the project and reports why when Git cannot commit', async () => {
    // No identity anywhere, and Git may not guess one from the host name.
    const env = await isolatedGitEnv('[user]\n\tuseConfigOnly = true\n')

    const result = await scaffoldNewProject({
      parentDirectory: parent,
      name: 'No Identity',
      env: () => env
    })

    expect(result.warning).toEqual({
      kind: 'commit-failed',
      message: expect.stringContaining('no name or email')
    })
    expect(await exists(join(result.workspaceRoot, 'README.md'))).toBe(true)
    expect(await exists(join(result.workspaceRoot, '.git'))).toBe(true)
  })
})

function fakeRunner(respond: (args: readonly string[]) => CommandOutput | Error): {
  run: RunCommand
  calls: Array<{ command: string; args: readonly string[]; env?: NodeJS.ProcessEnv }>
} {
  const calls: Array<{ command: string; args: readonly string[]; env?: NodeJS.ProcessEnv }> = []
  const run: RunCommand = async (command, args, options) => {
    calls.push({ command, args, ...(options.env ? { env: options.env } : {}) })
    const response = respond(args)
    if (response instanceof Error) throw response
    return response
  }
  return { run, calls }
}

const ok = (stdout = ''): CommandOutput => ({ code: 0, stdout, stderr: '' })

describe('scaffoldNewProject with an injected runner', () => {
  it('creates the folder and README without a repository when git is missing', async () => {
    const enoent = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
    const { run } = fakeRunner(() => enoent)

    const result = await scaffoldNewProject({
      parentDirectory: parent,
      name: 'Offline',
      runCommand: run
    })

    expect(result).toEqual({
      workspaceRoot: join(parent, 'offline'),
      warning: { kind: 'git-missing', message: expect.stringContaining('Git') }
    })
    expect(await readFile(join(result.workspaceRoot, 'README.md'), 'utf8')).toBe('# Offline\n')
    expect(await exists(join(result.workspaceRoot, '.git'))).toBe(false)
  })

  it('runs git with arguments, no prompts, and the configured default branch', async () => {
    const { run, calls } = fakeRunner((args) => (args[0] === 'config' ? ok('develop\n') : ok()))

    await scaffoldNewProject({
      parentDirectory: parent,
      name: 'Args',
      runCommand: run,
      env: () => ({ PATH: '/repaired/bin' })
    })

    expect(calls.map((call) => [call.command, ...call.args])).toEqual([
      ['git', 'config', '--get', 'init.defaultBranch'],
      ['git', 'init', '--initial-branch=develop'],
      ['git', 'add', '--force', '--', 'README.md'],
      ['git', 'commit', '--message', 'Initial commit']
    ])
    for (const call of calls) {
      expect(call.env).toEqual({ PATH: '/repaired/bin', GIT_TERMINAL_PROMPT: '0' })
    }
  })

  it('removes the folder and rejects when git init fails', async () => {
    const { run } = fakeRunner((args) =>
      args[0] === 'config'
        ? { code: 1, stdout: '', stderr: '' }
        : args[0] === 'init'
          ? { code: 128, stdout: '', stderr: 'fatal: cannot init\n' }
          : ok()
    )

    await expect(
      scaffoldNewProject({ parentDirectory: parent, name: 'Broken', runCommand: run })
    ).rejects.toThrow('fatal: cannot init')
    expect(await readdir(parent)).toEqual([])
  })

  it('rejects when the parent folder does not exist', async () => {
    const { run } = fakeRunner(() => ok())

    await expect(
      scaffoldNewProject({ parentDirectory: join(root, 'missing'), name: 'X', runCommand: run })
    ).rejects.toThrow()
    expect(await exists(join(root, 'missing'))).toBe(false)
  })
})
