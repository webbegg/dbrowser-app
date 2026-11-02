// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestDetail, PullRequestDetailError } from '@shared/contracts'
import { PullRequestDetailView } from './PullRequestDetailPanel'

// The Code tab loads the diff viewer and its workers; here it only shows what it was handed.
vi.mock('./PullRequestCodeTab', () => ({
  default: (props: {
    selection: { projectId: string; repository: string; number: number }
    pullRequestUrl: string
    refreshToken: number
  }) => (
    <div data-testid="code-tab">
      {props.selection.projectId} {props.selection.repository}#{props.selection.number}{' '}
      {props.pullRequestUrl} refresh {props.refreshToken}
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
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function detail(patch: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    projectId: 'p1',
    repository: 'owner/repo',
    number: 7,
    nodeId: 'PR_7',
    title: 'Add the detail panel',
    url: 'https://github.com/owner/repo/pull/7',
    body: 'Body with **bold** text.',
    state: 'open',
    isDraft: false,
    mergeability: 'conflicting',
    mergeStateStatus: 'dirty',
    reviewDecision: 'changes-requested',
    author: { login: 'octocat', name: 'Octo Cat', avatarUrl: null },
    headBranch: 'feat/detail',
    baseBranch: 'main',
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    additions: 10,
    deletions: 2,
    changedFiles: 3,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T00:00:00Z',
    mergedAt: null,
    closedAt: null,
    labels: [{ name: 'enhancement', color: 'a2eeef' }],
    requestedReviewers: [
      { kind: 'user', login: 'hubot', name: null, avatarUrl: null },
      { kind: 'team', slug: 'owner/core', name: 'Core' }
    ],
    checks: {
      state: 'failing',
      items: [
        {
          kind: 'check-run',
          name: 'unit',
          workflow: 'CI',
          bucket: 'passing',
          description: null,
          url: 'https://github.com/owner/repo/actions/runs/1',
          required: false
        },
        {
          kind: 'status',
          name: 'deploy',
          workflow: null,
          bucket: 'failing',
          description: 'Preview failed',
          url: 'https://ci.example.com/build/9',
          required: true
        }
      ],
      truncated: false
    },
    viewerPermission: 'write',
    viewerDidAuthor: false,
    ...patch
  }
}

interface Handlers {
  onRefresh: ReturnType<typeof vi.fn<() => void>>
  onClose: ReturnType<typeof vi.fn<() => void>>
  onOpenGitHub: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  onConnectGitHub: ReturnType<typeof vi.fn<() => void>>
}

async function render(state: {
  detail?: PullRequestDetail | null
  error?: PullRequestDetailError | null
  loading?: boolean
  refreshing?: boolean
}): Promise<Handlers> {
  const handlers: Handlers = {
    onRefresh: vi.fn<() => void>(),
    onClose: vi.fn<() => void>(),
    onOpenGitHub: vi.fn<(url: string) => Promise<void>>(async () => undefined),
    onConnectGitHub: vi.fn<() => void>()
  }
  await act(async () =>
    root.render(
      <PullRequestDetailView
        detail={state.detail ?? null}
        error={state.error ?? null}
        loading={state.loading ?? false}
        refreshing={state.refreshing ?? false}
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

describe('PullRequestDetailView', () => {
  it('shows a skeleton while the first read is in flight', async () => {
    await render({ loading: true })
    expect(container.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe(
      'Loading pull request'
    )
  })

  it('heads the panel with the pull request’s identity and state', async () => {
    await render({ detail: detail() })
    const text = container.textContent ?? ''
    expect(container.querySelector('h2')?.textContent).toBe('Add the detail panel')
    expect(text).toContain('#7')
    expect(text).toContain('Open')
    expect(text).toContain('octocat')
    expect(text).toContain('feat/detail')
    expect(text).toContain('main')
    expect(text).toContain('Changes requested')
    expect(text).toContain('Conflicts with main')
    expect(text).toContain('enhancement')
    expect(text).not.toContain('Read-only')
  })

  it('marks a draft as a draft', async () => {
    await render({ detail: detail({ isDraft: true }) })
    expect(container.textContent).toContain('Draft')
  })

  it('marks the pull request read-only when the token cannot write', async () => {
    for (const viewerPermission of ['read', 'triage', 'none'] as const) {
      await render({ detail: detail({ viewerPermission }) })
      expect(container.textContent).toContain('Read-only')
    }
    await render({ detail: detail({ viewerPermission: null }) })
    expect(container.textContent).not.toContain('Read-only')
  })

  it('refreshes, opens on GitHub and closes from the header', async () => {
    const handlers = await render({ detail: detail() })
    await click(button('Refresh pull request'))
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1)
    await click(button('Open on GitHub'))
    expect(handlers.onOpenGitHub).toHaveBeenCalledWith('https://github.com/owner/repo/pull/7')
    await click(button('Close pull request'))
    expect(handlers.onClose).toHaveBeenCalledTimes(1)
  })

  it('offers the Summary and Code tabs, Summary first', async () => {
    await render({ detail: detail() })
    const tabs = container.querySelector('nav[aria-label="Pull request tabs"]')
    expect([...(tabs?.querySelectorAll('button') ?? [])].map((tab) => tab.textContent)).toEqual([
      'Summary',
      'Code'
    ])
    expect(container.querySelector('strong')?.textContent).toBe('bold')
  })

  it('shows the Code tab for this pull request, refreshes it from the header, and goes back', async () => {
    const handlers = await render({ detail: detail() })
    await click(button('Code'))
    const code = await vi.waitFor(() => {
      const found = container.querySelector('[data-testid="code-tab"]')
      expect(found).toBeTruthy()
      return found
    })
    expect(code?.textContent).toBe('p1 owner/repo#7 https://github.com/owner/repo/pull/7 refresh 0')
    expect(container.querySelector('strong')).toBeNull()
    await click(button('Refresh pull request'))
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-testid="code-tab"]')?.textContent).toContain('refresh 1')
    await click(button('Summary'))
    expect(container.querySelector('[data-testid="code-tab"]')).toBeNull()
    expect(container.querySelector('strong')?.textContent).toBe('bold')
  })

  it('renders the body as Markdown, or says there is none', async () => {
    await render({ detail: detail() })
    expect(container.querySelector('strong')?.textContent).toBe('bold')
    await render({ detail: detail({ body: '   ' }) })
    expect(container.textContent).toContain('No description provided.')
  })

  it('lists requested reviewers, users and teams', async () => {
    await render({ detail: detail() })
    const reviewers = container.querySelector('[aria-label="Requested reviewers"]')
    expect(reviewers?.textContent).toContain('hubot')
    expect(reviewers?.textContent).toContain('owner/core')
  })

  it('lists checks with their state, workflow, required mark and description, failing first', async () => {
    await render({ detail: detail() })
    const items = Array.from(container.querySelectorAll('[aria-label="Checks"] li'))
    expect(items).toHaveLength(2)
    expect(items[0]?.textContent).toContain('deploy')
    expect(items[0]?.textContent).toContain('Failed')
    expect(items[0]?.textContent).toContain('Required')
    expect(items[0]?.textContent).toContain('Preview failed')
    expect(items[1]?.textContent).toContain('unit')
    expect(items[1]?.textContent).toContain('CI')
    expect(items[1]?.textContent).toContain('Passed')
    expect(items[1]?.textContent).not.toContain('Required')
    expect(container.textContent).toContain('Some checks were not successful')
    expect(container.textContent).toContain('1 of 2 failing')
    expect(container.textContent).not.toContain('Showing the first 100 checks')
  })

  it('opens a check’s page outside the app, GitHub ones through the pull request opener', async () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    const handlers = await render({ detail: detail() })
    const links = Array.from(container.querySelectorAll('[aria-label="Checks"] a'))
    await click(links.find((link) => link.textContent?.includes('deploy')))
    expect(open).toHaveBeenCalledWith(
      'https://ci.example.com/build/9',
      '_blank',
      'noopener,noreferrer'
    )
    await click(links.find((link) => link.textContent?.includes('unit')))
    expect(handlers.onOpenGitHub).toHaveBeenCalledWith(
      'https://github.com/owner/repo/actions/runs/1'
    )
  })

  it('notes when only the first hundred checks are listed', async () => {
    const base = detail()
    await render({ detail: detail({ checks: { ...base.checks, truncated: true } }) })
    expect(container.textContent).toContain('Showing the first 100 checks')
  })

  it('says when no checks were reported', async () => {
    await render({ detail: detail({ checks: { state: null, items: [], truncated: false } }) })
    expect(container.textContent).toContain('No checks reported')
  })

  it('points a token problem to Settings', async () => {
    const handlers = await render({
      error: { kind: 'auth_required', message: 'Add a GitHub token.' }
    })
    expect(container.textContent).toContain('Connect GitHub')
    expect(container.textContent).toContain('Add a GitHub token.')
    await click(button('Connect GitHub'))
    expect(handlers.onConnectGitHub).toHaveBeenCalledTimes(1)
  })

  it('says a missing pull request is gone or not in this project, and retries', async () => {
    const handlers = await render({ error: { kind: 'not_found', message: 'Not found.' } })
    expect(container.textContent).toContain('Pull request not found')
    expect(container.textContent).toContain('does not belong to this project’s repository')
    await click(button('Retry'))
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1)
  })

  it('keeps the detail on screen beside a failed refresh', async () => {
    await render({ detail: detail(), error: { kind: 'network', message: 'Offline.' } })
    expect(container.querySelector('h2')?.textContent).toBe('Add the detail panel')
    expect(container.textContent).toContain('Offline.')
  })
})
