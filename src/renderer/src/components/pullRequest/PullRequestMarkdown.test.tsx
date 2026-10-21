// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PullRequestMarkdown } from './PullRequestMarkdown'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function render(
  text: string,
  openGitHub = vi.fn<(url: string) => Promise<void>>(async () => undefined)
): Promise<typeof openGitHub> {
  await act(async () => root.render(<PullRequestMarkdown text={text} onOpenGitHub={openGitHub} />))
  return openGitHub
}

function linkNamed(name: string): HTMLAnchorElement | undefined {
  return Array.from(container.querySelectorAll('a')).find((link) => link.textContent === name)
}

describe('PullRequestMarkdown', () => {
  it('renders GitHub-flavored Markdown', async () => {
    await render('## Summary\n\n- [x] done\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n~~gone~~')
    expect(container.querySelector('h2')?.textContent).toBe('Summary')
    expect(container.querySelector('input[type="checkbox"]')).not.toBeNull()
    expect(container.querySelector('table')).not.toBeNull()
    expect(container.querySelector('del')?.textContent).toBe('gone')
  })

  it('never turns raw HTML in the body into elements', async () => {
    await render(
      'before <img src="x" onerror="alert(1)"> <script>alert(1)</script>\n\n<iframe src="https://example.com"></iframe>\n\nafter'
    )
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
    expect(container.querySelector('[onerror]')).toBeNull()
    expect(container.textContent).toContain('after')
  })

  it('renders javascript: and data: links as plain text that opens nothing', async () => {
    const openGitHub = await render(
      '[bad](javascript:alert(1)) and [worse](data:text/html,hi) and [rel](/owner/repo)'
    )
    expect(linkNamed('bad')).toBeUndefined()
    expect(linkNamed('worse')).toBeUndefined()
    expect(linkNamed('rel')).toBeUndefined()
    expect(container.textContent).toContain('bad')
    expect(container.innerHTML).not.toContain('javascript:')
    expect(container.innerHTML).not.toContain('data:text')
    expect(openGitHub).not.toHaveBeenCalled()
  })

  it('opens a github.com link through the pull request opener', async () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    const openGitHub = await render('[issue](https://github.com/owner/repo/issues/4)')
    const link = linkNamed('issue')
    expect(link?.getAttribute('href')).toBe('https://github.com/owner/repo/issues/4')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => link?.dispatchEvent(click))
    expect(click.defaultPrevented).toBe(true)
    expect(openGitHub).toHaveBeenCalledWith('https://github.com/owner/repo/issues/4')
    expect(open).not.toHaveBeenCalled()
  })

  it('opens another http(s) link in the system browser, never in the app window', async () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    const openGitHub = await render('[docs](https://example.com/docs)')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => linkNamed('docs')?.dispatchEvent(click))
    expect(click.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer')
    expect(openGitHub).not.toHaveBeenCalled()
  })

  it('shows an image as a link to it rather than loading it inline', async () => {
    await render('![diagram](https://github.com/user-attachments/assets/abc)')
    expect(container.querySelector('img')).toBeNull()
    expect(linkNamed('Image: diagram')?.getAttribute('href')).toBe(
      'https://github.com/user-attachments/assets/abc'
    )
  })

  // Regression inputs from the T2 independent verification.
  it('makes no hostile link clickable, however it is spelled', async () => {
    const hostile = [
      '[a](javascript:alert(1))',
      '[b](JaVaScRiPt:alert(1))',
      '[c](java&#115;cript:alert(1))',
      '[d](&#106;avascript:alert(1))',
      '[e](<\u0001javascript:alert(1)>)',
      '[f](<\tjavascript:alert(1)>)',
      '[g](  javascript:alert(1))',
      '[h](%6Aavascript:alert(1))',
      '[i](data:text/html,<script>alert(1)</script>)',
      '[j](file:///etc/passwd)',
      '[k](vbscript:msgbox)',
      '[l](//evil.com)',
      '[m](https://user:pass@github.com/x)',
      '[n](https://user@github.com/x)',
      '[o](https://github.com@evil.com/)',
      '[p](blob:https://evil.com/1)',
      '[q](about:blank)',
      '[r](chrome://settings)',
      '[s](devtools://x)',
      '[t](mailto:a@b.c)',
      '[u](/relative)',
      '[v](#frag)',
      '<javascript:alert(1)>',
      '[w][r1]\n\n[r1]: javascript:alert(1)',
      `[x](https://github.com/${'a'.repeat(2100)})`
    ].join('\n\n')
    await render(hostile)
    const hrefs = Array.from(container.querySelectorAll('a')).map((link) =>
      link.getAttribute('href')
    )
    expect(hrefs.filter((href) => href !== null)).toEqual([])
  })

  it('renders no active element from raw HTML', async () => {
    await render(
      [
        '<a href="javascript:alert(1)">x</a>',
        '<img src=x onerror=alert(1)>',
        '<iframe src="https://evil.com"></iframe>',
        '<script>alert(1)</script>',
        '<style>body{display:none}</style>',
        '<form><input name=a></form>',
        '<svg><a href="javascript:alert(1)">s</a></svg>'
      ].join('\n\n')
    )
    expect(
      container.querySelectorAll('script, iframe, img, style, form, svg, object, embed')
    ).toHaveLength(0)
    const attributes = Array.from(container.querySelectorAll('*')).flatMap((element) =>
      Array.from(element.attributes).map((attribute) => attribute.name)
    )
    expect(attributes.filter((name) => name.startsWith('on'))).toEqual([])
  })

  it('sends only https github.com links to the GitHub opener', async () => {
    const open = vi.fn<(url: string) => void>()
    vi.stubGlobal('open', open)
    const openGitHub = await render(
      [
        '[a](https://github.com.evil.com/x)',
        '[b](https://evil.com/github.com)',
        '[c](https://github.com:8443/x)',
        '[d](http://github.com/x)',
        '[e](https://GITHUB.COM/a)',
        '<https://github.com/o/r/pull/1>'
      ].join('\n\n')
    )
    for (const name of ['a', 'b', 'c', 'd', 'e', 'https://github.com/o/r/pull/1']) {
      await act(async () => linkNamed(name)?.click())
    }
    expect(openGitHub.mock.calls.map(([url]) => url)).toEqual([
      'https://github.com/a',
      'https://github.com/o/r/pull/1'
    ])
    expect(open.mock.calls.map(([url]) => url)).toEqual([
      'https://github.com.evil.com/x',
      'https://evil.com/github.com',
      'https://github.com:8443/x',
      'http://github.com/x'
    ])
  })
})
