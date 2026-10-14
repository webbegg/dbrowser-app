import { describe, expect, it } from 'vitest'

import {
  checkAddProjectPath,
  getAddProjectInitialQuery,
  getBrowseSubmitState,
  getFileManagerInitialPath,
  resolveAddProjectPath,
  shouldSubmitBrowsePath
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
    hasHighlightedBrowseItem: false,
    hasBrowseResult: true,
    hasExactEntry: false,
    isMac: true
  }

  it('adds the typed folder with Enter', () => {
    expect(getBrowseSubmitState(base)).toEqual({
      canSubmitBrowsePath: true,
      willCreateProjectPath: false,
      submitActionLabel: 'Add',
      addShortcutLabel: 'Enter',
      footerActionLabel: undefined
    })
  })

  it('offers to create a folder that does not exist', () => {
    expect(getBrowseSubmitState({ ...base, hasBrowseResult: false })).toMatchObject({
      willCreateProjectPath: true,
      submitActionLabel: 'Create & Add'
    })
    expect(getBrowseSubmitState({ ...base, query: '~/projects/new-app' })).toMatchObject({
      willCreateProjectPath: true,
      submitActionLabel: 'Create & Add'
    })
    expect(
      getBrowseSubmitState({ ...base, query: '~/projects/app', hasExactEntry: true })
    ).toMatchObject({ willCreateProjectPath: false, submitActionLabel: 'Add' })
  })

  it('does not claim to create while the listing loads', () => {
    expect(
      getBrowseSubmitState({ ...base, hasBrowseResult: false, isBrowsePending: true })
    ).toMatchObject({ willCreateProjectPath: false })
  })

  it('selects a highlighted folder and adds with the modifier', () => {
    expect(getBrowseSubmitState({ ...base, hasHighlightedBrowseItem: true })).toMatchObject({
      addShortcutLabel: '\u2318 Enter',
      footerActionLabel: 'Select'
    })
    expect(
      getBrowseSubmitState({ ...base, hasHighlightedBrowseItem: true, isMac: false })
    ).toMatchObject({ addShortcutLabel: 'Ctrl Enter' })
  })

  it('cannot submit a relative path without an active project', () => {
    expect(getBrowseSubmitState({ ...base, relativePathNeedsActiveProject: true })).toMatchObject({
      canSubmitBrowsePath: false,
      willCreateProjectPath: false,
      footerActionLabel: 'Select'
    })
  })

  it('selects outside browse mode', () => {
    expect(getBrowseSubmitState({ ...base, isBrowsing: false })).toMatchObject({
      canSubmitBrowsePath: false,
      footerActionLabel: 'Select'
    })
  })
})

describe('shouldSubmitBrowsePath', () => {
  it('submits on Enter unless a folder row is highlighted without the modifier', () => {
    const base = {
      key: 'Enter',
      canSubmitBrowsePath: true,
      hasHighlightedBrowseItem: false,
      primaryModifier: false
    }
    expect(shouldSubmitBrowsePath(base)).toBe(true)
    expect(shouldSubmitBrowsePath({ ...base, hasHighlightedBrowseItem: true })).toBe(false)
    expect(
      shouldSubmitBrowsePath({ ...base, hasHighlightedBrowseItem: true, primaryModifier: true })
    ).toBe(true)
    expect(shouldSubmitBrowsePath({ ...base, key: 'Tab' })).toBe(false)
    expect(shouldSubmitBrowsePath({ ...base, canSubmitBrowsePath: false })).toBe(false)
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
