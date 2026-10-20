// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import {
  getCloneDestinationPath,
  getCloneDirectoryName,
  normalizePastedCloneUrl,
  redactRemoteUrl,
  redactUrlCredentials
} from './cloneUrl'

describe('clone URL helpers', () => {
  it('derives the clone folder name from the repository name with owner', () => {
    expect(getCloneDirectoryName('owner/repo')).toBe('repo')
    expect(getCloneDirectoryName('org/project/repo')).toBe('repo')
    expect(getCloneDirectoryName('repo')).toBe('repo')
    expect(getCloneDirectoryName('owner/repo/')).toBe('repo')
    expect(getCloneDirectoryName('')).toBe('')
    expect(getCloneDirectoryName(null)).toBe('')
  })

  it('routes owner/repository shorthand to GitHub over HTTPS', () => {
    expect(normalizePastedCloneUrl('imputnet/helium')).toBe(
      'https://github.com/imputnet/helium.git'
    )
    expect(normalizePastedCloneUrl('  octocat/hello-world  ')).toBe(
      'https://github.com/octocat/hello-world.git'
    )
  })

  it('keeps explicit clone URLs and local paths unchanged', () => {
    expect(normalizePastedCloneUrl('https://gitlab.com/group/project.git')).toBe(
      'https://gitlab.com/group/project.git'
    )
    expect(normalizePastedCloneUrl('git@github.com:owner/repo.git')).toBe(
      'git@github.com:owner/repo.git'
    )
    expect(normalizePastedCloneUrl('group/subgroup/project')).toBe('group/subgroup/project')
    expect(normalizePastedCloneUrl('/srv/git/repo.git')).toBe('/srv/git/repo.git')
  })

  it('derives the clone folder name from any pasted clone URL', () => {
    expect(getCloneDirectoryName('https://github.com/owner/repo.git')).toBe('repo')
    expect(getCloneDirectoryName('https://github.com/owner/repo')).toBe('repo')
    expect(getCloneDirectoryName('https://github.com/owner/repo/')).toBe('repo')
    expect(getCloneDirectoryName('git@github.com:owner/repo.git')).toBe('repo')
    expect(getCloneDirectoryName('ssh://git@github.com:22/owner/repo.git')).toBe('repo')
    expect(getCloneDirectoryName('https://user@bitbucket.org/owner/repo.git')).toBe('repo')
    expect(getCloneDirectoryName('https://dev.azure.com/org/project/_git/repo')).toBe('repo')
    expect(getCloneDirectoryName('https://github.com/owner/repo.git?ref=main#readme')).toBe('repo')
    expect(getCloneDirectoryName('/srv/git/repo.git')).toBe('repo')
    expect(getCloneDirectoryName('C:\\src\\repo.git')).toBe('repo')
    expect(getCloneDirectoryName('git@github.com:repo.git')).toBe('repo')
    expect(getCloneDirectoryName('  https://github.com/owner/repo.git  ')).toBe('repo')
  })

  it('keeps a numeric repository name that sits on a path', () => {
    expect(getCloneDirectoryName('https://github.com/acme/123.git')).toBe('123')
    expect(getCloneDirectoryName('https://github.com/acme/123')).toBe('123')
    expect(getCloneDirectoryName('git@github.com:acme/123.git')).toBe('123')
  })

  it('proposes no clone folder for a link that names no repository', () => {
    expect(getCloneDirectoryName('https://github.com/')).toBe('')
    expect(getCloneDirectoryName('https://github.com')).toBe('')
    expect(getCloneDirectoryName('git@github.com:')).toBe('')
    expect(getCloneDirectoryName('ssh://git@github.com:22')).toBe('')
    expect(getCloneDirectoryName('https://')).toBe('')
  })

  it('proposes the clone destination inside the selected directory', () => {
    expect(getCloneDestinationPath('~/Projects/', 'repo')).toBe('~/Projects/repo')
    expect(getCloneDestinationPath('~/Projects', 'repo')).toBe('~/Projects/repo')
    expect(getCloneDestinationPath('C:\\work\\', 'repo')).toBe('C:\\work\\repo')
    expect(getCloneDestinationPath('~/Projects/', null)).toBe('~/Projects/')
    expect(getCloneDestinationPath('~/Projects/', '')).toBe('~/Projects/')
  })
})

describe('credential redaction', () => {
  it('strips embedded credentials from the remote URL it reports', () => {
    expect(redactRemoteUrl('https://user:s3cret@github.com/octocat/app.git')).toBe(
      'https://github.com/octocat/app.git'
    )
  })

  it('redacts query tokens and userinfo containing "@" from reported URLs', () => {
    expect(redactRemoteUrl('https://github.com/octocat/app.git?access_token=s3cret')).toBe(
      'https://github.com/octocat/app.git'
    )
    expect(redactRemoteUrl('https://user:pa@rt@github.com/octocat/app.git')).toBe(
      'https://github.com/octocat/app.git'
    )
  })

  it('keeps URLs without credentials and non-URL remotes unchanged', () => {
    expect(redactRemoteUrl('https://github.com/octocat/app.git')).toBe(
      'https://github.com/octocat/app.git'
    )
    expect(redactRemoteUrl('git@github.com:octocat/app.git')).toBe('git@github.com:octocat/app.git')
    expect(redactRemoteUrl('/srv/git/app.git')).toBe('/srv/git/app.git')
  })

  it('drops user:token@ from any URL embedded in git output', () => {
    expect(
      redactUrlCredentials(
        "fatal: unable to access 'https://user:s3c@ret@github.com/octocat/app.git/': could not resolve host"
      )
    ).toBe("fatal: unable to access 'https://github.com/octocat/app.git/': could not resolve host")
    expect(redactUrlCredentials('fatal: early EOF')).toBe('fatal: early EOF')
  })
})
