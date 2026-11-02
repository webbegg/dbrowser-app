// The project files service's All files reads against real git and a real
// disk: the project's file list, and one file's contents confined to the
// project's folder. Each case builds a temporary repository with a global
// config that is a temp file, so the user's own Git config is never read.
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Project } from '@shared/contracts'
import { MAX_PROJECT_FILE_BYTES, type ProjectFileResponse } from '@shared/contracts/projectFiles'
import { runCommand } from '../providers/runCommand'
import { createProjectFilesService } from './projectFilesService'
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
  root = await mkdtemp(join(tmpdir(), 'dbrowser-project-files-'))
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
async function initRepo(name: string, files: Record<string, string | Buffer>): Promise<string> {
  const dir = join(root, name)
  await mkdir(dir)
  git(dir, ['init', '-q', '-b', 'main'])
  for (const [path, content] of Object.entries(files)) await write(dir, path, content)
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'initial'])
  return dir
}

function service(dir: string): ReturnType<typeof createProjectFilesService> {
  return createProjectFilesService({
    runCommand,
    env: () => env,
    getProject: async (id) => (id === 'project-1' ? ({ id, workspaceRoot: dir } as Project) : null)
  })
}

function read(dir: string, path: string): Promise<ProjectFileResponse> {
  return service(dir).readFile({ projectId: 'project-1', path })
}

describe.runIf(hasGit())('project file list with git', { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it('lists tracked and untracked files, sorted, without ignored or deleted ones', async () => {
    const dir = await initRepo('repo', {
      '.gitignore': 'dist/\n*.log\n',
      'src/app.ts': 'app\n',
      'README.md': 'hello\n',
      'gone.txt': 'bye\n'
    })
    await write(dir, 'src/new.ts', 'new\n')
    await write(dir, 'dist/bundle.js', 'ignored\n')
    await write(dir, 'debug.log', 'ignored\n')
    await rm(join(dir, 'gone.txt'))

    const response = await service(dir).files({ projectId: 'project-1' })

    expect(response).toMatchObject({
      ok: true,
      files: ['.gitignore', 'README.md', 'src/app.ts', 'src/new.ts'],
      truncated: false
    })
  })

  it('lists only the files under a project that is a folder of a larger repository', async () => {
    const dir = await initRepo('repo', { 'apps/web/index.ts': 'web\n', 'apps/api/index.ts': 'x\n' })
    await write(dir, 'apps/web/extra.ts', 'extra\n')

    const response = await service(join(dir, 'apps/web')).files({ projectId: 'project-1' })

    expect(response).toMatchObject({ ok: true, files: ['extra.ts', 'index.ts'] })
  })

  it('reports a folder that is not a git repository', async () => {
    const dir = join(root, 'plain')
    await mkdir(dir)

    const response = await service(dir).files({ projectId: 'project-1' })

    expect(response).toEqual({
      ok: false,
      error: { kind: 'not_a_repository', message: expect.any(String) }
    })
  })

  it('reports an unknown project', async () => {
    const response = await service(root).files({ projectId: 'project-2' })

    expect(response).toEqual({
      ok: false,
      error: { kind: 'project_not_found', message: expect.any(String) }
    })
  })
})

