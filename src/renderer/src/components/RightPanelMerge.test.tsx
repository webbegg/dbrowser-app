// @vitest-environment jsdom
// The right panel header's Merge button, rendered with the whole panel and a
// fake desktop bridge that answers `getCurrentPullRequest` and `mergePullRequest`.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type {
  CurrentPullRequestInput,
  CurrentPullRequestResponse
} from '@shared/contracts/currentPullRequest'
import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import type {
  PullRequestMergeInput,
  PullRequestMergeResponse
} from '@shared/contracts/pullRequestMerge'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useCurrentPullRequestStore } from '@renderer/currentPullRequestStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanel } from './RightPanel'
import { check, detail as baseDetail, FETCHED_AT } from './rightPanel/pullRequestHeader.fixture'

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select({ projectId: 'project-1' })
}))

vi.mock('./terminal/TerminalView', () => ({
  TerminalView: () => <div />
}))

const HEAD = 'a'.repeat(40)

function detail(overrides: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return baseDetail({ projectId: 'project-1', ...overrides })
}

function ok(pullRequest: PullRequestDetail | null): CurrentPullRequestResponse {
  return {
    ok: true,
    branch: 'feat/header',
    repository: 'acme/web',
    pullRequest,
    fetchedAt: FETCHED_AT
  }
}

const MERGED = detail({ state: 'merged', mergedAt: FETCHED_AT })
const FAILING = {
  checks: { state: 'failing', items: [check('failing')], truncated: false }
} as const
const RUNNING = {
  checks: { state: 'pending', items: [check('pending')], truncated: false }
} as const

let root: Root
let container: HTMLDivElement
let getCurrentPullRequest: ReturnType<
  typeof vi.fn<(input: CurrentPullRequestInput) => Promise<CurrentPullRequestResponse>>
>
let mergePullRequest: ReturnType<
  typeof vi.fn<(input: PullRequestMergeInput) => Promise<PullRequestMergeResponse>>
>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  getCurrentPullRequest = vi.fn(async () => ok(detail()))
  mergePullRequest = vi.fn(async () => {
    // GitHub merged it: the next read of the branch says so.
    getCurrentPullRequest.mockResolvedValue(ok(MERGED))
    return { ok: true, sha: 'd'.repeat(40) } as const
  })
  Object.assign(window, {
    desktopBridge: {
      getCurrentPullRequest,
      mergePullRequest,
      openPullRequestUrl: async () => undefined,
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
  Reflect.deleteProperty(window, 'desktopBridge')
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
  })
}

async function renderPanel(pullRequest: PullRequestDetail = detail()): Promise<void> {
  getCurrentPullRequest.mockResolvedValue(ok(pullRequest))
  act(() => root.render(<RightPanel />))
  await settle()
}

function header(): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-right-panel-region="header"]')
  if (!found) throw new Error('No header')
  return found
}

function mergeButton(): HTMLButtonElement {
  const found = header().querySelector<HTMLButtonElement>('[data-merge-button]')
  if (!found) throw new Error('No Merge button')
  return found
}

function status(): string | null {
  return header().querySelector('[data-merge-status]')?.getAttribute('data-merge-status') ?? null
}

function dialogButton(text: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === text
  )
  if (!found) throw new Error(`No ${text} button`)
  return found
}

async function click(button: HTMLButtonElement): Promise<void> {
  await act(async () => button.click())
  await settle()
}

