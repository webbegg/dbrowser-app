import { describe, expect, it } from 'vitest'

import { parseCloneUrlInput } from './cloneUrlInput'

describe('parseCloneUrlInput', () => {
  it('is empty until something is typed', () => {
    expect(parseCloneUrlInput('')).toEqual({ kind: 'empty' })
    expect(parseCloneUrlInput('   ')).toEqual({ kind: 'empty' })
  })

  it('expands owner/repo shorthand to a GitHub HTTPS URL', () => {
    expect(parseCloneUrlInput(' octocat/hello-world ')).toEqual({
      kind: 'valid',
      remoteUrl: 'https://github.com/octocat/hello-world.git',
      displayUrl: 'https://github.com/octocat/hello-world.git',
      directoryName: 'hello-world'
    })
  })

  it('accepts HTTPS, SSH, scp-like and local path remotes', () => {
    expect(parseCloneUrlInput('https://gitlab.com/group/sub/project.git')).toMatchObject({
      kind: 'valid',
      remoteUrl: 'https://gitlab.com/group/sub/project.git',
      directoryName: 'project'
    })
    expect(parseCloneUrlInput('git@github.com:owner/repo.git')).toMatchObject({
      kind: 'valid',
      remoteUrl: 'git@github.com:owner/repo.git',
      directoryName: 'repo'
    })
    expect(parseCloneUrlInput('git@github.com:owner/repo')).toMatchObject({
      kind: 'valid',
      directoryName: 'repo'
    })
    expect(parseCloneUrlInput('ssh://git@example.com:2222/owner/repo.git')).toMatchObject({
      kind: 'valid',
      directoryName: 'repo'
    })
    expect(parseCloneUrlInput('file:///srv/git/app.git')).toMatchObject({
      kind: 'valid',
      directoryName: 'app'
    })
    expect(parseCloneUrlInput('/srv/git/app.git')).toMatchObject({
      kind: 'valid',
      directoryName: 'app'
    })
  })

  it('never exposes embedded credentials in the display URL', () => {
    const parsed = parseCloneUrlInput('https://user:ghp_s3cret@github.com/octocat/app.git')
    expect(parsed).toEqual({
      kind: 'valid',
      // Git still gets the credentials.
      remoteUrl: 'https://user:ghp_s3cret@github.com/octocat/app.git',
      displayUrl: 'https://github.com/octocat/app.git',
      directoryName: 'app'
    })
    expect(
      parseCloneUrlInput('https://github.com/octocat/app.git?access_token=s3cret')
    ).toMatchObject({ displayUrl: 'https://github.com/octocat/app.git' })
  })

  it('rejects input git would not read as a clone URL', () => {
    expect(parseCloneUrlInput('just some words')).toEqual({
      kind: 'invalid',
      error: 'A clone URL cannot contain spaces.'
    })
    expect(parseCloneUrlInput('--upload-pack=touch')).toEqual({
      kind: 'invalid',
      error: 'Enter an HTTPS or SSH clone URL, or owner/repo.'
    })
    expect(parseCloneUrlInput('ext::sh -c touch')).toMatchObject({ kind: 'invalid' })
    expect(parseCloneUrlInput('ftp://example.com/repo.git')).toEqual({
      kind: 'invalid',
      error: 'Unsupported URL scheme "ftp". Use HTTPS, SSH or owner/repo.'
    })
    expect(parseCloneUrlInput('group/subgroup/project')).toEqual({
      kind: 'invalid',
      error: 'Enter an HTTPS or SSH clone URL, or owner/repo.'
    })
  })

  it('rejects a URL that names no repository folder', () => {
    expect(parseCloneUrlInput('https://github.com/')).toEqual({
      kind: 'invalid',
      error: 'This URL does not name a repository.'
    })
    expect(parseCloneUrlInput('https://github.com/owner/..')).toEqual({
      kind: 'invalid',
      error: 'This URL does not name a repository.'
    })
  })
})
