// @vitest-environment jsdom
import type { CodeViewItem } from '@pierre/diffs'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestDiff, PullRequestDiffError, PullRequestDiffFile } from '@shared/contracts'
import { PullRequestCodeTab, PullRequestCodeTabView } from './PullRequestCodeTab'
import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import type { PullRequestReviewThreadsView } from '../../hooks/usePullRequestReviewThreads'
import type { PullRequestFilesViewedView } from './usePullRequestFilesViewed'

// The real viewer is a virtualized custom element; this stand-in draws each
// item's header prefix and metadata, which is where the Code tab puts its
// controls and notices, and its annotations, which is where review threads go,
// and hands its handle over once `viewer.ready` says so.
const viewer = vi.hoisted(() => ({
  ready: true,
  scrollTo: vi.fn(),
  attach: undefined as undefined | (() => void)
}))

vi.mock('../diffs/StyledDiffCodeView', async () => {
  const { useEffect } = await import('react')
  return {
    StyledDiffCodeView: (props: {
      items: ReadonlyArray<CodeViewItem<unknown>>
      viewerRef?: (handle: unknown) => void
      renderHeaderPrefix?: (item: CodeViewItem<unknown>) => ReactNode
      renderHeaderMetadata?: (item: CodeViewItem<unknown>) => ReactNode
      renderAnnotation?: (
        annotation: { side: string; lineNumber: number; metadata?: unknown },
        item: CodeViewItem<unknown>
      ) => ReactNode
    }) => {
      const { viewerRef } = props
      useEffect(() => {
        viewer.attach = () => viewerRef?.({ scrollTo: viewer.scrollTo })
        if (viewer.ready) viewer.attach()
      }, [viewerRef])
      return (
        <div data-testid="code-view">
          {props.items.map((item) => (
            <div
              key={item.id}
              data-file={item.type === 'diff' ? item.fileDiff.name : ''}
              data-collapsed={String(item.collapsed === true)}
              data-version={String(item.version)}
            >
              <span data-prefix>{props.renderHeaderPrefix?.(item)}</span>
              <span data-metadata>{props.renderHeaderMetadata?.(item)}</span>
              {item.type === 'diff' && item.collapsed !== true
                ? (item.annotations ?? []).map((annotation) => (
                    <div
                      key={`${annotation.side}:${annotation.lineNumber}`}
                      data-annotation={`${annotation.side}:${annotation.lineNumber}`}
                    >
                      {props.renderAnnotation?.(annotation, item)}
                    </div>
                  ))
                : null}
            </div>
          ))}
        </div>
      )
    }
  }
})

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  window.localStorage.clear()
  viewer.ready = true
  viewer.scrollTo.mockClear()
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const URL = 'https://github.com/owner/repo/pull/7'

function file(patch: Partial<PullRequestDiffFile> & { path: string }): PullRequestDiffFile {
  return {
    previousPath: null,
    status: 'modified',
    additions: 1,
    deletions: 0,
    patch: `diff --git a/${patch.path} b/${patch.path}\n--- a/${patch.path}\n+++ b/${patch.path}\n@@ -0,0 +1 @@\n+x\n`,
    binary: false,
    patchMissing: false,
    ...patch
  }
}

function diff(files: PullRequestDiffFile[], patch: Partial<PullRequestDiff> = {}): PullRequestDiff {
  return {
    projectId: 'p1',
    repository: 'owner/repo',
    number: 7,
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    source: 'diff',
    files,
    additions: 12,
    deletions: 3,
    changedFiles: files.length,
    truncated: false,
    ...patch
  }
}

interface Handlers {
  onRetry: ReturnType<typeof vi.fn<() => void>>
  onOpenGitHub: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  onConnectGitHub: ReturnType<typeof vi.fn<() => void>>
}

