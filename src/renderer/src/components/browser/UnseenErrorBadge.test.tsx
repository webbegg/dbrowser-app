// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import { detachedPreviewState } from '@shared/contracts/preview'
import type {
  PreviewConsoleBatch,
  PreviewConsoleEntry,
  PreviewConsoleLevel,
  PreviewConsoleReadInput
} from '@shared/contracts/previewConsole'
import type {
  PreviewNetworkBatch,
  PreviewNetworkEntry,
  PreviewNetworkReadInput
} from '@shared/contracts/previewNetwork'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { RightPanel } from '@renderer/components/RightPanel'
import { useConsoleLogStore } from '@renderer/consoleLogStore'
import { useNetworkLogStore } from '@renderer/networkLogStore'
import { usePreviewStore } from '@renderer/previewStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { UnseenErrorBadge } from './UnseenErrorBadge'

const routerMocks = vi.hoisted(() => ({
  params: { projectId: 'project-1' } as { projectId?: string }
}))

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select(routerMocks.params)
}))

let root: Root
let container: HTMLDivElement
let bridge: FakeBridge

function log(
  seq: number,
  level: PreviewConsoleLevel,
  text: string,
  timestamp = 1_000
): PreviewConsoleEntry {
  return { seq, level, text, source: '', line: 0, timestamp }
}

