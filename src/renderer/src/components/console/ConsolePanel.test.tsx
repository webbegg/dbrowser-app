// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import type {
  PreviewConsoleBatch,
  PreviewConsoleEntry,
  PreviewConsoleLevel,
  PreviewConsoleRead,
  PreviewConsoleReadInput
} from '@shared/contracts/previewConsole'
import { useConsoleLogStore } from '@renderer/consoleLogStore'
import { EMPTY_PROJECT_LOG, unseenLogEntries } from '@renderer/logStore.logic'
import { usePreviewStore } from '@renderer/previewStore'
import { ConsolePanel } from './ConsolePanel'

let root: Root
let container: HTMLDivElement
let bridge: FakeBridge

function entry(seq: number, level: PreviewConsoleLevel, text: string): PreviewConsoleEntry {
  return { seq, level, text, source: 'http://localhost:5173/src/app.js', line: 12, timestamp: 0 }
}

interface FakeBridge {
  readonly readPreviewConsole: Mock<(input: PreviewConsoleReadInput) => Promise<PreviewConsoleRead>>
  readonly onPreviewConsole: Mock<(listener: (batch: PreviewConsoleBatch) => void) => () => void>
  readonly getPreviewState: Mock<(input: { projectId: string }) => Promise<PreviewState>>
  readonly push: (batch: Partial<PreviewConsoleBatch> & { projectId: string }) => void
}

/** A desktop bridge with each project's console log and a way to push batches. */
function fakeBridge(logs: Record<string, PreviewConsoleEntry[]> = {}): FakeBridge {
  const listeners = new Set<(batch: PreviewConsoleBatch) => void>()
  return {
    readPreviewConsole: vi.fn(async ({ projectId, since }: PreviewConsoleReadInput) => {
      const entries = (logs[projectId] ?? []).filter((item) => item.seq > since)
      return { projectId, entries, cursor: entries.at(-1)?.seq ?? since, dropped: 0 }
    }),
    onPreviewConsole: vi.fn((listener: (batch: PreviewConsoleBatch) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }),
    getPreviewState: vi.fn(async ({ projectId }: { projectId: string }) => ({
      ...detachedPreviewState(projectId),
      attached: true
    })),
    push: (batch: Partial<PreviewConsoleBatch> & { projectId: string }): void => {
      for (const listener of listeners) {
        listener({ reset: false, entries: [], cursor: 0, dropped: 0, ...batch })
      }
    }
  }
}

function useBridge(next: FakeBridge): void {
  bridge = next
  ;(window as unknown as { desktopBridge: unknown }).desktopBridge = next
}

function setAttached(projectId: string, attached: boolean): void {
  usePreviewStore.setState((state) => ({
    projects: {
      ...state.projects,
      [projectId]: { state: { ...detachedPreviewState(projectId), attached }, error: null }
    }
  }))
}

async function render(projectId: string): Promise<void> {
  await act(async () => root.render(<ConsolePanel key={projectId} projectId={projectId} />))
}

function rows(): string[] {
  return [...container.querySelectorAll('[data-log-row]')].map(
    (row) => row.querySelector('[data-log-message]')?.textContent ?? ''
  )
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
  )
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

function search(value: string): void {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search the console"]')
  if (!input) throw new Error('missing search')
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setValue?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useConsoleLogStore.setState({ projects: {} })
  usePreviewStore.setState({ projects: {} })
  setAttached('project-1', true)
  setAttached('project-2', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  delete (window as unknown as { desktopBridge?: unknown }).desktopBridge
})

