// @vitest-environment jsdom
// The right panel's All files tab (the project's files as a tree, and one
// file's contents read only) and the list/tree toggle of the Changes tab,
// rendered whole with a fake desktop bridge.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type { LocalChangedFile, LocalChangesResponse } from '@shared/contracts/localChanges'
import type {
  ProjectFileInput,
  ProjectFileResponse,
  ProjectFilesInput,
  ProjectFilesResponse
} from '@shared/contracts/projectFiles'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { useProjectFileListStore, useProjectFilesStore } from '@renderer/projectFilesStore'
import { useProjectsStore } from '@renderer/projectsStore'
import {
  RIGHT_PANEL_STORAGE_KEY,
  selectProjectRightPanel,
  useRightPanelStore
} from '@renderer/rightPanelStore'
import { RightPanel } from './RightPanel'

const routerMocks = vi.hoisted(() => ({ params: { projectId: 'project-1' } }))

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select(routerMocks.params)
}))

vi.mock('./terminal/TerminalView', () => ({
  TerminalView: () => <div />
}))

const PROJECT_FILES = [
  '.gitignore',
  'README.md',
  'docs/guide/intro.md',
  'src/app.ts',
  'src/components/App.tsx',
  'src/components/Button.tsx'
]

function listed(files: string[], truncated = false): ProjectFilesResponse {
  return { ok: true, files, truncated, fetchedAt: '2026-11-02T00:00:00.000Z' }
}

function text(path: string, body: string): ProjectFileResponse {
  return {
    ok: true,
    path,
    size: body.length,
    content: { kind: 'text', text: body },
    fetchedAt: '2026-11-02T00:00:00.000Z'
  }
}

const CHANGES: LocalChangedFile[] = [
  {
    path: 'README.md',
    previousPath: null,
    status: 'modified',
    additions: 2,
    deletions: 1,
    binary: false
  },
  {
    path: 'src/components/App.tsx',
    previousPath: null,
    status: 'added',
    additions: 10,
    deletions: 0,
    binary: false
  },
  {
    path: 'src/main.ts',
    previousPath: null,
    status: 'deleted',
    additions: 0,
    deletions: 4,
    binary: false
  }
]

const CHANGES_RESPONSE: LocalChangesResponse = {
  ok: true,
  branch: 'feature',
  defaultBranch: 'main',
  defaultBranchRef: 'origin/main',
  mergeBase: 'abc123',
  files: CHANGES,
  fetchedAt: '2026-11-02T00:00:00.000Z'
}

let root: Root
let container: HTMLDivElement
let listProjectFiles: ReturnType<
  typeof vi.fn<(input: ProjectFilesInput) => Promise<ProjectFilesResponse>>
>
let readProjectFile: ReturnType<
  typeof vi.fn<(input: ProjectFileInput) => Promise<ProjectFileResponse>>
>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  routerMocks.params.projectId = 'project-1'
  listProjectFiles = vi.fn(async () => listed(PROJECT_FILES))
  readProjectFile = vi.fn(async ({ path }) => text(path, 'line one\nline two\n'))
  Object.assign(window, {
    desktopBridge: {
      getLocalChanges: vi.fn(async () => CHANGES_RESPONSE),
      listProjectFiles,
      readProjectFile
    }
  })
  useProjectsStore.setState({
    projects: [
      { id: 'project-1', title: 'Project 1' } as Project,
      { id: 'project-2', title: 'Project 2' } as Project
    ]
  })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useRightPanelStore.setState({ byProjectId: {} })
  useRightPanelStore.getState().toggle('project-1')
  useDevServerStore.setState({ projects: {} })
  useLocalChangesStore.setState({ byProjectId: {} })
  useProjectFileListStore.setState({ byProjectId: {} })
  useProjectFilesStore.setState({ openFiles: {} })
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

async function showAllFiles(): Promise<void> {
  await renderPanel()
  act(() => tab('All files').click())
  await settle()
}

