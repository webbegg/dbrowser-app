// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type { DevServerPlan } from '@shared/contracts/devServer'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useAgentPanelStore } from '@renderer/agentPanelStore'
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
import { useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'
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
const initialAgentPanelState = useAgentPanelStore.getState()

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
  useAgentPanelStore.setState(initialAgentPanelState, true)
  useWorkspaceLayoutStore.setState({ front: null, rightProjectId: null })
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

  it('is 352px wide by default, and the width its project saved after that', () => {
    openPanel()
    expect(panel()?.style.width).toBe('352px')

    act(() => useRightPanelStore.getState().setWidth('project-1', 500))
    expect(panel()?.style.width).toBe('500px')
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
    expect(container.querySelector('[aria-label="Resize bottom panel"]')).toBeNull()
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
    const split = container.querySelector<HTMLElement>('[aria-label="Resize bottom panel"]')
    act(() => split?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(layout().bottomHeight).toBeGreaterThan(280)
  })

  describe('width', () => {
    function handle(): HTMLElement {
      const found = container.querySelector<HTMLElement>('[aria-label="Resize right panel"]')
      if (!found) throw new Error('missing right panel handle')
      return found
    }

    function pointer(target: HTMLElement, type: string, clientX: number): void {
      const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      act(() => target.dispatchEvent(event))
    }

    function key(target: HTMLElement, name: string): void {
      act(() => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })))
    }

    it('has a vertical separator on its left edge that reports the width', () => {
      openPanel()
      const separator = handle()
      expect(separator.getAttribute('role')).toBe('separator')
      expect(separator.getAttribute('aria-orientation')).toBe('vertical')
      expect(separator.getAttribute('aria-valuenow')).toBe('352')
      expect(separator.getAttribute('aria-valuemin')).toBe('352')
      expect(separator.getAttribute('aria-valuemax')).toBe('640')
      expect(separator.tabIndex).toBe(0)
      expect(panel()?.contains(separator)).toBe(true)
    })

    it('widens when dragged left and saves the width for the project', () => {
      openPanel()
      const separator = handle()
      Object.assign(separator, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn()
      })

      pointer(separator, 'pointerdown', 1000)
      pointer(separator, 'pointermove', 900)
      pointer(separator, 'pointerup', 900)

      expect(layout().width).toBe(452)
      expect(layout('project-2').width).toBeUndefined()
      expect(panel()?.style.width).toBe('452px')
      expect(handle().getAttribute('aria-valuenow')).toBe('452')
    })

    it('stops at the bounds when dragged', () => {
      openPanel()
      const separator = handle()
      Object.assign(separator, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn()
      })
      pointer(separator, 'pointerdown', 1000)
      pointer(separator, 'pointerup', 100)
      expect(layout().width).toBe(640)

      pointer(separator, 'pointerdown', 100)
      pointer(separator, 'pointerup', 1400)
      expect(layout().width).toBe(352)
    })

    it('resizes with the arrow keys: left widens, right narrows, within the bounds', () => {
      openPanel()
      key(handle(), 'ArrowLeft')
      expect(layout().width).toBe(376)
      key(handle(), 'ArrowLeft')
      key(handle(), 'ArrowRight')
      expect(layout().width).toBe(376)
      // It only widens: narrowing stops at the default, which is the minimum.
      key(handle(), 'ArrowRight')
      expect(layout().width).toBe(352)
      for (let press = 0; press < 20; press += 1) key(handle(), 'ArrowRight')
      expect(layout().width).toBe(352)
      for (let press = 0; press < 40; press += 1) key(handle(), 'ArrowLeft')
      expect(layout().width).toBe(640)
      key(handle(), 'ArrowUp')
      expect(layout().width).toBe(640)
    })

    it('cannot grow past the room the browser leaves it', () => {
      setWindowWidth(1000)
      openPanel()
      // 1000 − 76 (rail) − 480 (browser) leaves 444.
      for (let press = 0; press < 20; press += 1) key(handle(), 'ArrowLeft')
      expect(layout().width).toBeLessThanOrEqual(444)
      expect(panel()?.style.width).toBe(`${layout().width}px`)
      expect(Number.parseInt(panel()?.style.width ?? '0', 10)).toBe(444)
    })

    it('keeps the width of each project apart', () => {
      openPanel()
      key(handle(), 'ArrowLeft')
      useRightPanelStore.getState().toggle('project-2')
      routerMocks.params = { projectId: 'project-2' }
      act(() => useActiveWorkspaceStore.setState({ activeProjectId: 'project-2' }))
      act(() => root.render(<RightPanel key="project-2" />))
      expect(panel()?.style.width).toBe('352px')
      expect(layout('project-1').width).toBe(376)
    })

    describe('while shrunk for space', () => {
      function grab(): HTMLElement {
        const separator = handle()
        Object.assign(separator, {
          setPointerCapture: vi.fn(),
          hasPointerCapture: () => true,
          releasePointerCapture: vi.fn()
        })
        return separator
      }

      /** Stored 500 in a 1000px window: 1000 − 76 − 480 leaves 444, which is what shows. */
      function openShrunk(): void {
        useRightPanelStore.getState().setWidth('project-1', 500)
        setWindowWidth(1000)
        openPanel()
        expect(panel()?.style.width).toBe('444px')
      }

      it('reports the widest it can reach on this window as its maximum', () => {
        openShrunk()
        expect(handle().getAttribute('aria-valuemax')).toBe('444')
        setWindowWidth(1440)
        expect(handle().getAttribute('aria-valuemax')).toBe('640')
      })

      it('keeps the stored width on a click with no movement', () => {
        openShrunk()
        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        pointer(separator, 'pointerup', 1000)
        expect(layout().width).toBe(500)
        setWindowWidth(1440)
        expect(panel()?.style.width).toBe('500px')
      })

      it('keeps the stored width and the front on a click that jitters 1px while a frame runs', async () => {
        openShrunk()
        act(() => useWorkspaceLayoutStore.getState().bringToFront('agent'))
        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        pointer(separator, 'pointermove', 1001)
        await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
        pointer(separator, 'pointerup', 1001)
        expect(layout().width).toBe(500)
        expect(useWorkspaceLayoutStore.getState().front).toBe('agent')
      })

      it('saves nothing on a click when no width was stored', () => {
        setWindowWidth(1000)
        openPanel()
        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        pointer(separator, 'pointerup', 1000)
        expect(layout()).not.toHaveProperty('width')
      })

      it('keeps the stored width when the window loses focus mid-click', () => {
        openShrunk()
        act(() => useWorkspaceLayoutStore.getState().bringToFront('agent'))
        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        act(() => {
          window.dispatchEvent(new Event('blur'))
        })
        expect(layout().width).toBe(500)
        expect(useWorkspaceLayoutStore.getState().front).toBe('agent')
      })

      it('leaves the panel in front of it alone on a click', () => {
        useRightPanelStore.getState().setWidth('project-1', 500)
        openPanel()
        act(() => useAgentPanelStore.getState().show('project-1'))
        // 1440 − 76 − 420 − 480 leaves 464 for the right panel opened earlier.
        expect(useWorkspaceLayoutStore.getState().front).toBe('agent')
        expect(panel()?.style.width).toBe('464px')

        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        pointer(separator, 'pointerup', 1000)
        expect(useWorkspaceLayoutStore.getState().front).toBe('agent')
        expect(panel()?.style.width).toBe('464px')
        expect(layout().width).toBe(500)
      })

      it('keeps the stored width when ArrowLeft cannot widen it any further', () => {
        openShrunk()
        key(handle(), 'ArrowLeft')
        expect(layout().width).toBe(500)
        expect(panel()?.style.width).toBe('444px')
      })

      it('saves the narrowed width on ArrowRight', () => {
        openShrunk()
        key(handle(), 'ArrowRight')
        expect(layout().width).toBe(420)
        expect(panel()?.style.width).toBe('420px')
      })

      it('saves the width of a drag that narrows it', () => {
        openShrunk()
        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        pointer(separator, 'pointermove', 1044)
        pointer(separator, 'pointerup', 1044)
        expect(layout().width).toBe(400)
        expect(panel()?.style.width).toBe('400px')
      })

      it('keeps the stored width through a drag that tries to widen it', () => {
        openShrunk()
        const separator = grab()
        pointer(separator, 'pointerdown', 1000)
        pointer(separator, 'pointermove', 900)
        pointer(separator, 'pointerup', 900)
        expect(layout().width).toBe(500)
        expect(panel()?.style.width).toBe('444px')
      })
    })
  })

  describe('on a narrow window', () => {
    it('stays at its 352px minimum when that leaves the browser short, never below it', () => {
      setWindowWidth(800)
      openPanel()
      expect(panel()?.style.width).toBe('352px')
      // The stored width is untouched by the fit.
      expect(layout().width).toBeUndefined()
    })

    it('shrinks a wide panel to leave the browser 480px, down to 352px, and follows the window as it resizes', () => {
      useRightPanelStore.getState().setWidth('project-1', 500)
      setWindowWidth(1100)
      openPanel()
      // 1100 − 76 − 480 = 544 is room enough.
      expect(panel()?.style.width).toBe('500px')
      setWindowWidth(1000)
      // 1000 − 76 − 480 = 444.
      expect(panel()?.style.width).toBe('444px')
      setWindowWidth(900)
      // 900 − 76 − 480 = 344 is under the minimum, so it stops at 352.
      expect(panel()?.style.width).toBe('352px')
      setWindowWidth(1440)
      expect(panel()?.style.width).toBe('500px')
      expect(layout().width).toBe(500)
    })

    it('is hidden for the agent opened after it, keeping its open state, and returns on its toggle', () => {
      setWindowWidth(1100)
      act(() =>
        root.render(
          <>
            <RightPanelToggle projectId="project-1" />
            <RightPanel />
          </>
        )
      )
      const toggle = (): HTMLButtonElement => button('Toggle right panel')

      act(() => toggle().click())
      expect(panel()).not.toBeNull()
      expect(toggle().getAttribute('aria-pressed')).toBe('true')

      act(() => useAgentPanelStore.getState().show('project-1'))
      expect(panel()).toBeNull()
      expect(layout().isOpen).toBe(true)
      expect(toggle().getAttribute('aria-pressed')).toBe('false')

      // The toggle brings the hidden panel back (and puts the agent away) instead of closing it.
      act(() => toggle().click())
      expect(layout().isOpen).toBe(true)
      expect(panel()).not.toBeNull()
      expect(toggle().getAttribute('aria-pressed')).toBe('true')
      expect(useWorkspaceLayoutStore.getState().front).toBe('right')

      act(() => toggle().click())
      expect(layout().isOpen).toBe(false)
      expect(panel()).toBeNull()
    })

    it('comes back by itself when the window grows', () => {
      setWindowWidth(1100)
      openPanel()
      act(() => useAgentPanelStore.getState().show('project-1'))
      expect(panel()).toBeNull()

      setWindowWidth(1440)
      expect(panel()).not.toBeNull()
      expect(panel()?.style.width).toBe('352px')
    })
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
