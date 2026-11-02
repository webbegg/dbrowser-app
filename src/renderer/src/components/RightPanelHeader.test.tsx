// @vitest-environment jsdom
// The right panel's pull request header, rendered whole with a fake desktop
// bridge that answers `getCurrentPullRequest`.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type {
  CurrentPullRequestErrorKind,
  CurrentPullRequestInput,
  CurrentPullRequestResponse
} from '@shared/contracts/currentPullRequest'
import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useCurrentPullRequestStore } from '@renderer/currentPullRequestStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanel } from './RightPanel'
import { check, detail, FETCHED_AT } from './rightPanel/pullRequestHeader.fixture'
import { PULL_REQUEST_HEADER_REFRESH_INTERVAL_MS } from './rightPanel/pullRequestHeader.logic'

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select({ projectId: 'project-1' })
}))

vi.mock('./terminal/TerminalView', () => ({
  TerminalView: () => <div />
}))

function ok(
  pullRequest: PullRequestDetail | null,
  branch: string | null = 'feat/header'
): CurrentPullRequestResponse {
  return { ok: true, branch, repository: 'acme/web', pullRequest, fetchedAt: FETCHED_AT }
}

function failure(
  kind: CurrentPullRequestErrorKind,
  message = 'Something broke.'
): CurrentPullRequestResponse {
  return { ok: false, branch: 'feat/header', error: { kind, message } }
}

let root: Root
let container: HTMLDivElement
let getCurrentPullRequest: ReturnType<
  typeof vi.fn<(input: CurrentPullRequestInput) => Promise<CurrentPullRequestResponse>>
>
let openPullRequestUrl: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  getCurrentPullRequest = vi.fn(async () => ok(detail()))
  openPullRequestUrl = vi.fn(async () => undefined)
  Object.assign(window, {
    desktopBridge: {
      getCurrentPullRequest,
      openPullRequestUrl,
      getLocalChanges: async () => ({ ok: false, error: { kind: 'failed', message: 'n/a' } })
    }
  })
  useProjectsStore.setState({ projects: [{ id: 'project-1', title: 'Project 1' } as Project] })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useRightPanelStore.setState({ byProjectId: {} })
  useRightPanelStore.getState().toggle('project-1')
  useDevServerStore.setState({ projects: {} })
  useLocalChangesStore.setState({ byProjectId: {} })
  useCurrentPullRequestStore.setState({ byProjectId: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'desktopBridge')
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function renderPanel(): Promise<void> {
  act(() => root.render(<RightPanel />))
  await settle()
}

function header(): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-right-panel-region="header"]')
  if (!found) throw new Error('No header')
  return found
}

function status(): HTMLElement | null {
  return header().querySelector<HTMLElement>('[data-merge-status]')
}

