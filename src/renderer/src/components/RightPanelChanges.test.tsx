// @vitest-environment jsdom
// The right panel's Changes tab, rendered whole with a fake desktop bridge
// that answers `getLocalChanges`.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type {
  LocalChangedFile,
  LocalChangesErrorKind,
  LocalChangesInput,
  LocalChangesResponse
} from '@shared/contracts/localChanges'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanel } from './RightPanel'

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select({ projectId: 'project-1' })
}))

vi.mock('./terminal/TerminalView', () => ({
  TerminalView: () => <div />
}))

const FILES: LocalChangedFile[] = [
  {
    path: 'README.md',
    previousPath: null,
    status: 'added',
    additions: 12,
    deletions: 0,
    binary: false
  },
  {
    path: 'assets/images/logo.png',
    previousPath: null,
    status: 'deleted',
    additions: 0,
    deletions: 0,
    binary: true
  },
  {
    path: 'src/components/App.tsx',
    previousPath: null,
    status: 'modified',
    additions: 1234,
    deletions: 5,
    binary: false
  },
  {
    path: 'src/next.ts',
    previousPath: 'src/old.ts',
    status: 'renamed',
    additions: 0,
    deletions: 0,
    binary: false
  }
]

function ok(files: LocalChangedFile[]): LocalChangesResponse {
  return {
    ok: true,
    branch: 'feature',
    defaultBranch: 'main',
    defaultBranchRef: 'origin/main',
    mergeBase: 'abc123',
    files,
    fetchedAt: '2026-11-02T00:00:00.000Z'
  }
}

function failure(
  kind: LocalChangesErrorKind,
  message = 'Something went wrong.'
): LocalChangesResponse {
  return { ok: false, error: { kind, message } }
}

let root: Root
let container: HTMLDivElement
let getLocalChanges: ReturnType<
  typeof vi.fn<(input: LocalChangesInput) => Promise<LocalChangesResponse>>
>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  getLocalChanges = vi.fn(async () => ok(FILES))
  Object.assign(window, { desktopBridge: { getLocalChanges } })
  useProjectsStore.setState({ projects: [{ id: 'project-1', title: 'Project 1' } as Project] })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useRightPanelStore.setState({ byProjectId: {} })
  useRightPanelStore.getState().toggle('project-1')
  useDevServerStore.setState({ projects: {} })
  useLocalChangesStore.setState({ byProjectId: {} })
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

/** Lets the bridge's promise and the store update settle. */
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

function tab(name: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((element) =>
    element.textContent?.startsWith(name)
  )
  if (!found) throw new Error(`No ${name} tab`)
  return found
}

function rows(): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-change-row]')]
}

function part(row: HTMLElement, name: string): string {
  return row.querySelector(`[data-change-${name}]`)?.textContent ?? ''
}

function content(): string {
  return container.querySelector('[data-right-panel-region="file-content"]')?.textContent ?? ''
}

describe('RightPanel Changes tab', () => {
  it('asks main for the project by id only, and shows the count on the tab label', async () => {
    await renderPanel()

    expect(getLocalChanges).toHaveBeenCalledWith({ projectId: 'project-1' })
    expect(tab('Changes').getAttribute('aria-selected')).toBe('true')
    expect(tab('Changes').querySelector('[data-changes-count]')?.textContent).toBe('4')
  })

  it('shows each file with its dimmed directory, file name, line counts and status badge', async () => {
    await renderPanel()

    expect(
      rows().map((row) => ({
        directory: part(row, 'directory'),
        name: part(row, 'name'),
        stat: part(row, 'stat'),
        badge: part(row, 'badge'),
        status: row.querySelector('[data-change-badge]')?.getAttribute('aria-label')
      }))
    ).toEqual([
      { directory: '', name: 'README.md', stat: '+12-0', badge: 'A', status: 'Added' },
      {
        directory: 'assets/images/',
        name: 'logo.png',
        stat: '',
        badge: 'D',
        status: 'Deleted'
      },
      {
        directory: 'src/components/',
        name: 'App.tsx',
        stat: '+1,234-5',
        badge: 'M',
        status: 'Modified'
      },
      { directory: 'src/', name: 'next.ts', stat: '', badge: 'R', status: 'Renamed' }
    ])
    const directory = rows()[2]?.querySelector('[data-change-directory]')
    expect(directory?.className).toContain('text-muted-foreground')
    expect(directory?.getAttribute('title')).toBe('src/components/')
  })

  it('shows "No changes" when the branch matches the default branch', async () => {
    getLocalChanges.mockResolvedValue(ok([]))
    await renderPanel()

    expect(rows()).toHaveLength(0)
    expect(content()).toContain('No changes')
    expect(content()).toContain('main')
    expect(tab('Changes').querySelector('[data-changes-count]')).toBeNull()
  })

  it.each([
    ['not_a_repository', 'Not a git repository'],
    ['no_default_branch', 'No default branch'],
    ['git_unavailable', 'Git is not available'],
    ['timeout', 'Git took too long'],
    ['failed', 'Could not read changes'],
    ['project_not_found', 'Could not read changes']
  ] as const)('explains the %s error', async (kind, title) => {
    getLocalChanges.mockResolvedValue(failure(kind, 'Details from main.'))
    await renderPanel()

    expect(rows()).toHaveLength(0)
    expect(content()).toContain(title)
    expect(tab('Changes').querySelector('[data-changes-count]')).toBeNull()
  })

  it('explains a call that main rejected', async () => {
    getLocalChanges.mockRejectedValue(new Error('IPC broke'))
    await renderPanel()

    expect(content()).toContain('Could not read changes')
    expect(content()).toContain('IPC broke')
  })

  it('shows changes made while the tab is visible, without a manual reload', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    getLocalChanges.mockResolvedValueOnce(ok([]))
    await renderPanel()
    expect(content()).toContain('No changes')

    getLocalChanges.mockResolvedValueOnce(ok(FILES.slice(0, 1)))
    await act(async () => {
      vi.advanceTimersByTime(5_000)
    })
    await settle()
    expect(rows().map((row) => part(row, 'name'))).toEqual(['README.md'])

    getLocalChanges.mockResolvedValueOnce(ok(FILES.slice(0, 2)))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(rows().map((row) => part(row, 'name'))).toEqual(['README.md', 'logo.png'])
  })

  it('reads once when the panel opens on the Changes tab', async () => {
    await renderPanel()
    expect(getLocalChanges).toHaveBeenCalledTimes(1)
  })

  it('keeps the Changes count fresh while another file tab is shown, and reads when Changes is shown', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await renderPanel()
    act(() => tab('Checks').click())
    await settle()

    getLocalChanges.mockResolvedValue(ok(FILES.slice(0, 1)))
    await act(async () => {
      vi.advanceTimersByTime(5_000)
    })
    await settle()
    expect(tab('Changes').querySelector('[data-changes-count]')?.textContent).toBe('1')

    getLocalChanges.mockResolvedValue(ok(FILES.slice(0, 2)))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(tab('Changes').querySelector('[data-changes-count]')?.textContent).toBe('2')

    const before = getLocalChanges.mock.calls.length
    act(() => tab('Changes').click())
    await settle()
    expect(getLocalChanges.mock.calls.length).toBe(before + 1)
  })
})