describe('ConsolePanel', () => {
  it("shows the project's warnings and errors, read and then pushed, and nothing below", async () => {
    useBridge(
      fakeBridge({
        'project-1': [entry(1, 'warning', 'Deprecated API'), entry(2, 'error', 'Boom')]
      })
    )
    await render('project-1')
    expect(bridge.readPreviewConsole).toHaveBeenCalledWith({ projectId: 'project-1', since: 0 })
    expect(rows()).toEqual(['Deprecated API', 'Boom'])

    act(() =>
      bridge.push({
        projectId: 'project-1',
        entries: [entry(3, 'info', 'Just info'), entry(4, 'error', 'Second boom')]
      })
    )
    expect(rows()).toEqual(['Deprecated API', 'Boom', 'Second boom'])
  })

  it('shows only errors when filtered, and the entries matching the search', async () => {
    useBridge(
      fakeBridge({
        'project-1': [
          entry(1, 'warning', 'Deprecated API'),
          entry(2, 'error', 'TypeError: x is undefined'),
          entry(3, 'error', 'Failed to load chunk')
        ]
      })
    )
    await render('project-1')

    act(() => button('Errors').click())
    expect(rows()).toEqual(['TypeError: x is undefined', 'Failed to load chunk'])

    search('typeerror')
    expect(rows()).toEqual(['TypeError: x is undefined'])

    act(() => button('All').click())
    search('app.js')
    expect(rows()).toHaveLength(3)
    search('nothing like this')
    expect(rows()).toEqual([])
    expect(container.textContent).toContain('No messages match')
  })

  it('clears the view only: earlier entries hide, later ones show, main is not asked', async () => {
    useBridge(fakeBridge({ 'project-1': [entry(1, 'error', 'Old error')] }))
    await render('project-1')
    expect(rows()).toEqual(['Old error'])

    act(() => button('Clear console').click())
    expect(rows()).toEqual([])
    expect(container.textContent).toContain('No warnings or errors yet')

    act(() => bridge.push({ projectId: 'project-1', entries: [entry(2, 'error', 'New error')] }))
    expect(rows()).toEqual(['New error'])
    expect(bridge.readPreviewConsole).toHaveBeenCalledTimes(1)
    expect(Object.keys(bridge).filter((name) => /clear/i.test(name))).toEqual([])
  })

  it('marks entries seen only while it shows them, not while the browser is loading or closed', async () => {
    const unseen = (): number[] =>
      unseenLogEntries(
        useConsoleLogStore.getState().projects['project-1'] ?? EMPTY_PROJECT_LOG,
        () => true
      ).map((item) => item.seq)
    const fake = fakeBridge({ 'project-1': [entry(1, 'error', 'Boom')] })
    fake.getPreviewState.mockReturnValue(new Promise<PreviewState>(() => {}))
    useBridge(fake)
    usePreviewStore.setState({ projects: {} })
    await render('project-1')
    expect(unseen()).toEqual([1])

    act(() => setAttached('project-1', false))
    act(() => bridge.push({ projectId: 'project-1', entries: [entry(2, 'error', 'Again')] }))
    expect(unseen()).toEqual([1, 2])

    act(() => setAttached('project-1', true))
    expect(unseen()).toEqual([])
  })

  it('says nothing was logged yet, or that the browser is not open', async () => {
    useBridge(fakeBridge())
    await render('project-1')
    expect(container.textContent).toContain('No warnings or errors yet')

    act(() => setAttached('project-1', false))
    expect(container.textContent).toContain('The browser is not open')
  })

  it("never shows another project's entries", async () => {
    useBridge(
      fakeBridge({
        'project-1': [entry(1, 'error', 'Project one error')],
        'project-2': [entry(1, 'error', 'Project two error')]
      })
    )
    await render('project-1')
    act(() => bridge.push({ projectId: 'project-2', entries: [entry(2, 'error', 'Two again')] }))
    expect(rows()).toEqual(['Project one error'])

    await render('project-2')
    expect(rows()).toEqual(['Project two error', 'Two again'])
  })

  it('starts over when the browser was replaced, and says how many older entries were dropped', async () => {
    useBridge(fakeBridge({ 'project-1': [entry(1, 'error', 'Before reload')] }))
    await render('project-1')

    act(() =>
      bridge.push({ projectId: 'project-1', reset: true, entries: [entry(5, 'error', 'After')] })
    )
    expect(rows()).toEqual(['After'])

    act(() => bridge.push({ projectId: 'project-1', entries: [], dropped: 3 }))
    expect(container.textContent).toContain('3 older entries were dropped')
  })

  it('expands a long message and copies an entry', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    useBridge(
      fakeBridge({
        'project-1': [entry(1, 'error', 'Uncaught Error: boom\n    at main (app.js:12)')]
      })
    )
    await render('project-1')

    const message = (): string =>
      container.querySelector('[data-log-message]')?.getAttribute('data-expanded') ?? ''
    expect(message()).toBe('false')
    act(() => button('Show more').click())
    expect(message()).toBe('true')

    await act(async () => button('Copy message').click())
    expect(writeText).toHaveBeenCalledWith(
      'Uncaught Error: boom\n    at main (app.js:12)\nhttp://localhost:5173/src/app.js:12'
    )
  })
})