describe('project file read', () => {
  /** A project folder beside a secret file that sits outside it. */
  async function project(): Promise<string> {
    const dir = join(root, 'project')
    await write(dir, 'src/app.ts', 'export const app = 1\n')
    await write(root, 'secret.txt', 'outside\n')
    return dir
  }

  function refused(response: ProjectFileResponse): void {
    expect(response).toEqual({
      ok: false,
      error: { kind: 'outside_workspace', message: expect.any(String) }
    })
  }

  it('reads a text file inside the project', async () => {
    const dir = await project()

    const response = await read(dir, 'src/app.ts')

    expect(response).toEqual({
      ok: true,
      path: 'src/app.ts',
      size: 21,
      content: { kind: 'text', text: 'export const app = 1\n' },
      fetchedAt: expect.any(String)
    })
  })

  it('reads a file in a project that is not a git repository', async () => {
    const dir = await project()

    expect(await read(dir, 'src/app.ts')).toMatchObject({ ok: true })
  })

  it.each([
    ['a parent folder', '../secret.txt'],
    ['a parent folder further down the path', 'src/../../secret.txt'],
    ['a parent folder with backslashes', 'src\\..\\..\\secret.txt'],
    ['the parent folder itself', '..'],
    ['an absolute path', '/etc/hosts']
  ])('refuses a path through %s', async (_label, path) => {
    const dir = await project()

    refused(await read(dir, path))
  })

  it("refuses an absolute path, even to a file inside the project's parent", async () => {
    const dir = await project()

    refused(await read(dir, join(root, 'secret.txt')))
  })

  it('refuses the project folder itself', async () => {
    const dir = await project()

    expect(await read(dir, '.')).toEqual({
      ok: false,
      error: { kind: 'not_a_file', message: expect.any(String) }
    })
  })

  it.runIf(process.platform !== 'win32')(
    'refuses a named pipe without waiting for a writer',
    async () => {
      const dir = await project()
      execFileSync('mkfifo', [join(dir, 'pipe')])

      const response = await Promise.race([
        read(dir, 'pipe'),
        new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 2_000))
      ])

      expect(response).toEqual({
        ok: false,
        error: { kind: 'not_a_file', message: expect.any(String) }
      })
    }
  )

  it('does not reveal absolute paths when a read fails unexpectedly', async () => {
    const dir = await project()
    await mkdir(join(dir, 'src', 'blocked'))
    await write(dir, 'src/blocked/file.txt', 'x\n')
    await chmod(join(dir, 'src', 'blocked'), 0o000)

    try {
      const response = await read(dir, 'src/blocked/file.txt')

      expect(response.ok).toBe(false)
      if (!response.ok) expect(response.error.message).not.toContain(root)
    } finally {
      await chmod(join(dir, 'src', 'blocked'), 0o755)
    }
  })

  it('refuses a symbolic link to a file outside the project', async () => {
    const dir = await project()
    await symlink(join(root, 'secret.txt'), join(dir, 'link.txt'))

    refused(await read(dir, 'link.txt'))
  })

  it('refuses a relative symbolic link that climbs out of the project', async () => {
    const dir = await project()
    await symlink('../../secret.txt', join(dir, 'src/up.txt'))

    refused(await read(dir, 'src/up.txt'))
  })

  it('refuses a file under a symbolically linked folder outside the project', async () => {
    const dir = await project()
    await symlink(root, join(dir, 'outside'))

    refused(await read(dir, 'outside/secret.txt'))
  })

  it('follows a symbolic link that stays inside the project', async () => {
    const dir = await project()
    await symlink('src/app.ts', join(dir, 'alias.ts'))

    expect(await read(dir, 'alias.ts')).toMatchObject({
      ok: true,
      path: 'alias.ts',
      content: { kind: 'text', text: 'export const app = 1\n' }
    })
  })

  it('reads inside a project whose own folder is reached through a symbolic link', async () => {
    const dir = await project()
    const linked = join(root, 'linked-project')
    await symlink(dir, linked)

    expect(await read(linked, 'src/app.ts')).toMatchObject({ ok: true })
  })

  it('reports a missing file and a folder', async () => {
    const dir = await project()

    expect(await read(dir, 'nope.ts')).toEqual({
      ok: false,
      error: { kind: 'not_found', message: expect.any(String) }
    })
    expect(await read(dir, 'src')).toEqual({
      ok: false,
      error: { kind: 'not_a_file', message: expect.any(String) }
    })
  })

  it('shows a binary file as binary, without its bytes', async () => {
    const dir = await project()
    await write(dir, 'logo.png', Buffer.from([0x89, 0x50, 0x00, 0x01]))

    expect(await read(dir, 'logo.png')).toMatchObject({
      ok: true,
      size: 4,
      content: { kind: 'binary' }
    })
  })

  it('shows a file over the size limit as too large, without its contents', async () => {
    const dir = await project()
    await write(dir, 'big.txt', 'a'.repeat(MAX_PROJECT_FILE_BYTES + 1))

    expect(await read(dir, 'big.txt')).toMatchObject({
      ok: true,
      size: MAX_PROJECT_FILE_BYTES + 1,
      content: { kind: 'too_large', limit: MAX_PROJECT_FILE_BYTES }
    })
  })

  it('reports an unknown project', async () => {
    const response = await service(root).readFile({ projectId: 'project-2', path: 'a.ts' })

    expect(response).toEqual({
      ok: false,
      error: { kind: 'project_not_found', message: expect.any(String) }
    })
  })
})

describe('project files when the project lookup fails', () => {
  const failing = createProjectFilesService({
    runCommand,
    env: () => env,
    getProject: async () => {
      throw new Error('The project store could not be read.')
    }
  })

  it('answers the file list with a typed failure', async () => {
    expect(await failing.files({ projectId: 'project-1' })).toEqual({
      ok: false,
      error: { kind: 'failed', message: 'The project store could not be read.' }
    })
  })

  it('answers a file read with a typed failure', async () => {
    expect(await failing.readFile({ projectId: 'project-1', path: 'a.ts' })).toEqual({
      ok: false,
      error: { kind: 'failed', message: 'The project store could not be read.' }
    })
  })
})
