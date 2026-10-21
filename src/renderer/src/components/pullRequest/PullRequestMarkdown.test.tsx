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
})
