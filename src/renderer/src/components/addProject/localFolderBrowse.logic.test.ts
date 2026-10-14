import { describe, expect, it } from 'vitest'

import {
  BROWSE_UP_VALUE,
  browseEntryValue,
  checkAddProjectPath,
  getAddProjectInitialQuery,
  getBrowseSubmitState,
  getFileManagerInitialPath,
  resolveAddProjectPath,
  resolveBrowseHighlightedRow,
  resolveLocalFolderKeyAction
} from './localFolderBrowse.logic'

const downloads = { name: 'Downloads', fullPath: '/Users/me/Downloads' }

describe('getAddProjectInitialQuery', () => {
  it('starts in the home directory unless a base directory is set', () => {
    expect(getAddProjectInitialQuery()).toBe('~/')
    expect(getAddProjectInitialQuery('  ')).toBe('~/')
    expect(getAddProjectInitialQuery('~/projects')).toBe('~/projects/')
  })
})

describe('resolveAddProjectPath', () => {
  it('uses the listed directory for a path that ends with a separator', () => {
    expect(
      resolveAddProjectPath({ query: '~/', browseParentPath: '/Users/me', exactEntry: null })
    ).toBe('/Users/me')
    expect(
      resolveAddProjectPath({ query: ' ~/new/ ', browseParentPath: null, exactEntry: null })
    ).toBe('~/new/')
  })

  it('uses an exactly matching entry, else the typed path', () => {
    expect(
      resolveAddProjectPath({
        query: '~/Downloads',
        browseParentPath: '/Users/me',
        exactEntry: downloads
      })
    ).toBe('/Users/me/Downloads')
    expect(
      resolveAddProjectPath({ query: '~/Down', browseParentPath: '/Users/me', exactEntry: null })
    ).toBe('~/Down')
  })
})

describe('getBrowseSubmitState', () => {
  const base = {
    isBrowsing: true,
    relativePathNeedsActiveProject: false,
    isBrowsePending: false,
    query: '~/projects/',
    highlightedRowKind: null,
    hasBrowseResult: true,
    hasExactEntry: false,
    isMac: true
  } as const

  it('adds the listed folder with the modifier and has nothing to open without rows', () => {
    expect(getBrowseSubmitState(base)).toEqual({
      canSubmitBrowsePath: true,
      willCreateProjectPath: false,
      submitActionLabel: 'Add',
      addShortcutLabel: '\u2318 Enter',
      footerActionLabel: undefined,
      footerAddLabel: 'Add as project'
    })
  })

  it('offers to create a folder that does not exist', () => {
    expect(getBrowseSubmitState({ ...base, hasBrowseResult: false })).toMatchObject({
      willCreateProjectPath: true,
      submitActionLabel: 'Create & Add',
      footerAddLabel: 'Create & add as project'
    })
    expect(getBrowseSubmitState({ ...base, query: '~/projects/new-app' })).toMatchObject({
      willCreateProjectPath: true,
      submitActionLabel: 'Create & Add'
    })
    expect(
      getBrowseSubmitState({ ...base, query: '~/projects/app', hasExactEntry: true })
    ).toMatchObject({ willCreateProjectPath: false, submitActionLabel: 'Add' })
  })

  it('adds the highlighted folder, not a new one, while typing a leaf', () => {
    expect(
      getBrowseSubmitState({ ...base, query: '~/projects/dbap', highlightedRowKind: 'folder' })
    ).toMatchObject({ willCreateProjectPath: false, submitActionLabel: 'Add' })
    // With a trailing separator the listed directory itself is added.
    expect(
      getBrowseSubmitState({ ...base, highlightedRowKind: 'folder', hasBrowseResult: false })
    ).toMatchObject({ willCreateProjectPath: true })
  })

  it('does not claim to create while the listing loads', () => {
    expect(
      getBrowseSubmitState({ ...base, hasBrowseResult: false, isBrowsePending: true })
    ).toMatchObject({ willCreateProjectPath: false })
  })

  it('opens a highlighted row with Enter and labels the modifier per platform', () => {
    expect(getBrowseSubmitState({ ...base, highlightedRowKind: 'folder' })).toMatchObject({
      addShortcutLabel: '\u2318 Enter',
      footerActionLabel: 'Open'
    })
    expect(getBrowseSubmitState({ ...base, highlightedRowKind: 'up' })).toMatchObject({
      footerActionLabel: 'Open'
    })
    expect(
      getBrowseSubmitState({ ...base, highlightedRowKind: 'folder', isMac: false })
    ).toMatchObject({ addShortcutLabel: 'Ctrl Enter' })
  })

  it('cannot submit a relative path without an active project', () => {
    expect(getBrowseSubmitState({ ...base, relativePathNeedsActiveProject: true })).toMatchObject({
      canSubmitBrowsePath: false,
      willCreateProjectPath: false,
      footerActionLabel: undefined,
      footerAddLabel: undefined
    })
  })

  it('selects outside browse mode', () => {
    expect(getBrowseSubmitState({ ...base, isBrowsing: false })).toMatchObject({
      canSubmitBrowsePath: false,
      footerActionLabel: 'Select',
      footerAddLabel: undefined
    })
  })
})

