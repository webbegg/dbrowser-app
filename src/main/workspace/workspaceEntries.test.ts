// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Ported from the upstream workspace entries browse tests, run against a temp
// dir; the platform and home directory are injected.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  WorkspaceEntriesCurrentProjectRequiredError,
  WorkspaceEntriesReadDirectoryError,
  WorkspaceEntriesWindowsPathUnsupportedError,
  browseWorkspaceEntries
} from './workspaceEntries'

let cwd: string

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'dbrowser-workspace-browse-'))
})

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true })
})

async function writeTextFile(root: string, relativePath: string, contents: string): Promise<void> {
  const filePath = join(root, relativePath)
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, contents)
}

describe('browseWorkspaceEntries', () => {
  it('returns matching directories and excludes files', async () => {
    await writeTextFile(cwd, 'alphabet.txt', 'ignore me')
    await writeTextFile(cwd, 'alpha/index.ts', 'export {};\n')
    await writeTextFile(cwd, 'alpine/index.ts', 'export {};\n')

    const result = await browseWorkspaceEntries({ partialPath: join(cwd, 'alp') })

    expect(result).toEqual({
      parentPath: cwd,
      entries: [
        { name: 'alpha', fullPath: join(cwd, 'alpha') },
        { name: 'alpine', fullPath: join(cwd, 'alpine') }
      ]
    })
  })

  it('shows dot directories in directory mode and hidden-prefix mode', async () => {
    await writeTextFile(cwd, '.config/settings.json', '{}')
    await writeTextFile(cwd, 'config/settings.json', '{}')
    const cwdWithSeparator = `${cwd}${sep}`

    const directoryResult = await browseWorkspaceEntries({ partialPath: cwdWithSeparator })
    const hiddenPrefixResult = await browseWorkspaceEntries({
      partialPath: `${cwdWithSeparator}.c`
    })

    expect(directoryResult.entries.map((entry) => entry.name)).toEqual(['.config', 'config'])
    expect(hiddenPrefixResult).toEqual({
      parentPath: cwd,
      entries: [{ name: '.config', fullPath: join(cwd, '.config') }]
    })
  })

  it('hides dot directories while a visible prefix is typed', async () => {
    await writeTextFile(cwd, '.cache/x', '')
    await writeTextFile(cwd, 'cache/x', '')

    const result = await browseWorkspaceEntries({ partialPath: join(cwd, 'c') })

    expect(result.entries.map((entry) => entry.name)).toEqual(['cache'])
  })

  it('expands the home directory', async () => {
    await writeTextFile(cwd, 'projects/app/x', '')

    const result = await browseWorkspaceEntries(
      { partialPath: '~/projects/' },
      { homeDirectory: cwd }
    )
    const home = await browseWorkspaceEntries({ partialPath: '~' }, { homeDirectory: cwd })

    expect(result).toEqual({
      parentPath: join(cwd, 'projects'),
      entries: [{ name: 'app', fullPath: join(cwd, 'projects', 'app') }]
    })
    expect(home.parentPath).toBe(cwd)
    expect(home.entries.map((entry) => entry.name)).toEqual(['projects'])
  })

  it('supports relative paths when cwd is provided', async () => {
    await writeTextFile(cwd, 'packages/pkg.json', '{}')

    const result = await browseWorkspaceEntries({ cwd, partialPath: './pack' })

    expect(result).toEqual({
      parentPath: cwd,
      entries: [{ name: 'packages', fullPath: join(cwd, 'packages') }]
    })
  })

  it('rejects relative paths without cwd', async () => {
    const error = await browseWorkspaceEntries({ partialPath: './src' }).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceEntriesCurrentProjectRequiredError)
    expect(error.message).toBe(
      "A current project is required to browse relative workspace path './src'."
    )
  })

  it('rejects windows paths on other platforms', async () => {
    const error = await browseWorkspaceEntries(
      { partialPath: 'C:\\Users\\' },
      { platform: 'darwin' }
    ).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceEntriesWindowsPathUnsupportedError)
    expect(error.message).toBe(
      "Windows-style workspace path 'C:\\Users\\' is not supported on 'darwin'."
    )
  })

  it('returns an empty listing when the OS denies directory access', async () => {
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })

    const result = await browseWorkspaceEntries(
      { partialPath: `${cwd}${sep}` },
      {
        readdir: async () => {
          throw denied
        }
      }
    )

    expect(result).toEqual({ parentPath: cwd, entries: [] })
  })

  it('fails for a directory that does not exist', async () => {
    const error = await browseWorkspaceEntries({
      partialPath: `${join(cwd, 'missing')}${sep}`
    }).catch((cause) => cause)

    expect(error).toBeInstanceOf(WorkspaceEntriesReadDirectoryError)
    expect(error.parentPath).toBe(join(cwd, 'missing'))
  })
})
