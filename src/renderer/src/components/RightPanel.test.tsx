// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type { DevServerPlan } from '@shared/contracts/devServer'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useDevServerStore } from '@renderer/devServerStore'
import {
  EMPTY_DEV_SERVER,
  type DevServerEntry,
  type DevServerInfo
} from '@renderer/devServerStore.logic'
import { useProjectsStore } from '@renderer/projectsStore'
import {
  RIGHT_PANEL_STORAGE_KEY,
  selectProjectRightPanel,
  useRightPanelStore,
  type ProjectRightPanel
} from '@renderer/rightPanelStore'
import { useTerminalStore, type TerminalTab } from '@renderer/terminalStore'
import { RightPanel, RightPanelToggle } from './RightPanel'

const routerMocks = vi.hoisted(() => ({
  params: { projectId: 'project-1' } as { projectId?: string }
}))

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select(routerMocks.params)
}))

// xterm needs a real layout; the view only has to show which session it attaches to.
vi.mock('./terminal/TerminalView', () => ({
  TerminalView: ({
    tab,
    onRestart
  }: {
    tab: { terminalId: string; title: string }
    onRestart: () => void
  }) => (
    <div data-terminal-view={tab.terminalId}>
      {tab.title}
      <button type="button" aria-label={`Restart ${tab.title}`} onClick={onRestart} />
    </div>
  )
}))

const PLAN: DevServerPlan = {
  packageManager: 'pnpm',
  script: 'dev',
  installCommand: 'pnpm install',
  devCommand: 'pnpm run dev',
  needsInstall: false
} as DevServerPlan

const INFO = { terminalId: 'dev-1', plan: PLAN } as DevServerInfo

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  routerMocks.params = { projectId: 'project-1' }
  useProjectsStore.setState({
    projects: [
      { id: 'project-1', title: 'Project 1' } as Project,
      { id: 'project-2', title: 'Project 2' } as Project
    ]
  })
  useRightPanelStore.setState({ byProjectId: {} })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useDevServerStore.setState({ projects: {} })
  useTerminalStore.setState({ projects: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

function devServer(entry: Partial<DevServerEntry>): void {
  useDevServerStore.setState({
    projects: { 'project-1': { ...EMPTY_DEV_SERVER, info: INFO, ...entry } }
  })
}

const RUNNING: Partial<DevServerEntry> = {
  state: { status: 'running', url: 'http://localhost:5173' },
  run: 1
}

function openPanel(): void {
  useRightPanelStore.getState().toggle('project-1')
  act(() => root.render(<RightPanel />))
}

function panel(): HTMLElement | null {
  return container.querySelector('[data-right-panel]')
}

function region(name: string): HTMLElement | null {
  return container.querySelector(`[data-right-panel-region="${name}"]`)
}

function tabs(list: string): HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      `[role="tablist"][aria-label="${list}"] [role="tab"]`
    )
  ]
}

function tab(list: string, name: string): HTMLElement {
  const found = tabs(list).find((element) => element.textContent === name)
  if (!found) throw new Error(`missing ${name} tab`)
  return found
}

function selected(list: string): string | null {
  return (
    tabs(list).find((element) => element.getAttribute('aria-selected') === 'true')?.textContent ??
    null
  )
}

function button(label: string): HTMLButtonElement {
  const found = document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  if (!found) throw new Error(`missing ${label} button`)
  return found
}

function buttonByText(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (element) => element.textContent?.trim() === text
  )
  if (!found) throw new Error(`missing ${text} button`)
  return found
}

function terminal(terminalId: string, overrides: Partial<TerminalTab> = {}): TerminalTab {
  const number = terminalId.replace('term-', '')
  return {
    terminalId,
    title: `Terminal ${number}`,
    status: 'running',
    exitCode: null,
    error: null,
    generation: 0,
    ...overrides
  }
}

function terminals(tabs: TerminalTab[], activeTerminalId = tabs[0]?.terminalId ?? null): void {
  useTerminalStore.setState({
    projects: { 'project-1': { tabs, activeTerminalId, loaded: true } }
  })
}

