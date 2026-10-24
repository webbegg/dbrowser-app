// @vitest-environment jsdom
import type { CodeViewItem } from '@pierre/diffs'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestDiff, PullRequestDiffError, PullRequestDiffFile } from '@shared/contracts'
import { PullRequestCodeTabView } from './PullRequestCodeTab'

// The real viewer is a virtualized custom element; this stand-in draws each
// item's header metadata, which is where the Code tab puts its notices.
vi.mock('../diffs/StyledDiffCodeView', () => ({
  StyledDiffCodeView: (props: {
    items: ReadonlyArray<CodeViewItem<undefined>>
    renderHeaderMetadata?: (item: CodeViewItem<undefined>) => ReactNode
  }) => (
    <div data-testid="code-view">
      {props.items.map((item) => (
        <div key={item.id} data-file={item.type === 'diff' ? item.fileDiff.name : ''}>
          {props.renderHeaderMetadata?.(item)}
        </div>
      ))}
    </div>
  )
}))

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  window.localStorage.clear()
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
        number={7}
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
      container.querySelector(`[data-file="${path}"]`)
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
})
