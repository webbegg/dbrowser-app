import { describe, expect, it, vi } from 'vitest'

import { markdownLinkTarget, openMarkdownLink } from './pullRequestMarkdown.logic'

describe('markdownLinkTarget', () => {
  it('routes https github.com links through the pull request opener', () => {
    expect(markdownLinkTarget('https://github.com/owner/repo/issues/4')).toEqual({
      kind: 'github',
      url: 'https://github.com/owner/repo/issues/4'
    })
  })

  it('opens other http(s) links in the system browser', () => {
    expect(markdownLinkTarget('https://example.com/docs?a=1#b')).toEqual({
      kind: 'external',
      url: 'https://example.com/docs?a=1#b'
    })
    expect(markdownLinkTarget('http://example.com/')).toEqual({
      kind: 'external',
      url: 'http://example.com/'
    })
  })

  it('treats a github.com link that is not plain https as any other external link', () => {
    expect(markdownLinkTarget('http://github.com/owner/repo')?.kind).toBe('external')
    expect(markdownLinkTarget('https://github.com:8443/owner/repo')?.kind).toBe('external')
  })

  it('refuses javascript:, data:, file: and other non-http schemes', () => {
    for (const href of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'vbscript:msgbox(1)',
      'mailto:someone@example.com',
      'ftp://example.com/file'
    ]) {
      expect(markdownLinkTarget(href)).toBeNull()
    }
  })

  it('refuses relative links, credentials and anything that does not parse', () => {
    for (const href of [
      '/owner/repo/pull/1',
      '#section',
      'docs/readme.md',
      'https://user:secret@example.com/',
      'https://user@github.com/owner/repo',
      '',
      undefined,
      `https://example.com/${'a'.repeat(2100)}`
    ]) {
      expect(markdownLinkTarget(href)).toBeNull()
    }
  })
})

describe('openMarkdownLink', () => {
  it('hands a github.com link to the pull request opener only', async () => {
    const openGitHub = vi.fn(async () => undefined)
    const openExternal = vi.fn()
    await openMarkdownLink(
      { kind: 'github', url: 'https://github.com/owner/repo' },
      { openGitHub, openExternal }
    )
    expect(openGitHub).toHaveBeenCalledWith('https://github.com/owner/repo')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('hands any other http(s) link to the external opener only', async () => {
    const openGitHub = vi.fn(async () => undefined)
    const openExternal = vi.fn()
    await openMarkdownLink(
      { kind: 'external', url: 'https://example.com/' },
      { openGitHub, openExternal }
    )
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')
    expect(openGitHub).not.toHaveBeenCalled()
  })
})
