// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Ported from the upstream workspace path tests (normalizeWorkspaceRoot), run
// against a temp dir instead of the Effect file system layer.
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  WorkspaceRootNotDirectoryError,
  WorkspaceRootNotExistsError,
  WorkspaceRootStatFailedError,
  expandHomePath,
  normalizeWorkspaceRoot,
  type WorkspacePathsFileSystem
} from './workspacePaths'

let cwd: string

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'dbrowser-workspace-paths-'))
})

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true })
})

function errnoError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code })
}

describe('expandHomePath', () => {
  it('expands a leading tilde only', () => {
    expect(expandHomePath('~', '/home/me')).toBe('/home/me')
    expect(expandHomePath('~/code', '/home/me')).toBe('/home/me/code')
    expect(expandHomePath('~\\code', '/home/me')).toBe(join('/home/me', 'code'))
    expect(expandHomePath('/abs/~/x', '/home/me')).toBe('/abs/~/x')
    expect(expandHomePath('~other/x', '/home/me')).toBe('~other/x')
    expect(expandHomePath('', '/home/me')).toBe('')
  })
})

describe('normalizeWorkspaceRoot', () => {
  it('resolves an existing directory', async () => {
    await expect(normalizeWorkspaceRoot(cwd)).resolves.toBe(cwd)
  })

  it('expands the home directory and trims the input', async () => {
    await expect(normalizeWorkspaceRoot('  ~/  ', { homeDirectory: cwd })).resolves.toBe(cwd)
  })

  it('rejects missing directories', async () => {
    const error = await normalizeWorkspaceRoot(join(cwd, 'missing')).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceRootNotExistsError)
    expect(error.message).toContain('Workspace root does not exist:')
  })

  it('creates missing directories when createIfMissing is enabled', async () => {
    const missingPath = join(cwd, 'nested', 'new-project')

    const resolved = await normalizeWorkspaceRoot(missingPath, { createIfMissing: true })

    expect(resolved).toBe(missingPath)
    expect((await stat(resolved)).isDirectory()).toBe(true)
  })

  it('rejects file paths', async () => {
    const filePath = join(cwd, 'README.md')
    await writeFile(filePath, '# hi\n')

    const error = await normalizeWorkspaceRoot(filePath).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceRootNotDirectoryError)
    expect(error.message).toContain('Workspace root is not a directory:')
  })

  it('does not create anything over an existing file', async () => {
    const filePath = join(cwd, 'notes')
    await writeFile(filePath, 'x')

    await expect(
      normalizeWorkspaceRoot(filePath, { createIfMissing: true })
    ).rejects.toBeInstanceOf(WorkspaceRootNotDirectoryError)
  })

  it('preserves non-NotFound stat failures while validating the root', async () => {
    const fs: WorkspacePathsFileSystem = {
      stat: async () => {
        throw errnoError('EACCES')
      },
      mkdir: async () => undefined
    }
    const workspaceRoot = ' ./permission-denied '

    const error = await normalizeWorkspaceRoot(workspaceRoot, { fs }).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceRootStatFailedError)
    expect(error).toMatchObject({
      workspaceRoot,
      normalizedWorkspaceRoot: resolve(workspaceRoot.trim()),
      phase: 'validate-existing'
    })
  })

  it('preserves stat failures while verifying a newly created root', async () => {
    let statCalls = 0
    const fs: WorkspacePathsFileSystem = {
      stat: async () => {
        statCalls += 1
        throw errnoError(statCalls === 1 ? 'ENOENT' : 'EACCES')
      },
      mkdir: async () => undefined
    }
    const workspaceRoot = ' ./created-then-unreadable '

    const error = await normalizeWorkspaceRoot(workspaceRoot, { createIfMissing: true, fs }).catch(
      (cause) => cause
    )

    expect(error).toBeInstanceOf(WorkspaceRootStatFailedError)
    expect(error).toMatchObject({
      workspaceRoot,
      normalizedWorkspaceRoot: resolve(workspaceRoot.trim()),
      phase: 'verify-created'
    })
  })
})
