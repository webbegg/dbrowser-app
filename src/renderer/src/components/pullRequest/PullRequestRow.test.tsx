// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestListEntry } from '@shared/contracts'
import { PullRequestRow } from './PullRequestRow'

let root: Root
let container: HTMLDivElement

const ENTRY: PullRequestListEntry = {
  provider: 'github',
  host: 'github.com',
  projectId: 'p1',
  projectTitle: 'Project',
  repository: 'owner/repo',
  number: 7,
  title: 'Add the detail panel',
  url: 'https://github.com/owner/repo/pull/7',
  author: { login: 'octocat', name: null, avatarUrl: null },
  headBranch: 'feat/detail',
  baseBranch: 'main',
  state: 'open',
  isDraft: false,
  mergeability: 'mergeable',
  additions: 1,
  deletions: 1,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-02T00:00:00Z',
  viewerReviewRequested: false,
  labels: []
}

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

async function render(selected = false): Promise<{
  onSelect: ReturnType<typeof vi.fn>
  onOpenOnGitHub: ReturnType<typeof vi.fn>
}> {
  const onSelect = vi.fn()
  const onOpenOnGitHub = vi.fn()
  await act(async () =>
    root.render(
      <PullRequestRow
        entry={ENTRY}
        showRepository
        selected={selected}
        onSelect={onSelect}
        onOpenOnGitHub={onOpenOnGitHub}
      />
    )
  )
  return { onSelect, onOpenOnGitHub }
}

function rowButton(): HTMLButtonElement | null {
  return container.querySelector('button[title="Show #7"]')
}

async function press(element: Element | null): Promise<void> {
  expect(element).not.toBeNull()
  await act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

describe('PullRequestRow', () => {
  it('selects the pull request when the row is pressed (Enter on a button presses it too)', async () => {
    const { onSelect, onOpenOnGitHub } = await render()
    expect(rowButton()?.tagName).toBe('BUTTON')
    await press(rowButton())
    expect(onSelect).toHaveBeenCalledWith(ENTRY)
    expect(onOpenOnGitHub).not.toHaveBeenCalled()
  })

  it('still opens the pull request on GitHub from the row', async () => {
    const { onSelect, onOpenOnGitHub } = await render()
    await press(container.querySelector('button[aria-label="Open #7 on GitHub"]'))
    expect(onOpenOnGitHub).toHaveBeenCalledWith(ENTRY)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('marks the open row as the current one', async () => {
    await render(true)
    expect(rowButton()?.getAttribute('aria-current')).toBe('true')
    await render(false)
    expect(rowButton()?.hasAttribute('aria-current')).toBe(false)
  })
})