describe('RightPanel pull request header', () => {
  it("asks main for the project's current pull request by id only", async () => {
    await renderPanel()
    expect(getCurrentPullRequest).toHaveBeenCalledWith({ projectId: 'project-1' })
  })

  it('shows the number as a chip, with an open-on-GitHub button beside it', async () => {
    await renderPanel()
    const chip = header().querySelector('[data-pull-request-chip]')
    expect(chip?.textContent).toBe('#42')
    expect(chip?.tagName).not.toBe('BUTTON')
    const open = header().querySelector<HTMLButtonElement>(
      'button[aria-label="Open pull request #42 on GitHub"]'
    )
    expect(open).not.toBeNull()
    expect(chip?.contains(open ?? null)).toBe(false)
    act(() => open?.click())
    expect(openPullRequestUrl).toHaveBeenCalledWith('https://github.com/acme/web/pull/42')
  })

  it.each<[string, Partial<PullRequestDetail>, string]>([
    ['ready', {}, 'Ready to merge'],
    [
      'checks_running',
      { checks: { state: 'pending', items: [check('pending')], truncated: false } },
      'Checks running'
    ],
    [
      'checks_failing',
      { checks: { state: 'failing', items: [check('failing')], truncated: false } },
      'Checks failing'
    ],
    ['conflicts', { mergeability: 'conflicting', mergeStateStatus: 'dirty' }, 'Merge conflicts'],
    ['blocked', { mergeStateStatus: 'blocked' }, 'Blocked'],
    ['draft', { isDraft: true, mergeStateStatus: 'draft' }, 'Draft'],
    ['merged', { state: 'merged', mergedAt: FETCHED_AT }, 'Merged'],
    ['closed', { state: 'closed', closedAt: FETCHED_AT }, 'Closed'],
    ['checking', { mergeability: 'unknown', mergeStateStatus: 'unknown' }, 'Checking mergeability']
  ])('shows the %s state with its icon and text', async (state, overrides, label) => {
    getCurrentPullRequest.mockResolvedValue(ok(detail(overrides)))
    await renderPanel()
    expect(status()?.getAttribute('data-merge-status')).toBe(state)
    expect(status()?.textContent).toBe(label)
    expect(status()?.querySelector('svg')).not.toBeNull()
    expect(header().hasAttribute('data-ready')).toBe(state === 'ready')
  })

  it('tints the header green only when the pull request is ready to merge', async () => {
    await renderPanel()
    expect(header().className).toContain('bg-success/10')
    act(() => root.unmount())
    root = createRoot(container)
    useCurrentPullRequestStore.setState({ byProjectId: {} })
    getCurrentPullRequest.mockResolvedValue(ok(detail({ mergeStateStatus: 'blocked' })))
    await renderPanel()
    expect(header().className).not.toContain('bg-success/10')
  })

  it('shows the branch name when the branch has no pull request', async () => {
    getCurrentPullRequest.mockResolvedValue(ok(null))
    await renderPanel()
    expect(header().querySelector('[data-pull-request-branch]')?.textContent).toBe('feat/header')
    expect(header().textContent).toContain('No pull request')
    expect(status()).toBeNull()
  })

  it('says when HEAD is detached', async () => {
    getCurrentPullRequest.mockResolvedValue(ok(null, null))
    await renderPanel()
    expect(header().textContent).toContain('Detached HEAD')
  })

  it.each<[CurrentPullRequestErrorKind, string]>([
    ['not_a_repository', 'Not a git repository'],
    ['no_github_remote', 'No GitHub remote'],
    ['auth_required', 'Sign in to GitHub to see pull requests'],
    ['auth_invalid', 'Sign in to GitHub to see pull requests'],
    ['rate_limited', 'Something broke.']
  ])('says plainly why there is no pull request: %s', async (kind, message) => {
    getCurrentPullRequest.mockResolvedValue(failure(kind))
    await renderPanel()
    const notice = header().querySelector('[data-pull-request-notice]')
    expect(notice?.textContent).toContain(message)
    expect(header().querySelector('[data-pull-request-chip]')).toBeNull()
  })

  it('shows a quiet placeholder until the first answer arrives', async () => {
    let answer: (response: CurrentPullRequestResponse) => void = () => undefined
    getCurrentPullRequest.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await renderPanel()
    expect(header().querySelector('[data-pull-request-loading]')).not.toBeNull()
    // The store folds later reads into one in flight, so let this one land.
    answer(ok(detail()))
    await settle()
    expect(header().querySelector('[data-pull-request-loading]')).toBeNull()
  })

  it('reads again past the cache when the window regains focus', async () => {
    await renderPanel()
    getCurrentPullRequest.mockResolvedValue(
      ok(detail({ number: 43, url: 'https://github.com/acme/web/pull/43' }))
    )
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(getCurrentPullRequest).toHaveBeenLastCalledWith({
      projectId: 'project-1',
      refresh: true
    })
    expect(header().querySelector('[data-pull-request-chip]')?.textContent).toBe('#43')
  })

  it('picks up a branch switched elsewhere on its next read', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await renderPanel()
    getCurrentPullRequest.mockResolvedValue(ok(null, 'fix/other'))
    await act(async () => {
      vi.advanceTimersByTime(PULL_REQUEST_HEADER_REFRESH_INTERVAL_MS)
    })
    await settle()
    expect(header().querySelector('[data-pull-request-branch]')?.textContent).toBe('fix/other')
  })
})
