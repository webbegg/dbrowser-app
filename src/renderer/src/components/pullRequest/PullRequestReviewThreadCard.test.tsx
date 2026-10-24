// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import type { ReviewThreadActionResult } from '../../hooks/usePullRequestReviewThreads'
import {
  PullRequestReviewThreadCard,
  type ReviewThreadActions
} from './PullRequestReviewThreadCard'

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

function thread(patch: Partial<PullRequestReviewThread> = {}): PullRequestReviewThread {
  return {
    id: 'T1',
    path: 'src/app.ts',
    line: 12,
    startLine: null,
    originalLine: 12,
    side: 'right',
    isResolved: false,
    isOutdated: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
    comments: [
      {
        id: 'C1',
        author: { login: 'octo', name: null, avatarUrl: null },
        body: 'Why **this**?',
        createdAt: '2026-10-20T00:00:00Z',
        url: 'https://github.com/owner/repo/pull/7#discussion_r1'
      }
    ],
    commentCount: 1,
    ...patch
  }
}

function actions(patch: Partial<ReviewThreadActions> = {}): ReviewThreadActions & {
  reply: ReturnType<typeof vi.fn<ReviewThreadActions['reply']>>
  setResolved: ReturnType<typeof vi.fn<ReviewThreadActions['setResolved']>>
} {
  const drafts = new Map<string, string>()
  const expanded = new Map<string, boolean>()
  return {
    readOnlyReason: null,
    reply: vi.fn<ReviewThreadActions['reply']>(async () => ({ ok: true })),
    setResolved: vi.fn<ReviewThreadActions['setResolved']>(async () => ({ ok: true })),
    draft: (id) => drafts.get(id) ?? '',
    setDraft: (id, text) => void drafts.set(id, text),
    isExpanded: (id) => expanded.get(id),
    setExpanded: (id, open) => void expanded.set(id, open),
    ...patch
  } as ReturnType<typeof actions>
}

interface Rendered {
  onOpenGitHub: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  onOpenSettings: ReturnType<typeof vi.fn<() => void>>
}

async function render(
  value: PullRequestReviewThread,
  threadActions: ReviewThreadActions,
  showLocation = false
): Promise<Rendered> {
  const handlers: Rendered = {
    onOpenGitHub: vi.fn<(url: string) => Promise<void>>(async () => undefined),
    onOpenSettings: vi.fn<() => void>()
  }
  await act(async () =>
    root.render(
      <PullRequestReviewThreadCard
        thread={value}
        actions={threadActions}
        showLocation={showLocation}
        {...handlers}
      />
    )
  )
  return handlers
}

function button(name: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (candidate) =>
      candidate.textContent?.trim() === name || candidate.getAttribute('aria-label') === name
  )
}

function textarea(): HTMLTextAreaElement | null {
  return container.querySelector('textarea')
}

function type(value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(textarea(), value)
    textarea()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(target: HTMLElement | undefined): Promise<void> {
  expect(target).toBeDefined()
  await act(async () => target!.click())
}

describe('PullRequestReviewThreadCard', () => {
  it('shows each comment’s author and Markdown, and opens it on GitHub', async () => {
    const { onOpenGitHub } = await render(thread(), actions())
    expect(container.textContent).toContain('octo')
    expect(container.querySelector('strong')?.textContent).toBe('this')
    await click(button('Open comment on GitHub'))
    expect(onOpenGitHub).toHaveBeenCalledWith('https://github.com/owner/repo/pull/7#discussion_r1')
  })

  it('names the file and line when listed apart from the diff', async () => {
    await render(thread({ line: null, originalLine: 9, isOutdated: true }), actions(), true)
    expect(container.querySelector('[data-thread-location]')?.textContent).toBe(
      'src/app.ts:9 (outdated)'
    )
    expect(container.textContent).toContain('Outdated')
  })

  it('sends a reply, then clears the box', async () => {
    const threadActions = actions()
    await render(thread(), threadActions)
    expect(button('Reply')?.disabled).toBe(true)
    type('Fixed, thanks.')
    expect(threadActions.draft('T1')).toBe('Fixed, thanks.')
    await click(button('Reply'))
    expect(threadActions.reply).toHaveBeenCalledWith('T1', 'Fixed, thanks.')
    expect(textarea()?.value).toBe('')
  })

  it('keeps the reply and says why when it could not be sent', async () => {
    const threadActions = actions({
      reply: vi.fn(async (): Promise<ReviewThreadActionResult> => ({
        ok: false,
        message: 'Offline.'
      }))
    })
    await render(thread(), threadActions)
    type('Fixed, thanks.')
    await click(button('Reply'))
    expect(textarea()?.value).toBe('Fixed, thanks.')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Offline.')
  })

  it('brings back a draft the reader left', async () => {
    const threadActions = actions()
    threadActions.setDraft('T1', 'half written')
    await render(thread(), threadActions)
    expect(textarea()?.value).toBe('half written')
  })

  it('starts a resolved conversation folded, opens it, and reopens it', async () => {
    const threadActions = actions()
    await render(thread({ isResolved: true }), threadActions)
    expect(container.textContent).toContain('Resolved')
    expect(container.querySelector('[data-review-comment]')).toBeNull()
    await click(button('Show conversation'))
    expect(container.querySelector('[data-review-comment]')).not.toBeNull()
    await click(button('Reopen'))
    expect(threadActions.setResolved).toHaveBeenCalledWith('T1', false)
  })

  it('folds once GitHub reports it resolved, unless the reader opened it', async () => {
    const threadActions = actions()
    await render(thread(), threadActions)
    expect(container.querySelector('[data-review-comment]')).not.toBeNull()
    await render(thread({ isResolved: true }), threadActions)
    expect(container.querySelector('[data-review-comment]')).toBeNull()
    await render(thread(), threadActions)
    expect(container.querySelector('[data-review-comment]')).not.toBeNull()
    threadActions.setExpanded('T1', true)
    await render(thread({ isResolved: true }), threadActions)
    expect(container.querySelector('[data-review-comment]')).not.toBeNull()
  })

  it('resolves an open conversation', async () => {
    const threadActions = actions()
    await render(thread(), threadActions)
    await click(button('Resolve'))
    expect(threadActions.setResolved).toHaveBeenCalledWith('T1', true)
  })

  it('turns off what GitHub does not let the reader do, with the reason', async () => {
    await render(thread({ viewerCanReply: false, viewerCanResolve: false }), actions())
    expect(textarea()).toBeNull()
    expect(container.textContent).toContain('GitHub does not let you reply to this conversation.')
    expect(button('Resolve')?.disabled).toBe(true)
    expect(button('Resolve')?.title).toBe('GitHub does not let you resolve this conversation.')
  })

  it('shows a read-only state, not the reply box, when the token cannot write', async () => {
    const reason =
      'This token can’t write to pull requests. Give it “Pull requests: Read and write” in Settings → Source control.'
    const { onOpenSettings } = await render(thread(), actions({ readOnlyReason: reason }))
    expect(textarea()).toBeNull()
    expect(container.querySelector('[data-review-read-only]')?.textContent).toContain(reason)
    expect(button('Resolve')?.disabled).toBe(true)
    await click(button('Open Settings'))
    expect(onOpenSettings).toHaveBeenCalled()
  })

  it('points to GitHub for comments past the ones read', async () => {
    const { onOpenGitHub } = await render(thread({ commentCount: 4 }), actions())
    await click(button('3 more comments on GitHub'))
    expect(onOpenGitHub).toHaveBeenCalledWith('https://github.com/owner/repo/pull/7#discussion_r1')
  })
})
