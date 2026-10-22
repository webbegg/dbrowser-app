// @vitest-environment jsdom
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PullRequestListEmptyState } from './PullRequestListEmptyState'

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

type Props = ComponentProps<typeof PullRequestListEmptyState>

async function render(patch: Partial<Props> = {}): Promise<Props> {
  const props: Props = {
    query: '',
    filtered: false,
    hasProjects: true,
    canLoadMore: false,
    loadingMore: false,
    refreshing: false,
    onClearQuery: vi.fn(),
    onClearFilters: vi.fn(),
    onLoadMore: vi.fn(),
    onRefresh: vi.fn(),
    ...patch
  }
  await act(async () => root.render(<PullRequestListEmptyState {...props} />))
  return props
}

function button(name: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === name
  )
}

const TOKEN_HINT =
  'A private repository shows up here only when your GitHub token has access to it. Check the token’s repository access in Settings → Source control.'

describe('PullRequestListEmptyState', () => {
  it('clears every filter from the filtered empty state', async () => {
    const props = await render({ filtered: true })
    const clear = button('Clear all filters')
    expect(clear).toBeDefined()
    await act(async () => clear?.click())
    expect(props.onClearFilters).toHaveBeenCalledTimes(1)
  })

  it('offers to clear the filters beside a search that found nothing', async () => {
    const props = await render({ query: 'review', filtered: true })
    await act(async () => button('Clear all filters')?.click())
    expect(props.onClearFilters).toHaveBeenCalledTimes(1)
    expect(button('Clear search')).toBeDefined()
  })

  it('leaves the button out when no filter narrows the list', async () => {
    await render({ filtered: false })
    expect(button('Clear all filters')).toBeUndefined()
    await render({ query: 'review', filtered: false })
    expect(button('Clear all filters')).toBeUndefined()
  })

  it('points at the token’s repository access when the list comes back empty', async () => {
    await render({ filtered: true })
    expect(container.textContent).toContain(TOKEN_HINT)
    await render({ filtered: false })
    expect(container.textContent).toContain(TOKEN_HINT)
    await render({ query: 'review' })
    expect(container.textContent).toContain(TOKEN_HINT)
  })

  it('still checks again from the empty state', async () => {
    const props = await render({ filtered: true })
    await act(async () => button('Check again')?.click())
    expect(props.onRefresh).toHaveBeenCalledTimes(1)
  })

  it('keeps the no-projects state free of filter and token advice', async () => {
    await render({ hasProjects: false, filtered: true })
    expect(container.textContent).toContain('No projects in this workspace')
    expect(button('Clear all filters')).toBeUndefined()
    expect(container.textContent).not.toContain(TOKEN_HINT)
  })
})