function terminalView(): string | null {
  return (
    region('bottom')?.querySelector('[data-terminal-view]')?.getAttribute('data-terminal-view') ??
    null
  )
}

function layout(projectId = 'project-1'): ProjectRightPanel {
  return selectProjectRightPanel(useRightPanelStore.getState(), projectId)
}

describe('RightPanel', () => {
  it('shows nothing while the project has its panel closed', () => {
    useRightPanelStore.getState().toggle('project-2')
    act(() => root.render(<RightPanel />))
    expect(panel()).toBeNull()
  })

  it('stacks the PR header, the file tabs, their content, then the bottom panel', () => {
    openPanel()
    const regions = [...container.querySelectorAll('[data-right-panel-region]')].map((element) =>
      element.getAttribute('data-right-panel-region')
    )
    expect(regions).toEqual(['header', 'file-tabs', 'file-content', 'bottom'])
    expect(container.textContent).not.toContain('Conductor')
  })

  it('opens on the Changes file tab, with a list/tree toggle on the tab row', () => {
    openPanel()
    expect(tabs('Files').map((element) => element.textContent)).toEqual([
      'All files',
      'Changes',
      'Checks',
      'Review'
    ])
    expect(selected('Files')).toBe('Changes')
    const fileTabs = region('file-tabs')
    expect(fileTabs?.querySelector('[aria-label="List view"]')).not.toBeNull()
    expect(fileTabs?.querySelector('[aria-label="Tree view"]')).not.toBeNull()
  })

  it('shows the list/tree toggle only on the Changes tab, the one view it switches', () => {
    openPanel()
    for (const name of ['All files', 'Checks', 'Review']) {
      act(() => tab('Files', name).click())
      expect(region('file-tabs')?.querySelector('[aria-label="File view"]')).toBeNull()
    }
    act(() => tab('Files', 'Changes').click())
    expect(region('file-tabs')?.querySelector('[aria-label="File view"]')).not.toBeNull()
  })

  it('is about 350px wide, never more than 40% of the window', () => {
    openPanel()
    expect(panel()?.className).toContain('w-[min(22rem,40vw)]')
  })

  it('switches file tabs and remembers the choice', () => {
    openPanel()
    act(() => tab('Files', 'Checks').click())
    expect(selected('Files')).toBe('Checks')
    expect(layout().fileTab).toBe('checks')
  })

  it('opens on the Run bottom tab, Terminal, Console and Network after it', () => {
    openPanel()
    expect(tabs('Bottom panel').map((element) => element.textContent)).toEqual([
      'Run',
      'Terminal',
      'Console',
      'Network'
    ])
    expect(selected('Bottom panel')).toBe('Run')
    expect(region('bottom')?.querySelector('[role="tablist"][aria-label="Bottom panel"]')).not.toBe(
      null
    )
  })

  it("switches the bottom panel between the project's console and its requests", () => {
    openPanel()
    act(() => tab('Bottom panel', 'Console').click())
    expect(selected('Bottom panel')).toBe('Console')
    expect(region('bottom')?.textContent).toContain('The browser is not open')

    act(() => tab('Bottom panel', 'Network').click())
    expect(selected('Bottom panel')).toBe('Network')
    expect(region('bottom')?.textContent).toContain('requests its pages make')
    expect(layout().bottomTab).toBe('network')

    act(() => tab('Bottom panel', 'Run').click())
    expect(selected('Bottom panel')).toBe('Run')
  })

  it("shows the project's terminals on the Terminal tab, with their status", () => {
    terminals([terminal('term-1'), terminal('term-2', { status: 'exited', exitCode: 1 })])
    openPanel()

    act(() => tab('Bottom panel', 'Terminal').click())

    expect(selected('Bottom panel')).toBe('Terminal')
    expect(layout().bottomTab).toBe('terminal')
    expect(tabs('Terminals').map((element) => element.textContent)).toEqual([
      'Terminal 1',
      'Terminal 2'
    ])
    expect(selected('Terminals')).toBe('Terminal 1')
    expect(tab('Terminals', 'Terminal 2').getAttribute('aria-description')).toBe(
      'exited with code 1'
    )
    expect(terminalView()).toBe('term-1')

    act(() => tab('Terminals', 'Terminal 2').click())
    expect(selected('Terminals')).toBe('Terminal 2')
    expect(terminalView()).toBe('term-2')
  })

  it('closes and restarts terminals from the Terminal tab', () => {
    const closeTerminal = vi.fn(async () => undefined)
    const restartTerminal = vi.fn(async () => undefined)
    terminals([terminal('term-1'), terminal('term-2')], 'term-2')
    useTerminalStore.setState({ closeTerminal, restartTerminal })
    useRightPanelStore.getState().openBottomTab('project-1', 'terminal')
    act(() => root.render(<RightPanel />))

    act(() => button('Restart Terminal 2').click())
    act(() => button('Close Terminal 1').click())

    expect(restartTerminal).toHaveBeenCalledExactlyOnceWith('project-1', 'term-2')
    expect(closeTerminal).toHaveBeenCalledExactlyOnceWith('project-1', 'term-1')
  })

  it('opens a new terminal with + on the bottom tab row and shows it', () => {
    terminals([terminal('term-1')])
    openPanel()
    expect(selected('Bottom panel')).toBe('Run')

    act(() => button('New terminal').click())

    expect(selected('Bottom panel')).toBe('Terminal')
    expect(tabs('Terminals').map((element) => element.textContent)).toEqual([
      'Terminal 1',
      'Terminal 2'
    ])
    expect(selected('Terminals')).toBe('Terminal 2')
    const created = useTerminalStore.getState().projects['project-1']?.activeTerminalId
    expect(created).not.toBe('term-1')
    expect(terminalView()).toBe(created)
  })

  it('expands a collapsed bottom panel when + opens a terminal', () => {
    terminals([])
    openPanel()
    act(() => button('Collapse bottom panel').click())

    act(() => button('New terminal').click())

    expect(layout()).toMatchObject({ bottomTab: 'terminal', bottomCollapsed: false })
    expect(tabs('Terminals').map((element) => element.textContent)).toEqual(['Terminal 1'])
  })

  it('points to + while the project has no terminal open', () => {
    terminals([])
    useRightPanelStore.getState().openBottomTab('project-1', 'terminal')
    act(() => root.render(<RightPanel />))

    expect(region('bottom')?.textContent).toContain('No terminal open')
    expect(tabs('Terminals')).toEqual([])
  })

  it('shows the Start Dev empty state while the dev server is stopped, and starts it', async () => {
    const startDevServer = vi.fn(async () => 'started' as const)
    devServer({})
    useDevServerStore.setState({ startDevServer })
    openPanel()
    expect(region('bottom')?.textContent).toContain('Test your changes here.')
    expect(container.querySelector('[data-terminal-view]')).toBeNull()

    await act(async () => buttonByText('Start Dev').click())
    expect(startDevServer).toHaveBeenCalledWith('project-1')
  })

  it('shows the Start Dev empty state again once a run was stopped', () => {
    devServer({ state: { status: 'stopped', exitCode: 0 }, run: 1 })
    openPanel()
    expect(region('bottom')?.textContent).toContain('Start Dev')
    expect(container.querySelector('[data-terminal-view]')).toBeNull()
  })

  it("keeps a failed run's output on Run, so the failure can be read", () => {
    devServer({
      state: {
        status: 'error',
        code: 'DEV_EXITED',
        message: 'The dev server exited.',
        exitCode: 1
      },
      run: 1
    })
    openPanel()
    expect(container.querySelector('[data-terminal-view="dev-1"]')).not.toBeNull()
    expect(region('bottom')?.textContent).not.toContain('Start Dev')
  })

  it('asks for trust before starting an untrusted project from Start Dev', async () => {
    const startDevServer = vi.fn(async () => 'needs-trust' as const)
    devServer({})
    useDevServerStore.setState({ startDevServer })
    openPanel()
    await act(async () => buttonByText('Start Dev').click())
    expect(document.body.textContent).toContain('Trust Project 1?')
  })

  it("shows the dev server's output on Run once it ran, re-attached for each run", () => {
    devServer({ state: { status: 'starting' }, run: 1 })
    openPanel()
    expect(container.querySelector('[data-terminal-view="dev-1"]')).not.toBeNull()
    expect(region('bottom')?.textContent).toContain('Starting…')
    expect(region('bottom')?.textContent).not.toContain('Start Dev')
  })

  it("shows the dev server's status, restart and stop above its output on Run", async () => {
    const stopDevServer = vi.fn(async () => undefined)
    const restartDevServer = vi.fn(async () => undefined)
    devServer(RUNNING)
    useDevServerStore.setState({ stopDevServer, restartDevServer })
    openPanel()

    const status = region('bottom')?.querySelector('[role="status"]')
    expect(status?.textContent).toBe('Running')
    await act(async () => button('Restart the dev server').click())
    expect(restartDevServer).toHaveBeenCalledWith('project-1')
    await act(async () => buttonByText('Stop').click())
    expect(stopDevServer).toHaveBeenCalledWith('project-1')
  })

  it("shows the dev server's status on Run while it is not running, without restart or stop", () => {
    devServer({})
    openPanel()
    expect(region('bottom')?.querySelector('[role="status"]')?.textContent).toBe('Not running')
    expect(container.querySelector('button[aria-label="Restart the dev server"]')).toBeNull()
    expect(
      [...container.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Stop')
    ).toBe(false)
  })

  it("retries reading the project's dev server from Run when the read failed", async () => {
    const loadDevServer = vi.fn(async () => undefined)
    devServer({ info: null, loadError: 'disk unavailable' })
    useDevServerStore.setState({ loadDevServer })
    openPanel()
    await act(async () => buttonByText('Retry').click())
    expect(loadDevServer).toHaveBeenCalledWith('project-1')
  })

  it('starts the dev server from the play button on any bottom tab', async () => {
    const startDevServer = vi.fn(async () => 'started' as const)
    devServer({})
    useDevServerStore.setState({ startDevServer })
    openPanel()
    act(() => tab('Bottom panel', 'Console').click())
    await act(async () => button('Start the dev server').click())
    expect(startDevServer).toHaveBeenCalledWith('project-1')
  })

  it('stops and restarts a running dev server from the play button and its menu', async () => {
    const stopDevServer = vi.fn(async () => undefined)
    const restartDevServer = vi.fn(async () => undefined)
    devServer(RUNNING)
    useDevServerStore.setState({ stopDevServer, restartDevServer })
    openPanel()
    act(() => tab('Bottom panel', 'Network').click())

    await act(async () => button('Stop the dev server').click())
    expect(stopDevServer).toHaveBeenCalledWith('project-1')

    await act(async () => button('Dev server actions').click())
    const items = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(items.map((item) => item.textContent)).toEqual(['Start', 'Stop', 'Restart'])
    expect(items[0]?.getAttribute('aria-disabled')).toBe('true')
    await act(async () => items[2]?.click())
    expect(restartDevServer).toHaveBeenCalledWith('project-1')
  })

  it('collapses the bottom panel to its tab row and expands it back', () => {
    openPanel()
    expect(button('Collapse bottom panel').getAttribute('aria-expanded')).toBe('true')
    act(() => button('Collapse bottom panel').click())
    expect(layout().bottomCollapsed).toBe(true)
    expect(container.querySelector('[role="separator"]')).toBeNull()
    expect(container.querySelector('[data-right-panel-bottom-content]')).toBeNull()
    expect(tabs('Bottom panel')).toHaveLength(4)

    act(() => button('Expand bottom panel').click())
    expect(layout().bottomCollapsed).toBe(false)
    expect(container.querySelector('[data-right-panel-bottom-content]')).not.toBeNull()
  })

  it('expands a collapsed bottom panel when one of its tabs is picked', () => {
    openPanel()
    act(() => button('Collapse bottom panel').click())
    act(() => tab('Bottom panel', 'Console').click())
    expect(layout().bottomCollapsed).toBe(false)
    expect(region('bottom')?.textContent).toContain('The browser is not open')
  })

  it('resizes the bottom panel by dragging the split, saving the height on release', () => {
    openPanel()
    const split = container.querySelector<HTMLElement>(
      '[role="separator"][aria-label="Resize bottom panel"]'
    )
    if (!split) throw new Error('missing split')
    expect(split.getAttribute('aria-valuenow')).toBe('280')

    const pointer = (type: string, clientY: number): void => {
      const event = new MouseEvent(type, { bubbles: true, clientY, button: 0 })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      act(() => split.dispatchEvent(event))
    }
    pointer('pointerdown', 500)
    pointer('pointermove', 400)
    expect(split.getAttribute('aria-valuenow')).toBe('380')
    expect(layout().bottomHeight).toBe(280)
    pointer('pointerup', 400)
    expect(layout().bottomHeight).toBe(380)
  })

  it('resizes the bottom panel with the arrow keys', () => {
    openPanel()
    const split = container.querySelector<HTMLElement>('[role="separator"]')
    act(() => split?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(layout().bottomHeight).toBeGreaterThan(280)
  })

  it('keeps a layout per project and persists it', () => {
    openPanel()
    act(() => tab('Files', 'Review').click())
    act(() => tab('Bottom panel', 'Console').click())

    useRightPanelStore.getState().toggle('project-2')
    routerMocks.params = { projectId: 'project-2' }
    act(() => useActiveWorkspaceStore.setState({ activeProjectId: 'project-2' }))
    act(() => root.render(<RightPanel key="project-2" />))
    expect(selected('Files')).toBe('Changes')
    expect(selected('Bottom panel')).toBe('Run')

    routerMocks.params = { projectId: 'project-1' }
    act(() => useActiveWorkspaceStore.setState({ activeProjectId: 'project-1' }))
    act(() => root.render(<RightPanel key="project-1" />))
    expect(selected('Files')).toBe('Review')
    expect(selected('Bottom panel')).toBe('Console')

    const stored = JSON.parse(window.localStorage.getItem(RIGHT_PANEL_STORAGE_KEY) ?? 'null')
    expect(stored.state.byProjectId['project-1']).toMatchObject({
      isOpen: true,
      fileTab: 'review',
      bottomTab: 'console'
    })
  })

  it('has no panel off a project page or for a project that is not in the list', () => {
    useRightPanelStore.getState().toggle('project-1')
    routerMocks.params = {}
    act(() => root.render(<RightPanel />))
    expect(panel()).toBeNull()

    useRightPanelStore.getState().toggle('project-9')
    routerMocks.params = { projectId: 'project-9' }
    act(() => root.render(<RightPanel key="missing" />))
    expect(panel()).toBeNull()
  })

  it('has no panel for a project that is not the active workspace', () => {
    useRightPanelStore.getState().toggle('project-2')
    routerMocks.params = { projectId: 'project-2' }
    act(() => root.render(<RightPanel />))
    expect(panel()).toBeNull()

    act(() => useActiveWorkspaceStore.setState({ activeProjectId: 'project-2' }))
    expect(panel()).not.toBeNull()
  })
})

describe('RightPanelToggle', () => {
  function toggleButton(): HTMLButtonElement {
    return button('Toggle right panel')
  }

  it("toggles the given project's panel, opening on its last layout", () => {
    act(() => root.render(<RightPanelToggle projectId="project-1" />))
    expect(toggleButton().getAttribute('aria-pressed')).toBe('false')

    act(() => toggleButton().click())
    expect(layout()).toMatchObject({ isOpen: true, fileTab: 'changes', bottomTab: 'run' })
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true')

    act(() => toggleButton().click())
    expect(layout().isOpen).toBe(false)
    expect(layout('project-2').isOpen).toBe(false)
  })

  it('is disabled on a page without a project', () => {
    act(() => root.render(<RightPanelToggle projectId={null} />))
    expect(toggleButton().disabled).toBe(true)
    act(() => toggleButton().click())
    expect(useRightPanelStore.getState().byProjectId).toEqual({})
  })
})
