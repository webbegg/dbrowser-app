// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import {
  MASKED_HEADER_VALUE,
  type PreviewNetworkBatch,
  type PreviewNetworkEntry,
  type PreviewNetworkRead,
  type PreviewNetworkReadInput
} from '@shared/contracts/previewNetwork'
import { useNetworkLogStore } from '@renderer/networkLogStore'
import { EMPTY_PROJECT_LOG, unseenLogEntries } from '@renderer/logStore.logic'
import { usePreviewStore } from '@renderer/previewStore'
import { NetworkPanel } from './NetworkPanel'

let root: Root
let container: HTMLDivElement
let bridge: FakeBridge

function request(
  seq: number,
  url: string,
  fields: Partial<PreviewNetworkEntry> = {}
): PreviewNetworkEntry {
  return {
    seq,
    requestId: seq,
    method: 'GET',
    url,
    resourceType: 'xhr',
    startTime: 1_000,
    endTime: 1_250,
    pending: false,
    statusCode: 200,
    statusLine: 'HTTP/1.1 200 OK',
    fromCache: false,
    error: null,
    requestHeaders: [],
    responseHeaders: [],
    ...fields
  }
}

interface FakeBridge {
  readonly readPreviewNetwork: Mock<(input: PreviewNetworkReadInput) => Promise<PreviewNetworkRead>>
  readonly onPreviewNetwork: Mock<(listener: (batch: PreviewNetworkBatch) => void) => () => void>
  readonly getPreviewState: Mock<(input: { projectId: string }) => Promise<PreviewState>>
  readonly push: (batch: Partial<PreviewNetworkBatch> & { projectId: string }) => void
}

