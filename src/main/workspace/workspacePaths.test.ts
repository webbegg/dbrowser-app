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

  it('never creates a missing directory', async () => {
    const missingPath = join(cwd, 'nested', 'new-project')

    await expect(normalizeWorkspaceRoot(missingPath)).rejects.toBeInstanceOf(
      WorkspaceRootNotExistsError
    )
    await expect(stat(join(cwd, 'nested'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects file paths', async () => {
    const filePath = join(cwd, 'README.md')
    await writeFile(filePath, '# hi\n')

    const error = await normalizeWorkspaceRoot(filePath).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceRootNotDirectoryError)
    expect(error.message).toContain('Workspace root is not a directory:')
  })

  it('preserves non-NotFound stat failures while validating the root', async () => {
    const fs: WorkspacePathsFileSystem = {
      stat: async () => {
        throw errnoError('EACCES')
      }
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
})
