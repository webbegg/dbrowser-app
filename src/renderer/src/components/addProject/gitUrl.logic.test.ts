import { describe, expect, it } from 'vitest'

import type { FilesystemBrowseEntry } from '@shared/contracts'
import {
  GIT_URL_CLONE_LABEL,
  GIT_URL_EMPTY_STATE,
  GIT_URL_PLACEHOLDER,
  backFromGitUrlDestination,
  continueGitUrl,
  getGitUrlDestinationPreview,
  getGitUrlInputState,
  resolveGitUrlKeyAction,
  type GitUrlFlow
} from './gitUrl.logic'

const DESTINATION: GitUrlFlow = {
  step: 'destination',
  input: 'https://user:s3cret@github.com/octocat/app.git',
  remoteUrl: 'https://user:s3cret@github.com/octocat/app.git',
  displayUrl: 'https://github.com/octocat/app.git',
  directoryName: 'app'
}

const folder = (name: string): FilesystemBrowseEntry => ({ name, fullPath: `/home/me/${name}` })

function keyAction(
  overrides: Partial<Parameters<typeof resolveGitUrlKeyAction>[0]> = {}
): ReturnType<typeof resolveGitUrlKeyAction> {
  return resolveGitUrlKeyAction({
    flow: { step: 'url' },
    key: 'Enter',
    primaryModifier: false,
    otherModifier: false,
    query: 'octocat/app',
    canSubmitBrowsePath: true,
    highlightedRow: null,
    exactEntry: null,
    typedPath: '~/projects/',
    ...overrides
  })
}

describe('Git URL labels', () => {
  it('follows the upstream wording', () => {
    expect(GIT_URL_PLACEHOLDER).toBe('Enter Git clone URL')
    expect(GIT_URL_EMPTY_STATE).toBe('Enter a Git clone URL and press Enter to continue.')
    expect(GIT_URL_CLONE_LABEL).toBe('Clone here')
  })
})

describe('getGitUrlInputState', () => {
  it('asks for a URL while the input is empty', () => {
    expect(getGitUrlInputState('')).toEqual({
      canContinue: false,
      isError: false,
      previewTitle: 'Git URL',
      previewDescription: GIT_URL_EMPTY_STATE
    })
  })

  it('previews the normalized URL and the folder it clones into', () => {
    expect(getGitUrlInputState('octocat/hello-world')).toEqual({
      canContinue: true,
      isError: false,
      previewTitle: 'https://github.com/octocat/hello-world.git',
      previewDescription: 'Clones into a folder named hello-world'
    })
  })

  it('never previews embedded credentials', () => {
    const state = getGitUrlInputState('https://user:ghp_s3cret@github.com/octocat/app.git')
    expect(state.previewTitle).toBe('https://github.com/octocat/app.git')
    expect(JSON.stringify(state)).not.toContain('s3cret')
  })

  it('explains an input that is not a clone URL', () => {
    expect(getGitUrlInputState('not a url')).toEqual({
      canContinue: false,
      isError: true,
      previewTitle: 'Git URL',
      previewDescription: 'A clone URL cannot contain spaces.'
    })
  })
})

describe('Git URL steps', () => {
  it('continues from a valid URL to the destination step, browsing the parent query', () => {
    expect(
      continueGitUrl(
        { step: 'url' },
        ' https://user:s3cret@github.com/octocat/app.git ',
        '~/projects/'
      )
    ).toEqual({ flow: DESTINATION, query: '~/projects/' })
    expect(continueGitUrl({ step: 'url' }, 'not a url', '~/projects/')).toBeNull()
    expect(continueGitUrl(DESTINATION, 'octocat/app', '~/projects/')).toBeNull()
  })

  it('goes back to the URL step with the typed URL in the input', () => {
    expect(backFromGitUrlDestination(DESTINATION)).toEqual({
      flow: { step: 'url' },
      query: 'https://user:s3cret@github.com/octocat/app.git'
    })
  })

  it('previews <parent>/<repo> in the destination step', () => {
    expect(getGitUrlDestinationPreview({ flow: DESTINATION, parentPath: '~/projects' })).toEqual({
      previewTitle: 'https://github.com/octocat/app.git',
      previewDescription: 'Clones into ~/projects/app'
    })
  })
})

describe('resolveGitUrlKeyAction', () => {
  it('continues on Enter only with a valid URL', () => {
    expect(keyAction()).toEqual({ kind: 'continue' })
    expect(keyAction({ query: 'not a url' })).toEqual({ kind: 'none' })
    expect(keyAction({ otherModifier: true })).toEqual({ kind: 'none' })
    expect(keyAction({ key: 'a' })).toBeNull()
  })

  it('goes back on Backspace in an empty input', () => {
    expect(keyAction({ key: 'Backspace', query: '' })).toEqual({ kind: 'exit' })
    expect(keyAction({ key: 'Backspace', query: 'x' })).toBeNull()
    expect(keyAction({ flow: DESTINATION, key: 'Backspace', query: '' })).toEqual({
      kind: 'back'
    })
  })

  it('browses with Enter and clones with the primary modifier in the destination step', () => {
    expect(
      keyAction({
        flow: DESTINATION,
        query: '~/projects/',
        highlightedRow: { kind: 'folder', entry: folder('work') }
      })
    ).toEqual({ kind: 'open', name: 'work' })
    expect(
      keyAction({
        flow: DESTINATION,
        query: '~/projects/',
        primaryModifier: true,
        highlightedRow: { kind: 'folder', entry: folder('work') }
      })
    ).toEqual({ kind: 'clone', parentPath: '~/projects/' })
    expect(
      keyAction({
        flow: DESTINATION,
        query: '~/projects/wo',
        primaryModifier: true,
        highlightedRow: { kind: 'folder', entry: folder('work') },
        typedPath: '~/projects/wo'
      })
    ).toEqual({ kind: 'clone', parentPath: '/home/me/work' })
    expect(
      keyAction({
        flow: DESTINATION,
        query: '~/x',
        primaryModifier: true,
        canSubmitBrowsePath: false
      })
    ).toEqual({ kind: 'none' })
  })
})
