import { describe, expect, it } from 'vitest'

import { toAllowedGitHubUrl } from './pullRequestUrl'

describe('toAllowedGitHubUrl', () => {
  it('lets https://github.com/ pages through', () => {
    expect(toAllowedGitHubUrl('https://github.com/acme/web/pull/7')).toBe(
      'https://github.com/acme/web/pull/7'
    )
    expect(toAllowedGitHubUrl('https://GitHub.com/acme/web/pull/7#discussion')).toBe(
      'https://github.com/acme/web/pull/7#discussion'
    )
  })

  it('refuses every other scheme, host, port, credential or value', () => {
    for (const value of [
      'http://github.com/acme/web/pull/7',
      'https://github.com.evil.example/acme',
      'https://evil.example/https://github.com/',
      'https://gist.github.com/acme',
      'https://github.com:8443/acme',
      'https://user:pass@github.com/acme',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'github.com/acme',
      '',
      42,
      null
    ]) {
      expect(toAllowedGitHubUrl(value), String(value)).toBeNull()
    }
  })
})
