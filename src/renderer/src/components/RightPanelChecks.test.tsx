// @vitest-environment jsdom
// The right panel's Checks tab, rendered whole with a fake desktop bridge
// that answers the current pull request, its review threads and the
// project's local git status.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type {
  CurrentPullRequestErrorKind,
  CurrentPullRequestResponse
} from '@shared/contracts/currentPullRequest'
import type {
  LocalChangesInput,
  LocalGitStatus,
  LocalGitStatusResponse
} from '@shared/contracts/localChanges'
import type { PullRequestCheck, PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import type {
  PullRequestReviewThread,
  PullRequestReviewThreadsInput,
  PullRequestReviewThreadsResponse
} from '@shared/contracts/pullRequestReviewThreads'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useCurrentPullRequestStore } from '@renderer/currentPullRequestStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { usePullRequestReviewThreadsStore } from '@renderer/hooks/usePullRequestReviewThreads'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { useLocalGitStatusStore } from '@renderer/localGitStatusStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanel } from './RightPanel'
import { detail, FETCHED_AT } from './rightPanel/pullRequestHeader.fixture'

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select({ projectId: 'project-1' })
}))

vi.mock('./terminal/TerminalView', () => ({
  TerminalView: () => <div />
}))

function namedCheck(
  name: string,
  bucket: PullRequestCheck['bucket'],
  overrides: Partial<PullRequestCheck> = {}
): PullRequestCheck {
  return {
    kind: 'check-run',
    name,
    workflow: 'CI',
    bucket,
    description: null,
    url: `https://github.com/acme/web/actions/runs/${name}`,
    required: false,
    ...overrides
  }
}

const CHECKS: PullRequestCheck[] = [
  namedCheck('lint', 'passing', { required: true }),
  namedCheck('unit', 'failing', { required: true }),
  namedCheck('e2e', 'pending'),
  namedCheck('deploy-preview', 'skipped'),
  namedCheck('typecheck', 'passing'),
  namedCheck('labeler', 'neutral', { url: null })
]

function thread(
  id: string,
  overrides: Partial<PullRequestReviewThread> = {}
): PullRequestReviewThread {
  return {
    id,
    path: `src/${id}.ts`,
    line: 12,
    startLine: null,
    originalLine: 12,
    side: 'right',
    isResolved: false,
    isOutdated: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    comments: [
      {
        id: `${id}-c1`,
        author: { login: 'octocat', name: null, avatarUrl: null },
        body: `Please rename this (${id}).`,
        createdAt: FETCHED_AT,
        url: `https://github.com/acme/web/pull/42#discussion_${id}`
      }
    ],
    commentCount: 1,
    ...overrides
  }
}

function prAnswer(pullRequest: PullRequestDetail | null): CurrentPullRequestResponse {
  return {
    ok: true,
    branch: 'feat/header',
    repository: 'acme/web',
    pullRequest,
    fetchedAt: FETCHED_AT
  }
}

function threadsAnswer(threads: PullRequestReviewThread[]): PullRequestReviewThreadsResponse {
  return {
    ok: true,
    threads: {
      projectId: 'project-1',
      repository: 'acme/web',
      number: 42,
      threads,
      truncated: false
    },
    fetchedAt: FETCHED_AT
  }
}

function gitStatus(overrides: Partial<LocalGitStatus> = {}): LocalGitStatusResponse {
  return {
    ok: true,
    branch: 'feat/header',
    upstream: 'origin/feat/header',
    uncommittedFiles: 3,
    unpushedCommits: 2,
    fetchedAt: FETCHED_AT,
    ...overrides
  }
}

let root: Root
let container: HTMLDivElement
let getCurrentPullRequest: ReturnType<typeof vi.fn<() => Promise<CurrentPullRequestResponse>>>
let getPullRequestReviewThreads: ReturnType<
  typeof vi.fn<(input: PullRequestReviewThreadsInput) => Promise<PullRequestReviewThreadsResponse>>
>
let getLocalGitStatus: ReturnType<
  typeof vi.fn<(input: LocalChangesInput) => Promise<LocalGitStatusResponse>>