describe('RightPanel Merge button', () => {
  it('squash-merges the pull request on screen, then shows it merged', async () => {
    await renderPanel()
    expect(mergeButton().textContent).toContain('Merge')
    expect(mergeButton().disabled).toBe(false)

    await click(mergeButton())

    expect(mergePullRequest).toHaveBeenCalledExactlyOnceWith({
      projectId: 'project-1',
      repository: 'acme/web',
      number: 42,
      headSha: HEAD
    })
    expect(getCurrentPullRequest).toHaveBeenLastCalledWith({
      projectId: 'project-1',
      refresh: true
    })
    expect(status()).toBe('merged')
    expect(header().textContent).toContain('Merged')
  })

  it.each<[string, Partial<PullRequestDetail>]>([
    ['conflicts', { mergeability: 'conflicting', mergeStateStatus: 'dirty' }],
    ['draft', { isDraft: true, mergeStateStatus: 'draft' }],
    ['merged', { state: 'merged', mergedAt: FETCHED_AT }],
    ['closed', { state: 'closed', closedAt: FETCHED_AT }]
  ])('is disabled for a pull request in the %s state', async (state, overrides) => {
    await renderPanel(detail(overrides))
    expect(status()).toBe(state)
    expect(mergeButton().disabled).toBe(true)
    expect(mergeButton().title).not.toBe('')
    await click(mergeButton())
    expect(mergePullRequest).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<PullRequestDetail>]>([
    ['blocked', { mergeStateStatus: 'blocked' }],
    ['checking', { mergeability: 'unknown', mergeStateStatus: 'unknown' }]
  ])('leaves the %s state to GitHub, merging without asking', async (state, overrides) => {
    await renderPanel(detail(overrides))
    expect(status()).toBe(state)
    await click(mergeButton())
    expect(mergePullRequest).toHaveBeenCalledTimes(1)
  })

  it.each<[string, Partial<PullRequestDetail>, string]>([
    ['failing', FAILING, 'Merge with failing checks?'],
    ['running', RUNNING, 'Merge before checks finish?']
  ])(
    'asks first while checks are %s, and cancelling does not merge',
    async (_, overrides, title) => {
      await renderPanel(detail(overrides))
      expect(mergeButton().disabled).toBe(false)

      await click(mergeButton())
      expect(document.body.textContent).toContain(title)
      expect(mergePullRequest).not.toHaveBeenCalled()

      await click(dialogButton('Cancel'))
      expect(document.body.textContent).not.toContain(title)
      expect(mergePullRequest).not.toHaveBeenCalled()
    }
  )

  it('merges once the confirmation is accepted', async () => {
    await renderPanel(detail(FAILING))
    await click(mergeButton())
    await click(dialogButton('Merge anyway'))
    expect(mergePullRequest).toHaveBeenCalledTimes(1)
    expect(status()).toBe('merged')
  })

  it("shows GitHub's reason when it refuses the merge, and the header keeps the pull request open", async () => {
    mergePullRequest.mockResolvedValue({
      ok: false,
      error: {
        kind: 'refused',
        message: 'GitHub refused the merge: At least 1 approving review is required.'
      }
    })
    await renderPanel(detail({ mergeStateStatus: 'blocked' }))
    await click(mergeButton())

    const error = document.body.querySelector('[data-merge-error]')
    expect(error?.textContent).toContain(
      'GitHub refused the merge: At least 1 approving review is required.'
    )
    expect(status()).toBe('blocked')
    expect(mergeButton().disabled).toBe(false)

    await click(dialogButton('OK'))
    expect(document.body.querySelector('[data-merge-error]')).toBeNull()
    expect(status()).toBe('blocked')
  })

  it('shows an error when the desktop app could not be reached', async () => {
    mergePullRequest.mockRejectedValue(
      new Error("Error invoking remote method 'desktop:merge-pull-request': Error: boom")
    )
    await renderPanel()
    await click(mergeButton())
    expect(document.body.querySelector('[data-merge-error]')?.textContent).toContain('boom')
    expect(status()).toBe('ready')
  })

  it('disables the button while the merge is under way', async () => {
    let answer: (response: PullRequestMergeResponse) => void = () => undefined
    mergePullRequest.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await renderPanel()
    await click(mergeButton())
    expect(mergeButton().disabled).toBe(true)
    expect(mergeButton().textContent).toContain('Merging')
    await click(mergeButton())
    expect(mergePullRequest).toHaveBeenCalledTimes(1)
    getCurrentPullRequest.mockResolvedValue(ok(MERGED))
    answer({ ok: true, sha: null })
    await settle()
    expect(status()).toBe('merged')
  })

  it('shows the merge even when a read of the branch started before it landed', async () => {
    await renderPanel()
    let answerStale: (response: CurrentPullRequestResponse) => void = () => undefined
    // A read in flight from before the merge, still saying the pull request is open.
    getCurrentPullRequest.mockReturnValueOnce(new Promise((resolve) => (answerStale = resolve)))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await click(mergeButton())
    answerStale(ok(detail()))
    await settle()
    await settle()
    expect(status()).toBe('merged')
    expect(getCurrentPullRequest).toHaveBeenLastCalledWith({
      projectId: 'project-1',
      refresh: true
    })
  })
})