describe('resolveBrowseHighlightedRow', () => {
  const app = { name: 'app', fullPath: '/p/app' }
  const api = { name: 'api', fullPath: '/p/api' }

  it('defaults to the first folder row, never the parent entry', () => {
    expect(
      resolveBrowseHighlightedRow({
        entries: [app, api],
        showsParentEntry: true,
        highlightedValue: null
      })
    ).toEqual({ kind: 'folder', entry: app })
    expect(
      resolveBrowseHighlightedRow({ entries: [], showsParentEntry: true, highlightedValue: null })
    ).toBeNull()
  })

  it('follows a highlight that is still listed and drops a stale one', () => {
    const input = { entries: [app, api], showsParentEntry: true }
    expect(
      resolveBrowseHighlightedRow({ ...input, highlightedValue: browseEntryValue(api) })
    ).toEqual({ kind: 'folder', entry: api })
    expect(resolveBrowseHighlightedRow({ ...input, highlightedValue: BROWSE_UP_VALUE })).toEqual({
      kind: 'up'
    })
    expect(resolveBrowseHighlightedRow({ ...input, highlightedValue: 'browse:/p/gone' })).toEqual({
      kind: 'folder',
      entry: app
    })
    expect(
      resolveBrowseHighlightedRow({
        entries: [app],
        showsParentEntry: false,
        highlightedValue: BROWSE_UP_VALUE
      })
    ).toEqual({ kind: 'folder', entry: app })
  })
})

describe('resolveLocalFolderKeyAction', () => {
  const app = { name: 'dbrowser-app', fullPath: '/Users/me/projects/dbrowser-app' }
  const base = {
    key: 'Enter',
    primaryModifier: false,
    otherModifier: false,
    canSubmitBrowsePath: true,
    query: '~/projects/dbap',
    highlightedRow: { kind: 'folder', entry: app },
    typedPath: '~/projects/dbap'
  } as const

  it('opens the highlighted folder with Enter', () => {
    expect(resolveLocalFolderKeyAction(base)).toEqual({ kind: 'open', name: 'dbrowser-app' })
  })

  it('goes to the parent when ".." is highlighted', () => {
    expect(
      resolveLocalFolderKeyAction({
        ...base,
        query: '~/projects/',
        highlightedRow: { kind: 'up' }
      })
    ).toEqual({ kind: 'up' })
  })

  it('does nothing on Enter without rows', () => {
    expect(resolveLocalFolderKeyAction({ ...base, highlightedRow: null })).toEqual({
      kind: 'none'
    })
  })

  it('adds the highlighted folder with the modifier while a leaf is typed', () => {
    expect(resolveLocalFolderKeyAction({ ...base, primaryModifier: true })).toEqual({
      kind: 'add',
      path: '/Users/me/projects/dbrowser-app'
    })
  })

  it('adds the listed directory with the modifier after a trailing separator', () => {
    expect(
      resolveLocalFolderKeyAction({
        ...base,
        primaryModifier: true,
        query: '~/projects/',
        typedPath: '/Users/me/projects'
      })
    ).toEqual({ kind: 'add', path: '/Users/me/projects' })
  })

  it('adds the typed path with the modifier when nothing matches', () => {
    expect(
      resolveLocalFolderKeyAction({
        ...base,
        primaryModifier: true,
        query: '~/projects/new-app',
        typedPath: '~/projects/new-app',
        highlightedRow: null
      })
    ).toEqual({ kind: 'add', path: '~/projects/new-app' })
  })

  it('cannot add when the path cannot be submitted, and ignores other keys', () => {
    expect(
      resolveLocalFolderKeyAction({ ...base, primaryModifier: true, canSubmitBrowsePath: false })
    ).toEqual({ kind: 'none' })
    expect(resolveLocalFolderKeyAction({ ...base, otherModifier: true })).toEqual({ kind: 'none' })
    expect(resolveLocalFolderKeyAction({ ...base, key: 'Tab' })).toBeNull()
  })
})

describe('getFileManagerInitialPath', () => {
  it('opens the picker where the browser is', () => {
    expect(
      getFileManagerInitialPath({
        query: '~/projects/',
        browseParentPath: '/Users/me/projects',
        browseDirectoryPath: '~/projects/',
        currentProjectCwd: null
      })
    ).toBe('/Users/me/projects')
    expect(
      getFileManagerInitialPath({
        query: '~/projects/ap',
        browseParentPath: '/Users/me/projects',
        browseDirectoryPath: '~/projects/',
        currentProjectCwd: null
      })
    ).toBe('~/projects')
    expect(
      getFileManagerInitialPath({
        query: './docs',
        browseParentPath: null,
        browseDirectoryPath: './',
        currentProjectCwd: '/repo/app'
      })
    ).toBe('/repo/app')
    expect(
      getFileManagerInitialPath({
        query: '  ',
        browseParentPath: null,
        browseDirectoryPath: '',
        currentProjectCwd: null
      })
    ).toBeUndefined()
  })
})

describe('checkAddProjectPath', () => {
  it('rejects windows paths on other platforms', () => {
    expect(
      checkAddProjectPath('C:\\Work', { platform: 'MacIntel', currentProjectCwd: null })
    ).toEqual({ ok: false, error: 'Windows-style paths are only supported on Windows.' })
    expect(checkAddProjectPath('C:\\Work', { platform: 'Win32', currentProjectCwd: null })).toEqual(
      { ok: true, path: 'C:\\Work' }
    )
  })

  it('requires an active project for relative paths', () => {
    expect(
      checkAddProjectPath('./docs', { platform: 'MacIntel', currentProjectCwd: null })
    ).toEqual({ ok: false, error: 'Relative paths require an active project.' })
    expect(
      checkAddProjectPath('./docs', { platform: 'MacIntel', currentProjectCwd: '/repo/app' })
    ).toEqual({ ok: true, path: '/repo/app/docs' })
  })

  it('normalizes the path and ignores an empty one', () => {
    expect(
      checkAddProjectPath(' ~/projects/app/ ', { platform: 'MacIntel', currentProjectCwd: null })
    ).toEqual({ ok: true, path: '~/projects/app' })
    expect(checkAddProjectPath('  ', { platform: 'MacIntel', currentProjectCwd: null })).toEqual({
      ok: false,
      error: null
    })
  })
})