function content(): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-right-panel-region="file-content"]')
  if (!found) throw new Error('No file content')
  return found
}

/** The tree's visible rows, as `name` for a file and `name/` (open) or `name/+` (closed) for a folder. */
function treeRows(label: string): string[] {
  const tree = content().querySelector(`[aria-label="${label}"]`)
  return [...(tree?.querySelectorAll<HTMLElement>('[data-tree-row]') ?? [])].map((row) => {
    const name = row.querySelector('[data-tree-name]')?.textContent ?? ''
    const expanded = row.getAttribute('aria-expanded')
    return expanded === null ? name : expanded === 'true' ? `${name}/` : `${name}/+`
  })
}

function treeRow(label: string, name: string): HTMLElement {
  const tree = content().querySelector(`[aria-label="${label}"]`)
  const found = [...(tree?.querySelectorAll<HTMLElement>('[data-tree-row]') ?? [])].find(
    (row) => row.querySelector('[data-tree-name]')?.textContent === name
  )
  if (!found) throw new Error(`No ${name} row`)
  return found
}

async function openFile(name: string): Promise<void> {
  act(() => treeRow('Project files', name).click())
  await settle()
}

describe('RightPanel All files tab', () => {
  it("asks main for the project's files by id only, and shows them as a collapsed tree", async () => {
    await showAllFiles()

    expect(listProjectFiles).toHaveBeenCalledWith({ projectId: 'project-1' })
    expect(treeRows('Project files')).toEqual(['docs/guide/+', 'src/+', '.gitignore', 'README.md'])
  })

  it('opens and closes folders', async () => {
    await showAllFiles()

    act(() => treeRow('Project files', 'src').click())
    expect(treeRows('Project files')).toEqual([
      'docs/guide/+',
      'src/',
      'components/+',
      'app.ts',
      '.gitignore',
      'README.md'
    ])

    act(() => treeRow('Project files', 'components').click())
    expect(treeRows('Project files')).toContain('Button.tsx')

    act(() => treeRow('Project files', 'src').click())
    expect(treeRows('Project files')).toEqual(['docs/guide/+', 'src/+', '.gitignore', 'README.md'])
  })

  it("shows a file's contents read only, with a back control to the tree", async () => {
    await showAllFiles()
    act(() => treeRow('Project files', 'src').click())

    await openFile('app.ts')

    expect(readProjectFile).toHaveBeenCalledWith({ projectId: 'project-1', path: 'src/app.ts' })
    const view = content().querySelector('[data-file-view]')
    expect(view?.querySelector('[data-file-view-path]')?.textContent).toContain('src/app.ts')
    expect(view?.querySelector('[data-file-view-text]')?.textContent).toBe('line one\nline two\n')
    expect(view?.querySelector('[data-file-view-gutter]')?.textContent).toBe('1\n2')
    expect(view?.querySelector('textarea, [contenteditable="true"], input')).toBeNull()
    expect(treeRows('Project files')).toEqual([])

    act(() => content().querySelector<HTMLElement>('[aria-label="Back to all files"]')?.click())
    expect(content().querySelector('[data-file-view]')).toBeNull()
    // The folder the reader opened stays open.
    expect(treeRows('Project files')).toContain('app.ts')
  })

  it.each([
    [
      'a binary file',
      { kind: 'binary' } as const,
      'Binary file',
      'This file is binary and is not shown.'
    ],
    [
      'a file over the size limit',
      { kind: 'too_large', limit: 1024 * 1024 } as const,
      'File too large',
      'This file is over 1 MB and is not shown.'
    ]
  ])('shows a notice instead of %s', async (_label, fileContent, title, description) => {
    readProjectFile.mockResolvedValue({
      ok: true,
      path: 'README.md',
      size: 2_000_000,
      content: fileContent,
      fetchedAt: '2026-11-02T00:00:00.000Z'
    })
    await showAllFiles()

    await openFile('README.md')

    const view = content().querySelector('[data-file-view]')
    expect(view?.querySelector('[data-file-view-text]')).toBeNull()
    expect(view?.textContent).toContain(title)
    expect(view?.textContent).toContain(description)
  })

  it("explains a read that main refused, with main's message", async () => {
    readProjectFile.mockResolvedValue({
      ok: false,
      error: { kind: 'outside_workspace', message: 'The path leads outside the project folder.' }
    })
    await showAllFiles()

    await openFile('README.md')

    const view = content().querySelector('[data-file-view]')
    expect(view?.textContent).toContain('Cannot show this file')
    expect(view?.textContent).toContain('The path leads outside the project folder.')
  })

  it('explains a project that is not a git repository', async () => {
    listProjectFiles.mockResolvedValue({
      ok: false,
      error: { kind: 'not_a_repository', message: 'Not a repo.' }
    })
    await showAllFiles()

    expect(content().textContent).toContain('Not a git repository')
  })

  it('says when the list stops short of every file', async () => {
    listProjectFiles.mockResolvedValue(listed(PROJECT_FILES, true))
    await showAllFiles()

    expect(content().textContent).toContain('Showing the first 6 files.')
  })
})