/** A desktop bridge with each project's network log and a way to push batches. */
function fakeBridge(logs: Record<string, PreviewNetworkEntry[]> = {}): FakeBridge {
  const listeners = new Set<(batch: PreviewNetworkBatch) => void>()
  return {
    readPreviewNetwork: vi.fn(async ({ projectId, since }: PreviewNetworkReadInput) => {
      const entries = (logs[projectId] ?? []).filter((item) => item.seq > since)
      return { projectId, entries, cursor: entries.at(-1)?.seq ?? since, more: false, dropped: 0 }
    }),
    onPreviewNetwork: vi.fn((listener: (batch: PreviewNetworkBatch) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }),
    getPreviewState: vi.fn(async ({ projectId }: { projectId: string }) => ({
      ...detachedPreviewState(projectId),
      attached: true
    })),
    push: (batch: Partial<PreviewNetworkBatch> & { projectId: string }): void => {
      for (const listener of listeners) {
        listener({ reset: false, entries: [], dropped: 0, ...batch })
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

/** The page the project's browser shows, which the URL column is relative to. */
function setPageUrl(projectId: string, url: string): void {
  usePreviewStore.setState((state) => ({
    projects: {
      ...state.projects,
      [projectId]: {
        state: { ...detachedPreviewState(projectId), attached: true, url },
        error: null
      }
    }
  }))
}

async function render(projectId: string): Promise<void> {
  await act(async () => root.render(<NetworkPanel key={projectId} projectId={projectId} />))
}

function rowElements(): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-log-row]')]
}

/** Each row's URL. */
function urls(): string[] {
  return rowElements().map((row) => row.querySelector('[data-network-url]')?.textContent ?? '')
}

function row(url: string): HTMLElement {
  const found = rowElements().find(
    (candidate) => candidate.querySelector('[data-network-url]')?.textContent === url
  )
  if (!found) throw new Error(`missing row ${url}`)
  return found
}

function button(label: string, within: ParentNode = container): HTMLButtonElement {
  const found = [...within.querySelectorAll('button')].find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
  )
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

function search(value: string): void {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search the requests"]')
  if (!input) throw new Error('missing search')
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setValue?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useNetworkLogStore.setState({ projects: {} })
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

describe('NetworkPanel', () => {
  it("shows the project's requests, read and then pushed, with method, status, type and duration", async () => {
    useBridge(
      fakeBridge({
        'project-1': [
          request(1, 'http://localhost:5173/', { resourceType: 'mainFrame' }),
          request(2, 'http://localhost:5173/api/todos', { method: 'POST', fromCache: true })
        ]
      })
    )
    await render('project-1')
    expect(bridge.readPreviewNetwork).toHaveBeenCalledWith({ projectId: 'project-1', since: 0 })
    expect(urls()).toEqual(['http://localhost:5173/', 'http://localhost:5173/api/todos'])

    const todos = row('http://localhost:5173/api/todos')
    expect(todos.textContent).toContain('POST')
    expect(todos.textContent).toContain('200')
    expect(todos.textContent).toContain('Fetch/XHR')
    expect(todos.textContent).toContain('250 ms')
    expect(todos.textContent).toContain('cache')
    expect(row('http://localhost:5173/').textContent).toContain('Doc')

    act(() =>
      bridge.push({ projectId: 'project-1', entries: [request(3, 'http://localhost:5173/app.js')] })
    )
    expect(urls()).toHaveLength(3)
  })

  it('shows a pending request, then completes the same row in place', async () => {
    useBridge(
      fakeBridge({
        'project-1': [
          request(1, 'http://localhost:5173/api/slow', {
            pending: true,
            endTime: null,
            statusCode: null,
            statusLine: ''
          })
        ]
      })
    )
    await render('project-1')
    expect(row('http://localhost:5173/api/slow').textContent).toContain('Pending')

    act(() =>
      bridge.push({
        projectId: 'project-1',
        entries: [request(1, 'http://localhost:5173/api/slow', { endTime: 2_000 })]
      })
    )
    expect(urls()).toEqual(['http://localhost:5173/api/slow'])
    const done = row('http://localhost:5173/api/slow')
    expect(done.textContent).not.toContain('Pending')
    expect(done.textContent).toContain('200')
    expect(done.textContent).toContain('1.0 s')
  })

  it('makes failed requests stand out: a status of 400 or above, or a network error', async () => {
    useBridge(
      fakeBridge({
        'project-1': [
          request(1, 'http://localhost:5173/ok'),
          request(2, 'http://localhost:5173/missing', { statusCode: 404 }),
          request(3, 'http://localhost:3000/api', {
            statusCode: null,
            statusLine: '',
            error: 'net::ERR_CONNECTION_REFUSED'
          })
        ]
      })
    )
    await render('project-1')
    expect(rowElements().map((element) => element.dataset.failed)).toEqual([
      'false',
      'true',
      'true'
    ])
    expect(row('http://localhost:3000/api').textContent).toContain('net::ERR_CONNECTION_REFUSED')
  })

  it('filters by resource type, by failed requests only, and by URL', async () => {
    useBridge(
      fakeBridge({
        'project-1': [
          request(1, 'http://localhost:5173/', { resourceType: 'mainFrame' }),
          request(2, 'http://localhost:5173/src/main.js', { resourceType: 'script' }),
          request(3, 'http://localhost:5173/src/app.css', { resourceType: 'stylesheet' }),
          request(4, 'http://localhost:5173/logo.png', { resourceType: 'image' }),
          request(5, 'http://localhost:5173/api/todos', { resourceType: 'xhr' }),
          request(6, 'http://localhost:5173/api/users', { resourceType: 'xhr', statusCode: 500 }),
          request(7, 'http://localhost:5173/font.woff2', { resourceType: 'font' })
        ]
      })
    )
    await render('project-1')
    expect(urls()).toHaveLength(7)

    const byType: Array<[string, string[]]> = [
      ['Doc', ['http://localhost:5173/']],
      ['JS', ['http://localhost:5173/src/main.js']],
      ['CSS', ['http://localhost:5173/src/app.css']],
      ['Img', ['http://localhost:5173/logo.png']],
      ['Fetch/XHR', ['http://localhost:5173/api/todos', 'http://localhost:5173/api/users']],
      ['Other', ['http://localhost:5173/font.woff2']]
    ]
    for (const [label, expected] of byType) {
      act(() => button(label).click())
      expect(urls()).toEqual(expected)
    }

    act(() => button('Fetch/XHR').click())
    act(() => button('Failed only').click())
    expect(urls()).toEqual(['http://localhost:5173/api/users'])

    act(() => button('Failed only').click())
    search('/API/')
    expect(urls()).toEqual(['http://localhost:5173/api/todos', 'http://localhost:5173/api/users'])

    act(() => button('All').click())
    search('nothing like this')
    expect(urls()).toEqual([])
    expect(container.textContent).toContain('No requests match')
  })

  it('marks entries seen only while it shows them, not while the browser is loading or closed', async () => {
    const unseen = (): number[] =>
      unseenLogEntries(
        useNetworkLogStore.getState().projects['project-1'] ?? EMPTY_PROJECT_LOG,
        () => true
      ).map((item) => item.seq)
    const fake = fakeBridge({ 'project-1': [request(1, 'http://localhost:5173/a')] })
    fake.getPreviewState.mockReturnValue(new Promise<PreviewState>(() => {}))
    useBridge(fake)
    usePreviewStore.setState({ projects: {} })
    await render('project-1')
    expect(unseen()).toEqual([1])

    act(() => setAttached('project-1', false))
    act(() =>
      bridge.push({ projectId: 'project-1', entries: [request(2, 'http://localhost:5173/b')] })
    )
    expect(unseen()).toEqual([1, 2])

    act(() => setAttached('project-1', true))
    expect(unseen()).toEqual([])
  })

  it('says nothing was requested yet, or that the browser is not open', async () => {
    useBridge(fakeBridge())
    await render('project-1')
    expect(container.textContent).toContain('No requests yet')

    act(() => setAttached('project-1', false))
    expect(container.textContent).toContain('The browser is not open')
  })

  it('clears the view only: earlier requests hide, later ones show, main is not asked', async () => {
    useBridge(fakeBridge({ 'project-1': [request(1, 'http://localhost:5173/old')] }))
    await render('project-1')
    expect(urls()).toEqual(['http://localhost:5173/old'])

    act(() => button('Clear requests').click())
    expect(urls()).toEqual([])
    expect(container.textContent).toContain('No requests yet')

    act(() =>
      bridge.push({ projectId: 'project-1', entries: [request(2, 'http://localhost:5173/new')] })
    )
    expect(urls()).toEqual(['http://localhost:5173/new'])
    expect(bridge.readPreviewNetwork).toHaveBeenCalledTimes(1)
    expect(Object.keys(bridge).filter((name) => /clear/i.test(name))).toEqual([])
  })

  it("shows the path for the page's own origin, with the full URL on hover and when copied", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    useBridge(
      fakeBridge({
        'project-1': [
          request(1, 'http://localhost:5173/api/todos?page=2'),
          request(2, 'https://cdn.example.com/lib.js')
        ]
      })
    )
    setPageUrl('project-1', 'http://localhost:5173/dashboard')
    await render('project-1')

    expect(urls()).toEqual(['/api/todos?page=2', 'https://cdn.example.com/lib.js'])
    const titles = [...container.querySelectorAll('[data-network-url]')].map((element) =>
      element.getAttribute('title')
    )
    expect(titles).toEqual([
      'http://localhost:5173/api/todos?page=2',
      'https://cdn.example.com/lib.js'
    ])

    await act(async () => button('Copy URL', row('/api/todos?page=2')).click())
    expect(writeText).toHaveBeenCalledWith('http://localhost:5173/api/todos?page=2')

    act(() =>
      row('/api/todos?page=2').querySelector<HTMLButtonElement>('[data-network-summary]')?.click()
    )
    expect(row('/api/todos?page=2').querySelector('[data-network-detail]')?.textContent).toContain(
      'http://localhost:5173/api/todos?page=2'
    )
  })

  it('lets the resource type chips wrap instead of scrolling sideways', async () => {
    useBridge(fakeBridge())
    await render('project-1')
    const group = container.querySelector('[aria-label="Resource types"]')
    expect(group?.className).toContain('flex-wrap')
    expect(group?.parentElement?.className).not.toContain('overflow-x-auto')
  })

  describe('Preserve log', () => {
    const reloaded = (): Record<string, PreviewNetworkEntry[]> => ({
      'project-1': [
        request(1, 'http://localhost:5173/', { resourceType: 'mainFrame' }),
        request(2, 'http://localhost:5173/old.js', { resourceType: 'script' }),
        request(3, 'http://localhost:5173/', { resourceType: 'mainFrame' }),
        request(4, 'http://localhost:5173/new.js', { resourceType: 'script' }),
        request(5, 'http://localhost:5173/frame', { resourceType: 'subFrame' })
      ]
    })

    it('is off by default: only the requests since the last page load show', async () => {
      useBridge(fakeBridge(reloaded()))
      await render('project-1')
      expect(urls()).toEqual([
        'http://localhost:5173/',
        'http://localhost:5173/new.js',
        'http://localhost:5173/frame'
      ])
      expect(button('Preserve log').getAttribute('aria-pressed')).toBe('false')

      act(() => button('JS').click())
      expect(urls()).toEqual(['http://localhost:5173/new.js'])
    })

    it('shows every request while on, and cuts again when turned off', async () => {
      useBridge(fakeBridge(reloaded()))
      await render('project-1')

      act(() => button('Preserve log').click())
      expect(button('Preserve log').getAttribute('aria-pressed')).toBe('true')
      expect(urls()).toHaveLength(5)

      act(() => button('Preserve log').click())
      expect(urls()).toHaveLength(3)
    })

    it('hides the earlier page when a navigation arrives', async () => {
      useBridge(fakeBridge({ 'project-1': [request(1, 'http://localhost:5173/a.js')] }))
      await render('project-1')
      act(() =>
        bridge.push({
          projectId: 'project-1',
          entries: [request(2, 'http://localhost:5173/', { resourceType: 'mainFrame' })]
        })
      )
      expect(urls()).toEqual(['http://localhost:5173/'])
    })

    it('still clears on top of the navigation cut, with the log preserved or not', async () => {
      useBridge(fakeBridge(reloaded()))
      await render('project-1')

      act(() => button('Clear requests').click())
      expect(urls()).toEqual([])
      act(() => button('Preserve log').click())
      expect(urls()).toEqual([])

      act(() =>
        bridge.push({
          projectId: 'project-1',
          entries: [request(6, 'http://localhost:5173/later')]
        })
      )
      expect(urls()).toEqual(['http://localhost:5173/later'])
    })
  })

  it("never shows another project's requests", async () => {
    useBridge(
      fakeBridge({
        'project-1': [request(1, 'http://localhost:5173/one')],
        'project-2': [request(1, 'http://localhost:3000/two')]
      })
    )
    await render('project-1')
    act(() =>
      bridge.push({ projectId: 'project-2', entries: [request(2, 'http://localhost:3000/again')] })
    )
    expect(urls()).toEqual(['http://localhost:5173/one'])

    await render('project-2')
    expect(urls()).toEqual(['http://localhost:3000/two', 'http://localhost:3000/again'])
  })

  it('starts over when the browser was replaced, and says how many older requests were dropped', async () => {
    useBridge(fakeBridge({ 'project-1': [request(1, 'http://localhost:5173/before')] }))
    await render('project-1')

    act(() =>
      bridge.push({
        projectId: 'project-1',
        reset: true,
        entries: [request(5, 'http://localhost:5173/after')]
      })
    )
    expect(urls()).toEqual(['http://localhost:5173/after'])

    act(() => bridge.push({ projectId: 'project-1', dropped: 3 }))
    expect(container.textContent).toContain('3 older entries were dropped')
  })

  it("opens a request's request and response headers, as main masked them", async () => {
    useBridge(
      fakeBridge({
        'project-1': [
          request(1, 'http://localhost:5173/api/me', {
            requestHeaders: [
              { name: 'Accept', value: 'application/json' },
              { name: 'Authorization', value: MASKED_HEADER_VALUE }
            ],
            responseHeaders: [
              { name: 'Content-Type', value: 'application/json' },
              { name: 'Access-Control-Allow-Origin', value: '*' }
            ]
          })
        ]
      })
    )
    await render('project-1')
    const me = row('http://localhost:5173/api/me')
    expect(me.querySelector('[data-network-detail]')).toBeNull()

    const summary = me.querySelector<HTMLButtonElement>('[data-network-summary]')
    act(() => summary?.click())
    const detail = me.querySelector('[data-network-detail]')
    expect(summary?.getAttribute('aria-expanded')).toBe('true')
    expect(detail?.textContent).toContain('HTTP/1.1 200 OK')
    const headers = (section: string): string[] =>
      [...(detail?.querySelectorAll(`[data-headers="${section}"] [data-header]`) ?? [])].map(
        (header) => header.textContent ?? ''
      )
    expect(headers('request')).toEqual([
      'Accept: application/json',
      `Authorization: ${MASKED_HEADER_VALUE}`
    ])
    expect(headers('response')).toEqual([
      'Content-Type: application/json',
      'Access-Control-Allow-Origin: *'
    ])

    act(() => summary?.click())
    expect(me.querySelector('[data-network-detail]')).toBeNull()
  })

  it("copies a request's URL", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    useBridge(fakeBridge({ 'project-1': [request(1, 'http://localhost:5173/api/todos?page=2')] }))
    await render('project-1')

    await act(async () => button('Copy URL', row('http://localhost:5173/api/todos?page=2')).click())
    expect(writeText).toHaveBeenCalledWith('http://localhost:5173/api/todos?page=2')
  })
})
