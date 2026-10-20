import { describe, expect, it } from 'vitest'

import {
  NEW_PROJECT_DEFAULT_PARENT_QUERY,
  backFromNewProjectLocation,
  chooseNewProjectParentQuery,
  continueNewProject,
  getNewProjectLocationPreview,
  getNewProjectNameState,
  newProjectWarningTitle,
  resolveNewProjectKeyAction,
  type NewProjectFlow
} from './newProject.logic'

describe('getNewProjectNameState', () => {
  it('requires a non-empty name and previews its folder name', () => {
    expect(getNewProjectNameState('   ')).toEqual({
      name: '',
      canContinue: false,
      previewTitle: 'New project',
      previewDescription: 'Name it, then pick the folder to create it in.'
    })
    expect(getNewProjectNameState(' Pinball Stats ')).toEqual({
      name: 'Pinball Stats',
      canContinue: true,
      previewTitle: 'Pinball Stats',
      previewDescription: 'Creates a folder named pinball-stats'
    })
  })
})

describe('getNewProjectLocationPreview', () => {
  it('shows the folder that will be created in the picked parent', () => {
    expect(
      getNewProjectLocationPreview({ name: 'Pinball Stats', parentPath: '~/projects' })
    ).toEqual({
      previewTitle: 'Pinball Stats',
      previewDescription: 'Creates ~/projects/pinball-stats'
    })
    expect(getNewProjectLocationPreview({ name: 'App', parentPath: '/Users/me/' })).toEqual({
      previewTitle: 'App',
      previewDescription: 'Creates /Users/me/app'
    })
  })
})

describe('step transitions', () => {
  it('starts the parent folder browser in ~/projects/, or ~/ when it does not exist', () => {
    expect(NEW_PROJECT_DEFAULT_PARENT_QUERY).toBe('~/projects/')
    expect(chooseNewProjectParentQuery(true)).toBe('~/projects/')
    expect(chooseNewProjectParentQuery(false)).toBe('~/')
  })

  it('continues to the location step only with a name', () => {
    expect(continueNewProject({ step: 'name' }, '  ', '~/projects/')).toBeNull()
    expect(continueNewProject({ step: 'name' }, ' My App ', '~/projects/')).toEqual({
      flow: { step: 'location', name: 'My App' },
      query: '~/projects/'
    })
    expect(continueNewProject({ step: 'location', name: 'x' }, 'y', '~/')).toBeNull()
  })

  it('goes back from the location step to the name, keeping it', () => {
    expect(backFromNewProjectLocation({ step: 'location', name: 'My App' })).toEqual({
      flow: { step: 'name' },
      query: 'My App'
    })
  })
})

describe('resolveNewProjectKeyAction', () => {
  const nameFlow: NewProjectFlow = { step: 'name' }
  const locationFlow: NewProjectFlow = { step: 'location', name: 'My App' }
  const projects = { name: 'projects', fullPath: '/Users/me/projects' }
  const base = {
    key: 'Enter',
    primaryModifier: false,
    otherModifier: false,
    query: 'My App',
    canSubmitBrowsePath: false,
    highlightedRow: null,
    exactEntry: null,
    typedPath: ''
  } as const

  it('continues from the name step with Enter or the modifier + Enter', () => {
    expect(resolveNewProjectKeyAction({ ...base, flow: nameFlow })).toEqual({ kind: 'continue' })
    expect(resolveNewProjectKeyAction({ ...base, flow: nameFlow, primaryModifier: true })).toEqual({
      kind: 'continue'
    })
    expect(resolveNewProjectKeyAction({ ...base, flow: nameFlow, query: ' ' })).toEqual({
      kind: 'none'
    })
    expect(resolveNewProjectKeyAction({ ...base, flow: nameFlow, otherModifier: true })).toEqual({
      kind: 'none'
    })
  })

  it('leaves the flow with Backspace on an empty name, and ignores other keys', () => {
    expect(
      resolveNewProjectKeyAction({ ...base, flow: nameFlow, key: 'Backspace', query: '' })
    ).toEqual({ kind: 'exit' })
    expect(resolveNewProjectKeyAction({ ...base, flow: nameFlow, key: 'Backspace' })).toBeNull()
    expect(resolveNewProjectKeyAction({ ...base, flow: nameFlow, key: 'a' })).toBeNull()
  })

  it('browses with Enter in the location step', () => {
    const location = {
      ...base,
      flow: locationFlow,
      query: '~/pro',
      canSubmitBrowsePath: true,
      highlightedRow: { kind: 'folder', entry: projects },
      typedPath: '~/pro'
    } as const
    expect(resolveNewProjectKeyAction(location)).toEqual({ kind: 'open', name: 'projects' })
    expect(
      resolveNewProjectKeyAction({
        ...location,
        query: '~/projects/',
        highlightedRow: { kind: 'up' }
      })
    ).toEqual({ kind: 'up' })
  })

  it('creates in the highlighted or listed parent with the modifier + Enter', () => {
    const location = {
      ...base,
      flow: locationFlow,
      primaryModifier: true,
      canSubmitBrowsePath: true
    } as const
    expect(
      resolveNewProjectKeyAction({
        ...location,
        query: '~/pro',
        highlightedRow: { kind: 'folder', entry: projects },
        typedPath: '~/pro'
      })
    ).toEqual({ kind: 'create', parentPath: '/Users/me/projects' })
    expect(
      resolveNewProjectKeyAction({
        ...location,
        query: '~/projects/',
        highlightedRow: { kind: 'folder', entry: projects },
        typedPath: '/Users/me/projects'
      })
    ).toEqual({ kind: 'create', parentPath: '/Users/me/projects' })
    expect(
      resolveNewProjectKeyAction({ ...location, canSubmitBrowsePath: false, query: 'x' })
    ).toEqual({ kind: 'none' })
  })

  it('goes back to the name with Backspace on an empty location', () => {
    expect(
      resolveNewProjectKeyAction({ ...base, flow: locationFlow, key: 'Backspace', query: '' })
    ).toEqual({ kind: 'back' })
    expect(
      resolveNewProjectKeyAction({ ...base, flow: locationFlow, key: 'Backspace', query: '~/' })
    ).toBeNull()
  })
})

describe('newProjectWarningTitle', () => {
  it('names what the created project is missing', () => {
    expect(newProjectWarningTitle({ kind: 'git-missing', message: '' })).toBe(
      'Project created without Git'
    )
    expect(newProjectWarningTitle({ kind: 'commit-failed', message: '' })).toBe(
      'Project created without a first commit'
    )
  })
})