describe('RightPanel list/tree toggle', () => {
  function toggle(view: 'List' | 'Tree'): HTMLElement {
    const found = container.querySelector<HTMLElement>(
      `[data-right-panel-region="file-tabs"] [aria-label="${view} view"]`
    )
    if (!found) throw new Error(`No ${view} toggle`)
    return found
  }

  function changeRowNames(): string[] {
    return [...content().querySelectorAll('[data-change-row] [data-change-name]')].map(
      (name) => name.textContent ?? ''
    )
  }

  it('shows Changes as a flat list by default', async () => {
    await renderPanel()

    expect(toggle('List').getAttribute('aria-pressed')).toBe('true')
    expect(changeRowNames()).toEqual(['README.md', 'App.tsx', 'main.ts'])
    expect(content().querySelector('[aria-label="Changed files tree"]')).toBeNull()
  })

  it('switches Changes to an open folder tree whose rows keep their stats and badges', async () => {
    await renderPanel()

    act(() => toggle('Tree').click())

    expect(toggle('Tree').getAttribute('aria-pressed')).toBe('true')
    expect(treeRows('Changed files tree')).toEqual([
      'src/',
      'components/',
      'App.tsx',
      'main.ts',
      'README.md'
    ])
    const app = treeRow('Changed files tree', 'App.tsx')
    expect(app.querySelector('[data-change-stat]')?.textContent).toBe('+10-0')
    expect(app.querySelector('[data-change-badge]')?.getAttribute('aria-label')).toBe('Added')

    act(() => treeRow('Changed files tree', 'src').click())
    expect(treeRows('Changed files tree')).toEqual(['src/+', 'README.md'])

    act(() => toggle('List').click())
    expect(changeRowNames()).toEqual(['README.md', 'App.tsx', 'main.ts'])
  })

  it('remembers the choice per project, across a reload', async () => {
    await renderPanel()
    act(() => toggle('Tree').click())

    const layout = (projectId: string): string =>
      selectProjectRightPanel(useRightPanelStore.getState(), projectId).changesView
    expect(layout('project-1')).toBe('tree')
    expect(layout('project-2')).toBe('list')
    const stored = JSON.parse(window.localStorage.getItem(RIGHT_PANEL_STORAGE_KEY) ?? 'null')
    expect(stored.state.byProjectId['project-1'].changesView).toBe('tree')

    routerMocks.params.projectId = 'project-2'
    useActiveWorkspaceStore.setState({ activeProjectId: 'project-2' })
    useRightPanelStore.getState().toggle('project-2')
    await renderPanel()
    expect(toggle('List').getAttribute('aria-pressed')).toBe('true')
    expect(changeRowNames()).toEqual(['README.md', 'App.tsx', 'main.ts'])
  })
})
