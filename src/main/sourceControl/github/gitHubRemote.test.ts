// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import { parseFetchRemotes, parseGitHubRemoteUrl, selectGitHubRemote } from './gitHubRemote'

const remotes = (...entries: ReadonlyArray<readonly [string, string]>): string =>
  entries.flatMap(([name, url]) => [`${name}\t${url} (fetch)`, `${name}\t${url} (push)`]).join('\n')

describe('parseFetchRemotes', () => {
  it('reads the fetch remotes of `git remote -v` by name', () => {
    expect(
      parseFetchRemotes(
        remotes(
          ['origin', 'git@github.com:me/web.git'],
          ['upstream', 'https://github.com/acme/web']
        )
      )
    ).toEqual([
      { name: 'origin', url: 'git@github.com:me/web.git' },
      { name: 'upstream', url: 'https://github.com/acme/web' }
    ])
    expect(parseFetchRemotes('')).toEqual([])
    expect(parseFetchRemotes('garbage line\n')).toEqual([])
  })
})

describe('parseGitHubRemoteUrl', () => {
  it('extracts the owner and repository from common GitHub remote shapes', () => {
    for (const url of [
      'git@github.com:Acme/Web.git',
      'https://github.com/Acme/Web.git',
      'https://github.com/Acme/Web/',
      'ssh://github.com/Acme/Web.git',
      'ssh://git@github.com:22/Acme/Web',
      'git://github.com/Acme/Web.git',
      'http://github.com/Acme/Web',
      'deploy@GitHub.com:Acme/Web.git'
    ]) {
      expect(parseGitHubRemoteUrl(url), url).toEqual({
        host: 'github.com',
        owner: 'Acme',
        name: 'Web',
        repository: 'Acme/Web'
      })
    }
  })

  it('reads through credentials pasted into an HTTPS remote', () => {
    expect(parseGitHubRemoteUrl('https://user:ghp_secret@github.com/acme/web.git')).toEqual({
      host: 'github.com',
      owner: 'acme',
      name: 'web',
      repository: 'acme/web'
    })
  })

  it('reads an SSH alias that stands for github.com through github.com', () => {
    expect(parseGitHubRemoteUrl('git@github-work:acme/web.git')?.repository).toBe('acme/web')
    expect(parseGitHubRemoteUrl('git@github:acme/web.git')?.host).toBe('github.com')
  })

  it('answers null for other hosts, Enterprise installs and unaddressable paths', () => {
    for (const url of [
      'git@gitlab.com:acme/web.git',
      'https://gitlab.com/acme/web.git',
      'git@github.example.com:acme/web.git',
      'https://github.example.com/acme/web',
      'https://github.com/acme',
      'https://github.com/acme/web/extra',
      'git@work-alias:acme/web.git',
      '/srv/repos/web.git',
      '../web',
      ''
    ]) {
      expect(parseGitHubRemoteUrl(url), url).toBeNull()
    }
  })
})

describe('selectGitHubRemote', () => {
  it('prefers upstream, then origin, then the first remote by name', () => {
    expect(
      selectGitHubRemote(
        remotes(
          ['origin', 'git@github.com:me/web.git'],
          ['upstream', 'https://github.com/acme/web.git']
        )
      )
    ).toEqual({
      remoteName: 'upstream',
      host: 'github.com',
      owner: 'acme',
      name: 'web',
      repository: 'acme/web'
    })
    expect(
      selectGitHubRemote(
        remotes(['zeta', 'git@github.com:z/web.git'], ['origin', 'git@github.com:me/web.git'])
      )?.repository
    ).toBe('me/web')
    expect(
      selectGitHubRemote(
        remotes(['zeta', 'git@github.com:z/web.git'], ['alpha', 'git@github.com:a/web.git'])
      )?.repository
    ).toBe('a/web')
  })

  it('skips remotes that are not on GitHub', () => {
    expect(
      selectGitHubRemote(
        remotes(
          ['upstream', 'git@gitlab.com:acme/web.git'],
          ['origin', 'git@github.com:me/web.git']
        )
      )?.remoteName
    ).toBe('origin')
    expect(selectGitHubRemote(remotes(['origin', 'git@gitlab.com:acme/web.git']))).toBeNull()
    expect(selectGitHubRemote('')).toBeNull()
  })
})
