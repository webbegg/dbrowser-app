// @vitest-environment jsdom
// The Changes tab on a repository with no commits yet, rendered from a
// stored answer: there is no branch to compare with, so the tab says so.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { LocalChangedFile, LocalChangesResponse } from '@shared/contracts/localChanges'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { ChangesTab } from './ChangesTab'

function unborn(files: LocalChangedFile[]): LocalChangesResponse {
  return {
    ok: true,
    branch: 'master',
    defaultBranch: '',
    defaultBranchRef: '',
    mergeBase: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
    noCommits: true,
    files,
    fetchedAt: '2026-11-07T00:00:00.000Z'
  }
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  useLocalChangesStore.setState({ byProjectId: {} })
})

function renderWith(response: LocalChangesResponse): void {
  useLocalChangesStore.setState({
    byProjectId: { 'project-1': { response, loadError: null, loading: false } }
  })
  act(() => root.render(<ChangesTab projectId="project-1" />))
}

describe('ChangesTab with no commits yet', () => {
  it('titles an empty repository "No commits yet"', () => {
    renderWith(unborn([]))

    expect(container.textContent).toContain('No commits yet')
    expect(container.querySelector('[data-change-row]')).toBeNull()
  })

  it('notes "No commits yet" above the files instead of comparing with a branch', () => {
    renderWith(
      unborn([
        {
          path: 'src/app.ts',
          previousPath: null,
          status: 'added',
          additions: 2,
          deletions: 0,
          binary: false
        }
      ])
    )

    expect(container.querySelector('[data-changes-notice]')?.textContent).toBe('No commits yet')
    expect(container.querySelectorAll('[data-change-row]')).toHaveLength(1)
  })
})