function request(seq: number, fields: Partial<PreviewNetworkEntry> = {}): PreviewNetworkEntry {
  return {
    seq,
    requestId: seq,
    method: 'GET',
    url: `http://localhost:5173/api/${seq}`,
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

interface Logs {
  readonly console?: Record<string, PreviewConsoleEntry[]>
  readonly network?: Record<string, PreviewNetworkEntry[]>
}

interface FakeBridge {
  readonly pushConsole: (batch: Partial<PreviewConsoleBatch> & { projectId: string }) => void
  readonly pushNetwork: (batch: Partial<PreviewNetworkBatch> & { projectId: string }) => void
}

/** A desktop bridge with each project's console and network logs, and a way to push batches. */
function useFakeBridge(logs: Logs = {}): void {
  const consoleListeners = new Set<(batch: PreviewConsoleBatch) => void>()
  const networkListeners = new Set<(batch: PreviewNetworkBatch) => void>()
  const desktopBridge = {
    readPreviewConsole: vi.fn(async ({ projectId, since }: PreviewConsoleReadInput) => {
      const entries = (logs.console?.[projectId] ?? []).filter((item) => item.seq > since)
      return { projectId, entries, cursor: entries.at(-1)?.seq ?? since, dropped: 0 }
    }),
    onPreviewConsole: vi.fn((listener: (batch: PreviewConsoleBatch) => void) => {
      consoleListeners.add(listener)
      return () => {
        consoleListeners.delete(listener)
      }
    }),
    readPreviewNetwork: vi.fn(async ({ projectId, since }: PreviewNetworkReadInput) => {
      const entries = (logs.network?.[projectId] ?? []).filter((item) => item.seq > since)
      return { projectId, entries, cursor: entries.at(-1)?.seq ?? since, more: false, dropped: 0 }
    }),
    onPreviewNetwork: vi.fn((listener: (batch: PreviewNetworkBatch) => void) => {
      networkListeners.add(listener)
      return () => {
        networkListeners.delete(listener)
      }
    }),
    getPreviewState: vi.fn(async ({ projectId }: { projectId: string }) => ({
      ...detachedPreviewState(projectId),
      attached: true
    }))
  }
  bridge = {
    pushConsole: (batch) => {
      for (const listener of consoleListeners) {
        listener({ reset: false, entries: [], cursor: 0, dropped: 0, ...batch })
      }
    },
    pushNetwork: (batch) => {
      for (const listener of networkListeners) {
        listener({ reset: false, entries: [], dropped: 0, ...batch })
      }
    }
  }
  ;(window as unknown as { desktopBridge: unknown }).desktopBridge = desktopBridge
}

/** The badge in the toolbar, beside the right panel as the workspace page lays them out. */
async function render(projectId = 'project-1'): Promise<void> {
  await act(async () =>
    root.render(
      <>
        <UnseenErrorBadge key={projectId} projectId={projectId} />
        <RightPanel />
      </>
    )
  )
}

function badge(): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>('button[data-unseen-error-badge]')
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  routerMocks.params = { projectId: 'project-1' }
  useProjectsStore.setState({
    projects: [{ id: 'project-1' } as Project, { id: 'project-2' } as Project]
  })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useRightPanelStore.setState({ byProjectId: {} })
  useConsoleLogStore.setState({ projects: {} })
  useNetworkLogStore.setState({ projects: {} })
  usePreviewStore.setState({ projects: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  delete (window as unknown as { desktopBridge?: unknown }).desktopBridge
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

describe('UnseenErrorBadge', () => {
  it('counts console errors and failed requests, and not warnings', async () => {
    useFakeBridge({
      console: {
        'project-1': [log(1, 'warning', 'Deprecated API'), log(2, 'error', 'Boom')]
      },
      network: {
        'project-1': [
          request(1),
          request(2, { statusCode: 500, statusLine: 'HTTP/1.1 500 Internal Server Error' }),
          request(3, { statusCode: null, statusLine: '', error: 'net::ERR_CONNECTION_REFUSED' }),
          request(4, { pending: true, endTime: null, statusCode: null, statusLine: '' })
        ]
      }
    })
    await render()
    expect(badge()?.textContent).toBe('3')
    expect(badge()?.getAttribute('aria-label')).toBe('3 new errors')

    act(() => bridge.pushConsole({ projectId: 'project-1', entries: [log(3, 'warning', 'Slow')] }))
    expect(badge()?.textContent).toBe('3')
    act(() =>
      bridge.pushNetwork({
        projectId: 'project-1',
        entries: [request(4, { statusCode: 404, statusLine: 'HTTP/1.1 404 Not Found' })]
      })
    )
    expect(badge()?.textContent).toBe('4')
  })

  it('shows nothing while only warnings were logged', async () => {
    useFakeBridge({ console: { 'project-1': [log(1, 'warning', 'Deprecated API')] } })
    await render()
    expect(badge()).toBeNull()
  })

  it('opens the right panel on the tab with the newest error', async () => {
    useFakeBridge({
      console: { 'project-1': [log(1, 'error', 'Boom', 2_000)] },
      network: { 'project-1': [request(1, { statusCode: 500, startTime: 900, endTime: 1_500 })] }
    })
    await render()
    act(() => badge()?.click())
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toMatchObject({
      isOpen: true,
      bottomTab: 'console',
      bottomCollapsed: false
    })

    act(() => useRightPanelStore.getState().close('project-1'))
    act(() =>
      bridge.pushNetwork({
        projectId: 'project-1',
        entries: [request(2, { error: 'net::ERR_FAILED', statusCode: null, endTime: 3_000 })]
      })
    )
    act(() => badge()?.click())
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toMatchObject({
      isOpen: true,
      bottomTab: 'network',
      bottomCollapsed: false
    })
    expect(
      container.querySelector(
        '[role="tablist"][aria-label="Bottom panel"] [role="tab"][aria-selected="true"]'
      )?.textContent
    ).toBe('Network')
  })

  it('stops counting the errors of the tab being viewed, and counts what comes after', async () => {
    useFakeBridge({
      console: {
        'project-1': [log(1, 'error', 'Boom', 2_000), log(2, 'error', 'Boom again', 2_100)]
      },
      network: { 'project-1': [request(1, { statusCode: 500 })] }
    })
    await render()
    expect(badge()?.textContent).toBe('3')

    await act(async () => badge()?.click())
    expect(badge()?.textContent).toBe('1')
    act(() => bridge.pushConsole({ projectId: 'project-1', entries: [log(3, 'error', 'Seen')] }))
    expect(badge()?.textContent).toBe('1')

    act(() => useRightPanelStore.getState().close('project-1'))
    act(() => bridge.pushConsole({ projectId: 'project-1', entries: [log(4, 'error', 'Unseen')] }))
    expect(badge()?.textContent).toBe('2')

    await act(async () => useRightPanelStore.getState().openBottomTab('project-1', 'network'))
    expect(badge()?.getAttribute('aria-label')).toBe('1 new error')
    await act(async () => useRightPanelStore.getState().openBottomTab('project-1', 'console'))
    expect(badge()).toBeNull()
  })

  it('counts a request that failed after it was seen pending, unless the tab shows it failing', async () => {
    const pending = { pending: true, endTime: null, statusCode: null, statusLine: '' }
    useFakeBridge({ network: { 'project-1': [request(1, pending)] } })
    await render()
    await act(async () => useRightPanelStore.getState().openBottomTab('project-1', 'network'))
    act(() => useRightPanelStore.getState().close('project-1'))
    expect(badge()).toBeNull()

    act(() =>
      bridge.pushNetwork({
        projectId: 'project-1',
        entries: [request(1, { statusCode: 500, statusLine: 'HTTP/1.1 500 Internal Server Error' })]
      })
    )
    expect(badge()?.textContent).toBe('1')

    await act(async () => useRightPanelStore.getState().openBottomTab('project-1', 'network'))
    expect(badge()).toBeNull()
    act(() => bridge.pushNetwork({ projectId: 'project-1', entries: [request(2, pending)] }))
    act(() =>
      bridge.pushNetwork({
        projectId: 'project-1',
        entries: [request(2, { error: 'net::ERR_FAILED', statusCode: null, statusLine: '' })]
      })
    )
    expect(badge()).toBeNull()
  })

  it("counts only its own project's errors, per workspace", async () => {
    useFakeBridge({
      console: { 'project-1': [log(1, 'error', 'Mine')], 'project-2': [log(1, 'error', 'Theirs')] }
    })
    await render('project-1')
    act(() =>
      bridge.pushNetwork({ projectId: 'project-2', entries: [request(1, { statusCode: 502 })] })
    )
    expect(badge()?.textContent).toBe('1')

    routerMocks.params = { projectId: 'project-2' }
    useActiveWorkspaceStore.setState({ activeProjectId: 'project-2' })
    await act(async () => useRightPanelStore.getState().openBottomTab('project-2', 'console'))
    await render('project-2')
    expect(badge()?.textContent).toBe('1')

    routerMocks.params = { projectId: 'project-1' }
    useActiveWorkspaceStore.setState({ activeProjectId: 'project-1' })
    await render('project-1')
    expect(badge()?.textContent).toBe('1')
  })
})