>
let openPullRequestUrl: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  getCurrentPullRequest = vi.fn(async () =>
    prAnswer(detail({ checks: { state: 'failing', items: CHECKS, truncated: false } }))
  )
  getPullRequestReviewThreads = vi.fn(async () =>
    threadsAnswer([
      thread('open-1'),
      thread('resolved', { isResolved: true }),
      thread('open-2', { isOutdated: true, line: null })
    ])
  )
  getLocalGitStatus = vi.fn(async () => gitStatus())
  openPullRequestUrl = vi.fn(async () => undefined)
  Object.assign(window, {
    desktopBridge: {
      getCurrentPullRequest,
      getPullRequestReviewThreads,
      getLocalGitStatus,
      openPullRequestUrl,
      getLocalChanges: async () => ({ ok: false, error: { kind: 'failed', message: 'n/a' } })
    }
  })
  useProjectsStore.setState({ projects: [{ id: 'project-1', title: 'Project 1' } as Project] })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useRightPanelStore.setState({ byProjectId: {} })
  useRightPanelStore.getState().toggle('project-1')
  useRightPanelStore.getState().selectFileTab('project-1', 'checks')
  useDevServerStore.setState({ projects: {} })
  useLocalChangesStore.setState({ byProjectId: {} })
  useLocalGitStatusStore.setState({ byProjectId: {} })
  useCurrentPullRequestStore.setState({ byProjectId: {} })
  usePullRequestReviewThreadsStore.setState({ entries: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  Reflect.deleteProperty(window, 'desktopBridge')
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 6; step += 1) await Promise.resolve()
  })
}

async function renderPanel(): Promise<void> {
  act(() => root.render(<RightPanel />))
  await settle()
}

function content(): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-right-panel-region="file-content"]')
  if (!found) throw new Error('No tab content')
  return found
}

function section(name: string): HTMLElement | null {
  return content().querySelector<HTMLElement>(`[data-checks-section="${name}"]`)
}

function texts(scope: ParentNode, selector: string): string[] {
  return [...scope.querySelectorAll(selector)].map((node) => node.textContent ?? '')
}

describe('RightPanel Checks tab with a pull request', () => {
  it('groups the checks as failing, pending, passing and skipped, in that order', async () => {
    await renderPanel()
    const checks = section('checks')
    expect(checks).not.toBeNull()
    const groups = [...(checks?.querySelectorAll<HTMLElement>('[data-check-group]') ?? [])]
    expect(groups.map((group) => group.getAttribute('data-check-group'))).toEqual([
      'failing',
      'pending',
      'passing',
      'skipped'
    ])
    const names = (group: HTMLElement): string[] => texts(group, '[data-check-name]')
    expect(names(groups[0]!)).toEqual(['unit'])
    expect(names(groups[1]!)).toEqual(['e2e'])
    expect(names(groups[2]!)).toEqual(['lint', 'typecheck'])
    // A neutral conclusion neither passed nor failed: it sits with the skipped ones.
    expect(names(groups[3]!)).toEqual(['deploy-preview', 'labeler'])
    expect(texts(checks!, '[data-check-group-label]')).toEqual([
      'Failing1',
      'Pending1',
      'Passing2',
      'Skipped2'
    ])
  })

  it('marks required checks', async () => {
    await renderPanel()
    const required = [...content().querySelectorAll('[data-check-row]')]
      .filter((row) => row.querySelector('[data-check-required]') !== null)
      .map((row) => row.querySelector('[data-check-name]')?.textContent)
    expect(required).toEqual(['unit', 'lint'])
    expect(content().querySelector('[data-check-required]')?.textContent).toBe('Required')
  })

  it("opens a check's details on GitHub", async () => {
    await renderPanel()
    const link = [...content().querySelectorAll<HTMLAnchorElement>('[data-check-row] a')].find(
      (anchor) => anchor.textContent?.includes('unit')
    )
    expect(link?.getAttribute('href')).toBe('https://github.com/acme/web/actions/runs/unit')
    act(() => link?.click())
    expect(openPullRequestUrl).toHaveBeenCalledWith('https://github.com/acme/web/actions/runs/unit')
  })

  it('shows a check without a details page as plain text', async () => {
    await renderPanel()
    const row = [...content().querySelectorAll('[data-check-row]')].find((candidate) =>
      candidate.textContent?.includes('labeler')
    )
    expect(row?.querySelector('a')).toBeNull()
  })

  it('says when the pull request reported no checks', async () => {
    getCurrentPullRequest.mockResolvedValue(
      prAnswer(detail({ checks: { state: null, items: [], truncated: false } }))
    )
    await renderPanel()
    expect(section('checks')?.textContent).toContain('No checks reported')
    expect(section('checks')?.querySelector('[data-check-group]')).toBeNull()
  })

  it('lists the unresolved review threads only, read for the pull request', async () => {
    await renderPanel()
    expect(getPullRequestReviewThreads).toHaveBeenCalledWith({
      projectId: 'project-1',
      repository: 'acme/web',
      number: 42
    })
    const threads = section('threads')
    expect(texts(threads!, '[data-review-thread-path]')).toEqual(['src/open-1.ts', 'src/open-2.ts'])
    expect(threads?.textContent).toContain('Please rename this (open-1).')
    expect(threads?.textContent).not.toContain('src/resolved.ts')
    expect(texts(threads!, '[data-review-thread-outdated]')).toEqual(['Outdated'])
  })

  it('opens a review thread on GitHub', async () => {
    await renderPanel()
    const row = section('threads')?.querySelector<HTMLAnchorElement>('[data-review-thread] a')
    act(() => row?.click())
    expect(openPullRequestUrl).toHaveBeenCalledWith(
      'https://github.com/acme/web/pull/42#discussion_open-1'
    )
  })

  it('says when no review thread is left unresolved', async () => {
    getPullRequestReviewThreads.mockResolvedValue(
      threadsAnswer([thread('done', { isResolved: true })])
    )
    await renderPanel()
    expect(section('threads')?.textContent).toContain('No unresolved review threads')
    expect(section('threads')?.querySelector('[data-review-thread]')).toBeNull()
  })

  it('shows the uncommitted file count and the unpushed commit count', async () => {
    await renderPanel()
    expect(getLocalGitStatus).toHaveBeenCalledWith({ projectId: 'project-1' })
    const status = section('git-status')
    expect(status?.querySelector('[data-git-status="uncommitted"]')?.textContent).toBe(
      '3 uncommitted files'
    )
    expect(status?.querySelector('[data-git-status="unpushed"]')?.textContent).toBe(
      '2 unpushed commits'
    )
  })
})

