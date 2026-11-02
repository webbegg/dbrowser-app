// @vitest-environment jsdom
// Opening one changed file's diff from the right panel's Changes tab,
// rendered whole with a fake desktop bridge that answers `getLocalChanges`,
// `getLocalFilePatch` and (with no pull request) `getCurrentPullRequest`. The diff code view is replaced by a stand-in
// that shows the parsed file it was given: its names, change type, and the
// old and new sides' lines.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeViewItem } from '@pierre/diffs'

import type { Project } from '@shared/contracts'
import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import type {
  LocalChangedFile,
  LocalChangesResponse,
  LocalFilePatch,
  LocalFilePatchInput,
  LocalFilePatchResponse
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

vi.mock('./diffs/StyledDiffCodeView', () => ({
  StyledDiffCodeView: (props: { items: ReadonlyArray<CodeViewItem<unknown>> }) => (
    <div data-testid="code-view">
      {props.items.map((item) =>
        item.type === 'diff' ? (
          <div
            key={item.id}
            data-diff-file={item.fileDiff.name}
            data-diff-previous={item.fileDiff.prevName ?? ''}
            data-diff-type={item.fileDiff.type}
            data-diff-old={item.fileDiff.deletionLines.join('').replace(/\n$/, '')}
            data-diff-new={item.fileDiff.additionLines.join('').replace(/\n$/, '')}
          />
        ) : null
      )}
    </div>
  )
}))

function changed(path: string, status: LocalChangedFile['status'], extra = {}): LocalChangedFile {
  return {
    path,
    previousPath: null,
    status,
    additions: 1,
    deletions: 1,
    binary: false,
    ...extra
  }
}

const FILES: LocalChangedFile[] = [
  changed('assets/logo.png', 'modified', { additions: 0, deletions: 0, binary: true }),
  changed('docs/old-notes.md', 'deleted', { additions: 0, deletions: 2 }),
  changed('src/app.ts', 'modified'),
  changed('src/fresh.ts', 'added', { additions: 2, deletions: 0 }),
  changed('src/next.ts', 'renamed', { previousPath: 'src/old.ts' })
]

const PATCHES: Record<string, LocalFilePatch> = {
  'src/app.ts': {
    path: 'src/app.ts',
    previousPath: null,
    status: 'modified',
    binary: false,
    tooLarge: false,
    patch: [
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1111111..2222222 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,3 +1,3 @@',
      ' one',
      '-two',
      '+TWO',
      ' three',
      ''
    ].join('\n')
  },
  'src/fresh.ts': {
    path: 'src/fresh.ts',
    previousPath: null,
    status: 'added',
    binary: false,
    tooLarge: false,
    patch: [
      'diff --git a/src/fresh.ts b/src/fresh.ts',
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      '+++ b/src/fresh.ts',
      '@@ -0,0 +1,2 @@',
      '+x',
      '+y',
      ''
    ].join('\n')
  },
  'docs/old-notes.md': {
    path: 'docs/old-notes.md',
    previousPath: null,
    status: 'deleted',
    binary: false,
    tooLarge: false,
    patch: [
      'diff --git a/docs/old-notes.md b/docs/old-notes.md',
      'deleted file mode 100644',
      'index 4444444..0000000',
      '--- a/docs/old-notes.md',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-gone',
      '-away',
      ''
    ].join('\n')
  },
  'src/next.ts': {
    path: 'src/next.ts',
    previousPath: 'src/old.ts',
    status: 'renamed',
    binary: false,
    tooLarge: false,
    patch: [
      'diff --git a/src/old.ts b/src/next.ts',
      'similarity index 90%',
      'rename from src/old.ts',
      'rename to src/next.ts',
      'index 5555555..6666666 100644',
      '--- a/src/old.ts',
      '+++ b/src/next.ts',
      '@@ -1,2 +1,2 @@',
      ' keep',
      '-before',
      '+after',
      ''
    ].join('\n')
  },
  'assets/logo.png': {
    path: 'assets/logo.png',
    previousPath: null,
    status: 'modified',
    binary: true,
    tooLarge: false,
    patch: null
  }
}

function okChanges(files: LocalChangedFile[]): LocalChangesResponse {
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

function okPatch(path: string): LocalFilePatchResponse {
  const file = PATCHES[path]
  if (!file) throw new Error(`No patch for ${path}`)
  return { ok: true, ...file, fetchedAt: '2026-11-02T00:00:00.000Z' }
}

const NO_PULL_REQUEST: CurrentPullRequestResponse = {
  ok: true,
  branch: 'feature',
  repository: 'acme/app',
  pullRequest: null,
  fetchedAt: '2026-11-02T00:00:00.000Z'
}

let root: Root
let container: HTMLDivElement
let getLocalFilePatch: ReturnType<
  typeof vi.fn<(input: LocalFilePatchInput) => Promise<LocalFilePatchResponse>>
>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  getLocalFilePatch = vi.fn(async ({ path }: LocalFilePatchInput) => okPatch(path))
  Object.assign(window, {
    desktopBridge: {
      getLocalChanges: vi.fn(async () => okChanges(FILES)),
      getLocalFilePatch,
      getCurrentPullRequest: vi.fn(async () => NO_PULL_REQUEST)
    }
  })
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
  Reflect.deleteProperty(window, 'desktopBridge')
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

/** Lets the lazily loaded diff, the bridge's promises and the state updates settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled()
    for (let tick = 0; tick < 4; tick += 1) await Promise.resolve()
  })
}

async function renderPanel(): Promise<void> {
  act(() => root.render(<RightPanel />))
  await settle()
}

function rows(): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-change-row]')]
}

function rowButton(path: string): HTMLButtonElement {
  const row = rows().find((element) => element.getAttribute('title')?.endsWith(path))
  const button = row?.querySelector('button')
  if (!button) throw new Error(`No row for ${path}`)
  return button
}

async function open(path: string): Promise<void> {
  act(() => rowButton(path).click())
  await settle()
}

function backButton(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Back to changes"]')
  if (!button) throw new Error('No back control')
  return button
}

function diffFile(): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-diff-file]')
}

function content(): string {
  return container.querySelector('[data-right-panel-region="file-content"]')?.textContent ?? ''
}

function listScroller(): HTMLElement {
  const scroller = container.querySelector<HTMLElement>('[data-changes-list]')
  if (!scroller) throw new Error('No changes list')
  return scroller
}

describe('RightPanel Changes tab: opening a file’s diff', () => {
  it('loads the clicked file’s patch by project id and path, and shows its diff in place of the list', async () => {
    await renderPanel()
    await open('src/app.ts')

    expect(getLocalFilePatch).toHaveBeenCalledWith({ projectId: 'project-1', path: 'src/app.ts' })
    expect(rows()).toHaveLength(0)
    expect(diffFile()?.getAttribute('data-diff-file')).toBe('src/app.ts')
    expect(diffFile()?.getAttribute('data-diff-old')).toBe('one\ntwo\nthree')
    expect(diffFile()?.getAttribute('data-diff-new')).toBe('one\nTWO\nthree')
    expect(container.querySelector('[data-change-diff-header]')?.textContent).toContain('app.ts')
  })

  it.each([
    ['an untracked file', 'src/fresh.ts', 'new', '', '', 'x\ny'],
    ['a deleted file', 'docs/old-notes.md', 'deleted', '', 'gone\naway', ''],
    ['a renamed file', 'src/next.ts', 'rename-changed', 'src/old.ts', 'keep\nbefore', 'keep\nafter']
  ])('shows the diff of %s', async (_case, path, type, previous, oldSide, newSide) => {
    await renderPanel()
    await open(path)

    expect(diffFile()?.getAttribute('data-diff-file')).toBe(path)
    expect(diffFile()?.getAttribute('data-diff-type')).toBe(type)
    expect(diffFile()?.getAttribute('data-diff-previous')).toBe(previous)
    expect(diffFile()?.getAttribute('data-diff-old')).toBe(oldSide)
    expect(diffFile()?.getAttribute('data-diff-new')).toBe(newSide)
  })

  it('returns to the list with the back control, where it was scrolled to', async () => {
    await renderPanel()
    listScroller().scrollTop = 120
    await open('src/next.ts')

    act(() => backButton().click())
    await settle()

    expect(diffFile()).toBeNull()
    expect(rows()).toHaveLength(FILES.length)
    expect(listScroller().scrollTop).toBe(120)
  })

  it('opens a file’s diff from the tree view too, and goes back to the tree', async () => {
    useRightPanelStore.getState().setChangesView('project-1', 'tree')
    await renderPanel()
    const treeFile = (path: string): HTMLButtonElement | undefined =>
      [...container.querySelectorAll<HTMLButtonElement>('button[data-tree-row]')].find((row) =>
        row.title.endsWith(path)
      )

    act(() => treeFile('src/next.ts')?.click())
    await settle()

    expect(getLocalFilePatch).toHaveBeenCalledWith({ projectId: 'project-1', path: 'src/next.ts' })
    expect(diffFile()?.getAttribute('data-diff-file')).toBe('src/next.ts')
    expect(container.querySelector('[aria-label="Changed files tree"]')).toBeNull()

    act(() => backButton().click())
    await settle()

    expect(diffFile()).toBeNull()
    expect(container.querySelector('[aria-label="Changed files tree"]')).not.toBeNull()
    expect(treeFile('src/app.ts')).toBeDefined()
  })

  it('shows a binary file notice instead of a diff', async () => {
    await renderPanel()
    await open('assets/logo.png')

    expect(container.querySelector('[data-testid="code-view"]')).toBeNull()
    expect(content()).toContain('Binary file')
  })

  it('shows an inline error when main cannot read the patch, and keeps the panel working', async () => {
    getLocalFilePatch.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'not_changed', message: 'The file has no changes any more.' }
    })
    await renderPanel()
    await open('src/app.ts')

    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('The file has no changes any more.')
    expect(diffFile()).toBeNull()

    act(() => backButton().click())
    await settle()
    expect(rows()).toHaveLength(FILES.length)
    await open('src/app.ts')
    expect(diffFile()?.getAttribute('data-diff-file')).toBe('src/app.ts')
  })

  it('shows an inline error when the call is rejected, and tries again on request', async () => {
    getLocalFilePatch.mockRejectedValueOnce(new Error('IPC broke'))
    await renderPanel()
    await open('src/app.ts')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('IPC broke')
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Try again'
    )
    act(() => retry?.click())
    await settle()

    expect(getLocalFilePatch).toHaveBeenCalledTimes(2)
    expect(diffFile()?.getAttribute('data-diff-file')).toBe('src/app.ts')
  })
})