async function render(state: {
  diff?: PullRequestDiff | null
  error?: PullRequestDiffError | null
  loading?: boolean
  number?: number
  viewed?: PullRequestFilesViewedView
  threads?: PullRequestReviewThreadsView
}): Promise<Handlers> {
  const handlers: Handlers = {
    onRetry: vi.fn<() => void>(),
    onOpenGitHub: vi.fn<(url: string) => Promise<void>>(async () => undefined),
    onConnectGitHub: vi.fn<() => void>()
  }
  await act(async () =>
    root.render(
      <PullRequestCodeTabView
        diff={state.diff ?? null}
        error={state.error ?? null}
        loading={state.loading ?? false}
        refreshing={false}
        number={state.number ?? 7}
        {...(state.viewed ? { viewed: state.viewed } : {})}
        {...(state.threads ? { threads: state.threads } : {})}
        pullRequestUrl={URL}
        {...handlers}
      />
    )
  )
  return handlers
}

function button(name: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (candidate) =>
      candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name
  )
}

async function click(element: Element | undefined | null): Promise<void> {
  expect(element).toBeTruthy()
  await act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

describe('PullRequestCodeTabView', () => {
  it('shows a skeleton while the first read is in flight', async () => {
    await render({ loading: true })
    expect(container.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe(
      'Loading pull request changes'
    )
  })

  it('says a diff too large to read is too large, and opens its files on GitHub', async () => {
    const handlers = await render({
      error: {
        kind: 'too_large',
        message: "This pull request's changes are too large to show here."
      }
    })
    expect(container.textContent).toContain('Too large to show here')
    expect(container.textContent).toContain(
      "This pull request's changes are too large to show here. Read them on GitHub instead."
    )
    await click(button('Open on GitHub'))
    expect(handlers.onOpenGitHub).toHaveBeenCalledWith(`${URL}/files`)
  })

  it('names other failures and retries; a token problem points to Settings', async () => {
    const offline = await render({ error: { kind: 'network', message: 'Offline.' } })
    expect(container.textContent).toContain('Could not reach GitHub')
    await click(button('Retry'))
    expect(offline.onRetry).toHaveBeenCalled()
    const signedOut = await render({ error: { kind: 'auth_required', message: 'Connect.' } })
    await click(button('Connect GitHub'))
    expect(signedOut.onConnectGitHub).toHaveBeenCalled()
  })

  it('renders every file with GitHub’s counts, and says why one has no lines', async () => {
    await render({
      diff: diff([
        file({ path: 'src/app.ts', additions: 5, deletions: 2 }),
        file({ path: 'logo.png', status: 'added', patch: null, binary: true, additions: 0 }),
        file({ path: 'data.json', patch: null, patchMissing: true, additions: 9000, deletions: 1 })
      ])
    })
    const header = (path: string): Element | null =>
      container.querySelector(`[data-file="${path}"] [data-metadata]`)
    expect(header('src/app.ts')?.textContent).toBe('+5-2')
    expect(header('logo.png')?.textContent).toBe('Binary file not shown.Added')
    expect(header('data.json')?.textContent).toBe(
      'GitHub left this file’s changes out because they are too large.+9,000-1'
    )
    expect(container.textContent).toContain('3 files')
  })

  it('says when GitHub listed only some files, and opens the rest on GitHub', async () => {
    const handlers = await render({
      diff: diff([file({ path: 'a.ts' })], { source: 'files', changedFiles: 3200, truncated: true })
    })
    const note = container.querySelector('[role="note"]')
    expect(note?.textContent).toContain(
      'GitHub lists 1 of 3,200 changed files here. The rest are on GitHub.'
    )
    await click(note?.querySelector('button'))
    expect(handlers.onOpenGitHub).toHaveBeenCalledWith(`${URL}/files`)
  })

  it('keeps the last diff beside a failed refresh', async () => {
    await render({
      diff: diff([file({ path: 'a.ts' })]),
      error: { kind: 'network', message: 'Offline.' }
    })
    expect(container.querySelector('[data-file="a.ts"]')).toBeTruthy()
    expect(container.querySelector('[role="note"]')?.textContent).toContain(
      'Offline. Showing the last changes loaded.'
    )
  })

  it('says when there are no file changes', async () => {
    await render({ diff: diff([]) })
    expect(container.textContent).toContain('This pull request has no file changes.')
  })

  it('opens the file tree in reading order', async () => {
    await render({ diff: diff([file({ path: 'src/b.ts' }), file({ path: 'README.md' })]) })
    expect(container.querySelector('ul[aria-label="Pull request #7 files"]')).toBeNull()
    await click(button('Show file tree'))
    const tree = container.querySelector('ul[aria-label="Pull request #7 files"]')
    expect([...(tree?.querySelectorAll('button') ?? [])].map((row) => row.textContent)).toEqual([
      'README.mdMModified',
      'src',
      'b.tsMModified'
    ])
  })

  const treeButton = (label: string): HTMLButtonElement | undefined =>
    [...container.querySelectorAll('aside li button')].find((row) =>
      row.textContent?.startsWith(label)
    ) as HTMLButtonElement | undefined

  it('scrolls to a file picked in the tree before the viewer was ready once it is', async () => {
    viewer.ready = false
    await render({ diff: diff([file({ path: 'a.ts' }), file({ path: 'b.ts' })]) })
    await click(button('Show file tree'))
    await click(treeButton('b.ts'))
    expect(viewer.scrollTo).not.toHaveBeenCalled()
    expect(treeButton('b.ts')?.getAttribute('aria-current')).toBe('true')

    await act(async () => viewer.attach?.())
    expect(viewer.scrollTo).toHaveBeenCalledTimes(1)
    expect(viewer.scrollTo).toHaveBeenCalledWith({ type: 'item', id: 'b.ts', align: 'start' })
    // Only once: the viewer handing itself over again does not scroll back.
    await act(async () => viewer.attach?.())
    expect(viewer.scrollTo).toHaveBeenCalledTimes(1)
  })

  it('opens a folded file and scrolls to it when it is picked in the tree', async () => {
    await render({ diff: diff([file({ path: 'a.ts' }), file({ path: 'b.ts' })]) })
    await click(container.querySelector('[data-file="b.ts"] [aria-label="Collapse diff"]'))
    expect(container.querySelector('[data-file="b.ts"]')?.getAttribute('data-collapsed')).toBe(
      'true'
    )
    await click(button('Show file tree'))
    await click(treeButton('b.ts'))
    expect(container.querySelector('[data-file="b.ts"]')?.getAttribute('data-collapsed')).toBe(
      'false'
    )
    expect(viewer.scrollTo).toHaveBeenCalledWith({ type: 'item', id: 'b.ts', align: 'start' })
  })

  it('starts each pull request with its own folds and selection', async () => {
    const shared = [file({ path: 'src/a.ts' }), file({ path: 'src/b.ts' })]
    await render({ diff: diff(shared) })
    await click(container.querySelector('[data-file="src/a.ts"] [aria-label="Collapse diff"]'))
    await click(button('Show file tree'))
    await click(treeButton('b.ts'))
    await click(treeButton('src'))
    expect(treeButton('b.ts')).toBeUndefined()

    // Another pull request whose diff is already cached shows at once, with none of that.
    await render({ diff: diff(shared, { number: 8 }), number: 8 })
    expect(container.querySelector('[data-file="src/a.ts"]')?.getAttribute('data-collapsed')).toBe(
      'false'
    )
    expect(treeButton('b.ts')?.getAttribute('aria-current')).toBeNull()
  })
})

/** A viewed-files state as the hook would hand it over. */
function viewedState(
  viewed: ReadonlyArray<string>,
  patch: Partial<PullRequestFilesViewedView> = {}
): PullRequestFilesViewedView & { setViewed: ReturnType<typeof vi.fn> } {
  const marks = new Set(viewed)
  return {
    isViewed: (path) => marks.has(path),
    isStale: () => false,
    setViewed: vi.fn(),
    viewedCount: marks.size,
    disabledReason: null,
    error: null,
    refresh: () => undefined,
    ...patch
  } as PullRequestFilesViewedView & { setViewed: ReturnType<typeof vi.fn> }
}

describe('PullRequestCodeTabView viewed files', () => {
  const collapsed = (path: string): string | null | undefined =>
    container.querySelector(`[data-file="${path}"]`)?.getAttribute('data-collapsed')
  const checkbox = (path: string): HTMLElement | null =>
    container.querySelector(`[data-file="${path}"] [role="checkbox"]`)

  it('folds viewed files by default, ticks them, and counts them in the toolbar', async () => {
    await render({
      diff: diff([file({ path: 'a.ts' }), file({ path: 'b.ts' })]),
      viewed: viewedState(['a.ts'])
    })
    expect(collapsed('a.ts')).toBe('true')
    expect(collapsed('b.ts')).toBe('false')
    expect(checkbox('a.ts')?.getAttribute('aria-checked')).toBe('true')
    expect(checkbox('b.ts')?.getAttribute('aria-checked')).toBe('false')
    expect(container.textContent).toContain('1 of 2 viewed')
  })

  it('marks a file viewed from its header', async () => {
    const viewed = viewedState([])
    await render({ diff: diff([file({ path: 'a.ts' })]), viewed })
    await click(checkbox('a.ts'))
    expect(viewed.setViewed).toHaveBeenCalledWith('a.ts', true)
  })

  it('keeps a viewed file open once the reader opens it', async () => {
    await render({ diff: diff([file({ path: 'a.ts' })]), viewed: viewedState(['a.ts']) })
    await click(container.querySelector('[data-file="a.ts"] [aria-label="Expand diff"]'))
    expect(collapsed('a.ts')).toBe('false')
  })

  it('says when a viewed file changed since', async () => {
    await render({
      diff: diff([file({ path: 'a.ts' })]),
      viewed: viewedState([], { isStale: (path) => path === 'a.ts' })
    })
    expect(container.querySelector('[data-file="a.ts"] [data-viewed-stale]')?.textContent).toBe(
      'Changed since viewed'
    )
    expect(collapsed('a.ts')).toBe('false')
  })

  it('turns the tick off with the reason when files cannot be marked', async () => {
    const viewed = viewedState([], { disabledReason: 'Read-only access.' })
    await render({ diff: diff([file({ path: 'a.ts' })]), viewed })
    const box = checkbox('a.ts')
    expect(box?.getAttribute('aria-disabled') ?? box?.getAttribute('data-disabled')).not.toBeNull()
    await click(box)
    expect(viewed.setViewed).not.toHaveBeenCalled()
    expect(
      container
        .querySelector('[data-file="a.ts"] [data-viewed-disabled]')
        ?.getAttribute('aria-label')
    ).toContain('Read-only access.')
  })

  it('says when the marks could not be read', async () => {
    await render({
      diff: diff([file({ path: 'a.ts' })]),
      viewed: viewedState([], { error: 'Offline.' })
    })
    expect(container.textContent).toContain('Offline. Viewed marks may be out of date.')
  })
})

// Lines 1–3 of the new file are in the diff.
function threeLines(path: string): PullRequestDiffFile {
  return file({
    path,
    additions: 3,
    patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,3 @@\n+a\n+b\n+c\n`
  })
}

function reviewThread(
  id: string,
  patch: Partial<PullRequestReviewThread> = {}
): PullRequestReviewThread {
  return {
    id,
    path: 'a.ts',
    line: 2,
    startLine: null,
    originalLine: 2,
    side: 'right',
    isResolved: false,
    isOutdated: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
    comments: [
      {
        id: `${id}_c`,
        author: { login: 'octo', name: null, avatarUrl: null },
        body: `Comment on ${id}`,
        createdAt: '2026-10-20T00:00:00Z',
        url: null
      }
    ],
    commentCount: 1,
    ...patch
  }
}

function threadsState(
  threads: PullRequestReviewThread[],
  patch: Partial<PullRequestReviewThreadsView> = {}
): PullRequestReviewThreadsView {
  return {
    threads,
    truncated: false,
    loading: false,
    error: null,
    readOnlyReason: null,
    markReadOnly: vi.fn(),
    refresh: vi.fn(),
    reply: vi.fn(async () => ({ ok: true as const })),
    setResolved: vi.fn(async () => ({ ok: true as const })),
    draft: () => '',
    setDraft: vi.fn(),
    isExpanded: () => undefined,
    setExpanded: vi.fn(),
    ...patch
  }
}

describe('PullRequestCodeTabView review threads', () => {
  const version = (path: string): string | null | undefined =>
    container.querySelector(`[data-file="${path}"]`)?.getAttribute('data-version')

  it('shows each conversation under its line, on its side, with its comments', async () => {
    await render({
      diff: diff([threeLines('a.ts'), threeLines('b.ts')]),
      threads: threadsState([
        reviewThread('T1'),
        reviewThread('T2'),
        reviewThread('T3', { path: 'b.ts', line: 3 })
      ])
    })
    const onA = container.querySelector('[data-file="a.ts"] [data-annotation="additions:2"]')
    expect(
      Array.from(onA?.querySelectorAll('[data-review-thread]') ?? []).map((card) =>
        card.getAttribute('data-review-thread')
      )
    ).toEqual(['T1', 'T2'])
    expect(onA?.textContent).toContain('Comment on T1')
    expect(
      container.querySelector(
        '[data-file="b.ts"] [data-annotation="additions:3"] [data-review-thread="T3"]'
      )
    ).not.toBeNull()
    expect(container.querySelector('[data-off-diff-threads]')).toBeNull()
  })

  it('lists conversations the diff has no line for, with where they were', async () => {
    await render({
      diff: diff([threeLines('a.ts')]),
      threads: threadsState([
        reviewThread('placed'),
        reviewThread('outdated', { line: null, originalLine: 9, isOutdated: true }),
        reviewThread('elsewhere', { path: 'gone.ts', line: 1, isResolved: true })
      ])
    })
    const list = container.querySelector('[data-off-diff-threads]')
    expect(list?.textContent).toContain('2 conversations not on a line of this diff (1 open)')
    expect(list?.querySelector('[data-review-thread]')).toBeNull()
    await click(list?.querySelector('button[aria-expanded="false"]'))
    expect(
      Array.from(list?.querySelectorAll('[data-thread-location]') ?? []).map(
        (entry) => entry.textContent
      )
    ).toEqual(['a.ts:9 (outdated)', 'gone.ts:1'])
  })

  it('counts each file’s open conversations in its header', async () => {
    await render({
      diff: diff([threeLines('a.ts'), threeLines('b.ts')]),
      threads: threadsState([
        reviewThread('T1'),
        reviewThread('T2', { isResolved: true }),
        reviewThread('T3', { line: null, isOutdated: true })
      ])
    })
    const count = container.querySelector('[data-file="a.ts"] [data-thread-count]')
    expect(count?.textContent).toBe('2')
    expect(count?.getAttribute('aria-label')).toBe('3 conversations, 2 open')
    expect(container.querySelector('[data-file="b.ts"] [data-thread-count]')).toBeNull()
  })

  it('gives a file a new version when its conversations or its fold change, and only then', async () => {
    const files = diff([threeLines('a.ts'), threeLines('b.ts')])
    await render({ diff: files, threads: threadsState([reviewThread('T1')]) })
    const first = { a: version('a.ts'), b: version('b.ts') }
    await render({ diff: files, threads: threadsState([reviewThread('T1')]) })
    expect(version('a.ts')).toBe(first.a)
    await render({ diff: files, threads: threadsState([reviewThread('T1', { isResolved: true })]) })
    expect(version('a.ts')).not.toBe(first.a)
    expect(version('b.ts')).toBe(first.b)
    const beforeFold = version('b.ts')
    await click(container.querySelector('[data-file="b.ts"] [aria-label="Collapse diff"]'))
    expect(version('b.ts')).not.toBe(beforeFold)
  })

  it('gives every file a new version when the diff moves to a new head', async () => {
    const files = [threeLines('a.ts'), threeLines('b.ts')]
    await render({ diff: diff(files), threads: threadsState([]) })
    const before = { a: version('a.ts'), b: version('b.ts') }
    await render({ diff: diff(files, { headSha: 'c'.repeat(40) }), threads: threadsState([]) })
    expect(version('a.ts')).not.toBe(before.a)
    expect(version('b.ts')).not.toBe(before.b)
  })

  it('gives a file a new version when a thread moves to another line', async () => {
    const files = diff([threeLines('a.ts')])
    await render({ diff: files, threads: threadsState([reviewThread('T1', { line: 2 })]) })
    const before = version('a.ts')
    await render({ diff: files, threads: threadsState([reviewThread('T1', { line: 3 })]) })
    expect(version('a.ts')).not.toBe(before)
    expect(
      container.querySelector('[data-annotation="additions:3"] [data-review-thread="T1"]')
    ).not.toBeNull()
  })

  it('replies and resolves from a card under the line', async () => {
    const threads = threadsState([reviewThread('T1')])
    await render({ diff: diff([threeLines('a.ts')]), threads })
    await click(button('Resolve'))
    expect(threads.setResolved).toHaveBeenCalledWith('T1', true)
  })

  it('shows the read-only state in the cards and points to Settings', async () => {
    const reason =
      'This token can’t write to pull requests. Give it “Pull requests: Read and write” in Settings → Source control.'
    const handlers = await render({
      diff: diff([threeLines('a.ts')]),
      threads: threadsState([reviewThread('T1')], { readOnlyReason: reason })
    })
    expect(container.querySelector('[data-review-read-only]')?.textContent).toContain(reason)
    expect(container.querySelector('textarea')).toBeNull()
    await click(button('Open Settings'))
    expect(handlers.onConnectGitHub).toHaveBeenCalled()
  })

  it('says when the conversations could not be read, or GitHub had more', async () => {
    await render({
      diff: diff([threeLines('a.ts')]),
      threads: threadsState([], { error: 'Offline.', truncated: true })
    })
    expect(container.textContent).toContain('Offline. Review conversations may be missing.')
    expect(container.textContent).toContain('Only the first 500 review conversations are shown.')
  })
})

describe('PullRequestCodeTab', () => {
  it('reads the diff again, past main’s cache, when the header’s refresh bumps its token', async () => {
    const getPullRequestDiff = vi.fn(async (input: { number: number }) => ({
      ok: true as const,
      diff: diff([file({ path: 'a.ts' })], { number: input.number }),
      fetchedAt: '2026-10-21T00:00:00.000Z'
    }))
    vi.stubGlobal('desktopBridge', { getPullRequestDiff })
    const selection = { projectId: 'p1', repository: 'owner/refresh', number: 41 }
    const tab = (refreshToken: number): React.JSX.Element => (
      <PullRequestCodeTab
        selection={selection}
        pullRequestUrl={URL}
        refreshToken={refreshToken}
        onOpenGitHub={async () => undefined}
        onConnectGitHub={() => undefined}
      />
    )
    await act(async () => root.render(tab(0)))
    expect(getPullRequestDiff).toHaveBeenCalledTimes(1)
    expect(getPullRequestDiff).toHaveBeenLastCalledWith(selection)
    await act(async () => root.render(tab(0)))
    expect(getPullRequestDiff).toHaveBeenCalledTimes(1)
    await act(async () => root.render(tab(1)))
    expect(getPullRequestDiff).toHaveBeenCalledTimes(2)
    expect(getPullRequestDiff).toHaveBeenLastCalledWith({ ...selection, refresh: true })
  })

  it('reads the conversations, and again past main’s cache with the header’s refresh', async () => {
    const getPullRequestReviewThreads = vi.fn(async (input: { number: number }) => ({
      ok: true as const,
      threads: {
        projectId: 'p1',
        repository: 'owner/threads',
        number: input.number,
        threads: [reviewThread('T1')],
        truncated: false
      },
      fetchedAt: '2026-10-21T00:00:00.000Z'
    }))
    const getPullRequestDiff = vi.fn(async (input: { number: number }) => ({
      ok: true as const,
      diff: diff([threeLines('a.ts')], { number: input.number }),
      fetchedAt: '2026-10-21T00:00:00.000Z'
    }))
    vi.stubGlobal('desktopBridge', { getPullRequestDiff, getPullRequestReviewThreads })
    const selection = { projectId: 'p1', repository: 'owner/threads', number: 42 }
    const tab = (refreshToken: number): React.JSX.Element => (
      <PullRequestCodeTab
        selection={selection}
        pullRequestUrl={URL}
        refreshToken={refreshToken}
        onOpenGitHub={async () => undefined}
        onConnectGitHub={() => undefined}
      />
    )
    await act(async () => root.render(tab(0)))
    expect(getPullRequestReviewThreads).toHaveBeenCalledTimes(1)
    expect(getPullRequestReviewThreads).toHaveBeenLastCalledWith(selection)
    expect(container.querySelector('[data-review-thread="T1"]')).not.toBeNull()
    await act(async () => root.render(tab(1)))
    expect(getPullRequestReviewThreads).toHaveBeenCalledTimes(2)
    expect(getPullRequestReviewThreads).toHaveBeenLastCalledWith({ ...selection, refresh: true })
  })
})