describe('RightPanel Checks tab without a pull request', () => {
  it('shows only local git status, with a note that there is no pull request', async () => {
    getCurrentPullRequest.mockResolvedValue(prAnswer(null))
    getLocalGitStatus.mockResolvedValue(gitStatus({ uncommittedFiles: 1, unpushedCommits: 1 }))
    await renderPanel()
    expect(section('checks')).toBeNull()
    expect(section('threads')).toBeNull()
    expect(getPullRequestReviewThreads).not.toHaveBeenCalled()
    expect(content().querySelector('[data-checks-no-pull-request]')?.textContent).toContain(
      'No pull request'
    )
    expect(section('git-status')?.textContent).toContain('1 uncommitted file')
    expect(section('git-status')?.textContent).toContain('1 unpushed commit')
  })

  it.each<[CurrentPullRequestErrorKind, string]>([
    ['no_github_remote', 'No GitHub remote'],
    ['auth_required', 'Sign in to GitHub to see pull requests']
  ])('says why there is no pull request: %s', async (kind, message) => {
    getCurrentPullRequest.mockResolvedValue({
      ok: false,
      branch: 'feat/header',
      error: { kind, message: 'x' }
    })
    await renderPanel()
    expect(section('checks')).toBeNull()
    expect(content().querySelector('[data-checks-no-pull-request]')?.textContent).toContain(message)
    expect(section('git-status')).not.toBeNull()
  })

  it('says when the branch is clean and level with its remote', async () => {
    getCurrentPullRequest.mockResolvedValue(prAnswer(null))
    getLocalGitStatus.mockResolvedValue(gitStatus({ uncommittedFiles: 0, unpushedCommits: 0 }))
    await renderPanel()
    expect(texts(section('git-status')!, '[data-git-status]')).toEqual([
      'No uncommitted changes',
      'No unpushed commits'
    ])
  })

  it('says when there is no remote to push to', async () => {
    getCurrentPullRequest.mockResolvedValue(prAnswer(null))
    getLocalGitStatus.mockResolvedValue(gitStatus({ upstream: null, unpushedCommits: null }))
    await renderPanel()
    expect(section('git-status')?.querySelector('[data-git-status="unpushed"]')?.textContent).toBe(
      'No remote to push to'
    )
  })

  it('explains a git status it could not read', async () => {
    getCurrentPullRequest.mockResolvedValue(prAnswer(null))
    getLocalGitStatus.mockResolvedValue({
      ok: false,
      error: { kind: 'not_a_repository', message: 'The project folder is not a git repository.' }
    })
    await renderPanel()
    expect(section('git-status')?.textContent).toContain('Not a git repository')
  })
})
