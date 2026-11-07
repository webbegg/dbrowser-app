// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopBridge, Project, WorkspaceSwitchPreview } from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useAgentPanelStore } from '@renderer/agentPanelStore'
import { onOpenCommandPalette } from '@renderer/commandPaletteBus'
import { useProjectsStore } from '@renderer/projectsStore'
import {
  selectProjectRightPanel,
  useRightPanelStore,
  type ProjectRightPanel
} from '@renderer/rightPanelStore'
import { useTerminalStore } from '@renderer/terminalStore'
import { useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'
import { RightPanel, RightPanelToggle } from '@renderer/components/RightPanel'
import { WorkspaceShell } from './WorkspaceShell'

const routerMocks = vi.hoisted(() => ({
  pathname: '/',
  params: {} as { projectId?: string },
  navigate: vi.fn(async () => undefined)
}))

// xterm needs a real layout; the pane's attach is covered by the agent panel store.
vi.mock('@renderer/components/terminal/XtermPane', () => ({
  XtermPane: ({ sessionKey }: { sessionKey: string }) => <div data-xterm-session={sessionKey} />
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: ({ select }: { select: (location: { pathname: string }) => unknown }) =>
    select({ pathname: routerMocks.pathname }),
  useNavigate: () => routerMocks.navigate,
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select(routerMocks.params)
}))

type WorkspaceBridge = Pick<
  DesktopBridge,
  'getActiveWorkspace' | 'previewWorkspaceSwitch' | 'switchWorkspace' | 'onActiveWorkspaceChange'
>

function project(id: string, workspaceRoot: string, lastOpenedAt: string): Project {
  return { id, title: id, workspaceRoot, createdAt: '2026-01-01T00:00:00.000Z', lastOpenedAt }
}

const PROJECTS = [
  project('web', '/code/shop/web', '2026-10-30T10:00:00.000Z'),
  project('docs', '/notes/handbook', '2026-10-01T09:00:00.000Z'),
  project('api', '/code/shop/api', '2026-10-31T09:00:00.000Z')
]

/** web runs its dev server; leaving it for docs or api says so. */
function previewFor(from: string | null, to: string | null): WorkspaceSwitchPreview {
  const closes: WorkspaceSwitchPreview['closes'] =
    from === 'web' && to !== 'web' ? ['devServer', 'browser'] : []
  const blockers = closes.filter((entry) => entry === 'devServer')
  return { from, to, closes, blockers, needsConfirm: blockers.length > 0 }
}

let root: Root
let container: HTMLDivElement
let bridge: WorkspaceBridge
const initialTerminalState = useTerminalStore.getState()

function terminalPanel(): ProjectRightPanel {
  return selectProjectRightPanel(useRightPanelStore.getState(), 'web')
}
const initialAgentPanelState = useAgentPanelStore.getState()

function renderShell(
  activeProjectId: string | null,
  pathname: string,
  page: React.ReactNode = <div data-testid="page" />
): void {
  routerMocks.pathname = pathname
  routerMocks.params = pathname.startsWith('/projects/')
    ? { projectId: pathname.split('/')[2] }
    : {}
  useActiveWorkspaceStore.setState({ activeProjectId, loaded: true, pending: null })
  bridge.previewWorkspaceSwitch = vi.fn(async (to: string | null) =>
    previewFor(activeProjectId, to)
  )
  act(() => root.render(<WorkspaceShell>{page}</WorkspaceShell>))
}

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

function rightPanel(): HTMLElement | null {
  return container.querySelector('aside[aria-label="Right panel"]')
}

const WITH_RIGHT_PANEL = (
  <>
    <RightPanelToggle projectId="web" />
    <RightPanel />
  </>
)

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

function launcher(): HTMLElement | null {
  return container.querySelector('[role="dialog"][aria-label="Workspaces"]')
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (element) =>
      element.getAttribute('aria-label') === label || element.textContent?.trim() === label
  )
  if (!found) throw new Error(`missing button ${label}`)
  return found
}

function agentPanel(): HTMLElement | null {
  return container.querySelector('aside[aria-label="Claude agent"]')
}

function rows(): string[] {
  return [...container.querySelectorAll<HTMLElement>('[data-launcher-workspace]')].map(
    (row) => row.dataset.launcherWorkspace ?? ''
  )
}

function row(id: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(`[data-launcher-workspace="${id}"]`)
  if (!found) throw new Error(`missing row ${id}`)
  return found
}

function search(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search workspaces"]')
  if (!input) throw new Error('missing search')
  return input
}

function type(input: HTMLInputElement, value: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setValue?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function press(target: Element, key: string): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}

async function openLauncher(): Promise<void> {
  act(() => button('web — switch workspace').click())
  await settle()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  )
  bridge = {
    getActiveWorkspace: vi.fn(async () => ({ activeProjectId: null })),
    previewWorkspaceSwitch: vi.fn(async (to: string | null) => previewFor(null, to)),
    switchWorkspace: vi.fn(async (to: string | null) => ({ activeProjectId: to, failures: [] })),
    onActiveWorkspaceChange: vi.fn(() => () => undefined)
  }
  vi.stubGlobal('desktopBridge', bridge)
  routerMocks.navigate.mockClear()
  useProjectsStore.setState({ projects: PROJECTS })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  useProjectsStore.setState({ projects: null })
  useTerminalStore.setState(initialTerminalState, true)
  useRightPanelStore.setState({ byProjectId: {} })
  useAgentPanelStore.setState(initialAgentPanelState, true)
  useWorkspaceLayoutStore.setState({ front: null, rightProjectId: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false, pending: null })
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 })
})

describe('WorkspaceShell', () => {
  it('is the home screen with no active workspace, and cannot be closed there', async () => {
    renderShell(null, '/')
    await settle()

    expect(launcher()).not.toBeNull()
    expect(container.querySelector('button[aria-label="Close"]')).toBeNull()
    press(search(), 'Escape')
    expect(launcher()).not.toBeNull()
    expect(button('Open api').disabled).toBe(false)
  })

  it('disables Browser, Pull requests and Environment with no active workspace, never Settings', () => {
    renderShell(null, '/settings')

    expect(launcher()).toBeNull()
    expect(button('Browser').disabled).toBe(true)
    expect(button('Pull requests').disabled).toBe(true)
    expect(button('Environment').disabled).toBe(true)
    expect(button('Terminal').disabled).toBe(true)
    expect(button('Agent').disabled).toBe(true)
    expect(button('Settings').disabled).toBe(false)
    act(() => button('Settings').click())
    expect(routerMocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: '/settings' })
  })

  it('takes the rail to the active workspace browser and its pull requests', () => {
    renderShell('web', '/settings')

    act(() => button('Browser').click())
    act(() => button('Pull requests').click())
    expect(routerMocks.navigate.mock.calls).toEqual([
      [{ to: '/projects/$projectId', params: { projectId: 'web' } }],
      [{ to: '/pull-requests' }]
    ])
  })

  it('opens the Environment page from the rail and marks it current there', () => {
    renderShell('web', '/settings')
    expect(button('Environment').getAttribute('aria-current')).toBeNull()
    act(() => button('Environment').click())
    expect(routerMocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: '/environment' })

    renderShell('web', '/environment')
    expect(button('Environment').getAttribute('aria-current')).toBe('page')
    expect(button('Pull requests').getAttribute('aria-current')).toBeNull()
  })

  it('orders the rail: Browser, Pull requests, Agent, then Terminal, Environment and Settings at the bottom', () => {
    renderShell('web', '/projects/web')

    const labels = [
      ...container.querySelectorAll<HTMLButtonElement>('nav[aria-label="Workspace"] button')
    ]
      .slice(1)
      .map((element) => element.getAttribute('aria-label'))
    expect(labels).toEqual([
      'Browser',
      'Pull requests',
      'Agent',
      'Terminal',
      'Environment',
      'Settings'
    ])
  })

  it('shows and hides the Claude agent panel of the active workspace from the rail', () => {
    renderShell('web', '/pull-requests')
    expect(agentPanel()).toBeNull()

    act(() => button('Agent').click())
    expect(agentPanel()).not.toBeNull()
    expect(button('Agent').getAttribute('aria-pressed')).toBe('true')
    expect(routerMocks.navigate).not.toHaveBeenCalled()

    act(() => button('Hide agent').click())
    expect(agentPanel()).toBeNull()
    expect(button('Agent').getAttribute('aria-pressed')).toBe('false')
  })

  describe('fitting the agent and right panels to the window', () => {
    function width(element: HTMLElement | null): string | undefined {
      return element?.style.width
    }

    it('opening the agent hides the right panel on a narrow window, and its toggle brings it back', () => {
      setWindowWidth(1100)
      renderShell('web', '/projects/web', WITH_RIGHT_PANEL)
      const toggle = (): HTMLButtonElement => button('Toggle right panel')

      act(() => toggle().click())
      expect(rightPanel()).not.toBeNull()
      expect(agentPanel()).toBeNull()

      act(() => button('Agent').click())
      expect(agentPanel()).not.toBeNull()
      expect(rightPanel()).toBeNull()
      // Hidden for space, not closed: it keeps its open state and the toggle reads "off".
      expect(terminalPanel().isOpen).toBe(true)
      expect(toggle().getAttribute('aria-pressed')).toBe('false')
      expect(button('Agent').getAttribute('aria-pressed')).toBe('true')

      act(() => toggle().click())
      expect(rightPanel()).not.toBeNull()
      expect(agentPanel()).toBeNull()
      expect(useAgentPanelStore.getState().openFor).toBe('web')
      expect(toggle().getAttribute('aria-pressed')).toBe('true')
      // The rail reads what is shown too: the agent is open but hidden for space.
      expect(button('Agent').getAttribute('aria-pressed')).toBe('false')

      // The Agent button brings the hidden agent back, hiding the right panel again.
      act(() => button('Agent').click())
      expect(agentPanel()).not.toBeNull()
      expect(rightPanel()).toBeNull()
    })

    it('shows both once the window is wide enough, live, with no reload', () => {
      setWindowWidth(1100)
      renderShell('web', '/projects/web', WITH_RIGHT_PANEL)
      act(() => button('Toggle right panel').click())
      act(() => button('Agent').click())
      expect(rightPanel()).toBeNull()

      setWindowWidth(1440)
      expect(width(agentPanel())).toBe('420px')
      expect(width(rightPanel())).toBe('352px')

      setWindowWidth(1100)
      expect(rightPanel()).toBeNull()
      expect(agentPanel()).not.toBeNull()
    })

    it('shrinks the panel opened earlier first, leaving the stored widths alone', () => {
      setWindowWidth(1400)
      useRightPanelStore.getState().setWidth('web', 500)
      renderShell('web', '/projects/web', WITH_RIGHT_PANEL)
      act(() => button('Toggle right panel').click())
      act(() => button('Agent').click())
      // 844 free: the agent is in front and keeps 420, the right panel opened earlier gives way.
      expect(width(agentPanel())).toBe('420px')
      expect(width(rightPanel())).toBe('424px')

      act(() => button('Toggle right panel').click())
      expect(terminalPanel().isOpen).toBe(false)
      act(() => button('Toggle right panel').click())
      // Now the right panel is in front and keeps 500, the agent gives way.
      expect(width(rightPanel())).toBe('500px')
      expect(width(agentPanel())).toBe('344px')
      expect(useAgentPanelStore.getState().width).toBe(420)
      expect(terminalPanel().width).toBe(500)
    })

    it('never shrinks the right panel below 352px: the agent gives way to its own minimum, then the right panel shrinks no further', () => {
      setWindowWidth(1280)
      renderShell('web', '/projects/web', WITH_RIGHT_PANEL)
      act(() => button('Toggle right panel').click())
      act(() => button('Agent').click())
      // 724 free: the right panel sits at its 352px minimum, the agent in front takes the rest.
      expect(width(rightPanel())).toBe('352px')
      expect(width(agentPanel())).toBe('372px')

      act(() => button('Toggle right panel').click())
      act(() => button('Toggle right panel').click())
      expect(width(rightPanel())).toBe('352px')
      expect(width(agentPanel())).toBe('372px')
      expect(useAgentPanelStore.getState().width).toBe(420)
      expect(terminalPanel().width).toBeUndefined()
    })

    it('leaves the agent its whole width on pages without a right panel', () => {
      setWindowWidth(1100)
      useRightPanelStore.getState().toggle('web')
      renderShell('web', '/settings', WITH_RIGHT_PANEL)
      act(() => button('Agent').click())

      expect(width(agentPanel())).toBe('420px')
      expect(rightPanel()).toBeNull()
    })

    it('resizes the agent with its handle, never past what leaves the browser 480px', () => {
      setWindowWidth(1000)
      renderShell('web', '/projects/web')
      act(() => button('Agent').click())
      const handle = container.querySelector<HTMLElement>('[aria-label="Resize agent panel"]')
      if (!handle) throw new Error('missing agent handle')
      expect(handle.getAttribute('aria-valuenow')).toBe('420')

      const key = (name: string): void => {
        act(() => {
          handle.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
        })
      }
      key('ArrowLeft')
      expect(useAgentPanelStore.getState().width).toBe(396)
      key('ArrowRight')
      key('ArrowRight')
      // 1000 − 76 − 480 leaves 444.
      expect(useAgentPanelStore.getState().width).toBe(444)
      expect(width(agentPanel())).toBe('444px')
    })

    describe('the agent handle while the agent is shrunk for space', () => {
      function agentHandle(): HTMLElement {
        const found = container.querySelector<HTMLElement>('[aria-label="Resize agent panel"]')
        if (!found) throw new Error('missing agent handle')
        return found
      }

      function pointer(target: HTMLElement, type: string, clientX: number): void {
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 })
        Object.defineProperty(event, 'pointerId', { value: 1 })
        act(() => target.dispatchEvent(event))
      }

      function key(name: string): void {
        act(() => {
          agentHandle().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
        })
      }

      /** 1280 − 76 − 352 − 480 leaves the agent 372 of its stored 420, the right panel in front. */
      function openShrunkAgent(): void {
        setWindowWidth(1280)
        renderShell('web', '/projects/web', WITH_RIGHT_PANEL)
        act(() => button('Toggle right panel').click())
        act(() => button('Agent').click())
        act(() => button('Toggle right panel').click())
        act(() => button('Toggle right panel').click())
        expect(width(agentPanel())).toBe('372px')
        expect(useWorkspaceLayoutStore.getState().front).toBe('right')
      }

      it('keeps the stored width and the front on a click with no movement', () => {
        openShrunkAgent()
        const handle = agentHandle()
        Object.assign(handle, {
          setPointerCapture: vi.fn(),
          hasPointerCapture: () => true,
          releasePointerCapture: vi.fn()
        })
        pointer(handle, 'pointerdown', 372)
        pointer(handle, 'pointerup', 372)

        expect(useAgentPanelStore.getState().width).toBe(420)
        expect(useWorkspaceLayoutStore.getState().front).toBe('right')
        expect(width(agentPanel())).toBe('372px')
        setWindowWidth(1440)
        expect(width(agentPanel())).toBe('420px')
      })

      it('keeps the stored width when ArrowRight cannot widen it, and saves what ArrowLeft narrows', () => {
        openShrunkAgent()
        key('ArrowRight')
        expect(useAgentPanelStore.getState().width).toBe(420)

        key('ArrowLeft')
        expect(useAgentPanelStore.getState().width).toBe(348)
        expect(width(agentPanel())).toBe('348px')
      })

      it('reports the widest it can reach on this window as its maximum', () => {
        setWindowWidth(1000)
        renderShell('web', '/projects/web')
        act(() => button('Agent').click())
        expect(agentHandle().getAttribute('aria-valuemax')).toBe('444')
        setWindowWidth(1440)
        // 1440 − 76 − 480 leaves 884, under the agent's own 900 maximum.
        expect(agentHandle().getAttribute('aria-valuemax')).toBe('884')
      })
    })
  })

  it("never shows another workspace's agent panel", () => {
    useAgentPanelStore.getState().toggle('docs')
    renderShell('web', '/projects/web')

    expect(agentPanel()).toBeNull()
    expect(button('Agent').getAttribute('aria-pressed')).toBe('false')
  })

  it('offers a restart once the agent shell exited', () => {
    useAgentPanelStore.getState().toggle('web')
    const session = useAgentPanelStore.getState().session
    if (session)
      useAgentPanelStore.setState({ session: { ...session, status: 'exited', exitCode: 0 } })
    renderShell('web', '/projects/web')

    expect(agentPanel()?.textContent).toContain('Process exited (code 0)')
    act(() => button('Restart').click())
    expect(useAgentPanelStore.getState().session).toMatchObject({
      status: 'starting',
      generation: 2
    })
  })

  it("toggles the workspace's terminals in its right panel from the rail on its browser", () => {
    const ensureTerminal = vi.fn()
    useTerminalStore.setState({ ensureTerminal })
    // Pressed means shown, so the browser page renders its right panel, as in the app.
    renderShell('web', '/projects/web', WITH_RIGHT_PANEL)

    act(() => button('Terminal').click())

    expect(terminalPanel()).toMatchObject({ isOpen: true, bottomTab: 'terminal' })
    expect(ensureTerminal).toHaveBeenCalledExactlyOnceWith('web')
    expect(button('Terminal').getAttribute('aria-pressed')).toBe('true')

    act(() => button('Terminal').click())

    expect(terminalPanel().isOpen).toBe(false)
    expect(button('Terminal').getAttribute('aria-pressed')).toBe('false')
    expect(routerMocks.navigate).not.toHaveBeenCalled()
  })

  it('opens the workspace browser on its terminals from any other page', () => {
    const ensureTerminal = vi.fn()
    useTerminalStore.setState({ ensureTerminal })
    renderShell('web', '/pull-requests')

    act(() => button('Terminal').click())

    expect(routerMocks.navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/projects/$projectId',
      params: { projectId: 'web' }
    })
    expect(terminalPanel()).toMatchObject({ isOpen: true, bottomTab: 'terminal' })
    expect(ensureTerminal).toHaveBeenCalledExactlyOnceWith('web')
  })

  it('leaves the Terminal button unpressed while the panel shows another tab', () => {
    useRightPanelStore.getState().openBottomTab('web', 'run')
    renderShell('web', '/projects/web')

    expect(button('Terminal').getAttribute('aria-pressed')).toBe('false')
  })

  it('lists workspaces by recency and filters them by title or folder', async () => {
    renderShell('web', '/projects/web')
    await openLauncher()

    expect(rows()).toEqual(['api', 'web', 'docs'])
    type(search(), 'shop')
    expect(rows()).toEqual(['api', 'web'])
    type(search(), 'handbook')
    expect(rows()).toEqual(['docs'])
  })

  it("spells out what leaving stops from main's preview, and names the action", async () => {
    renderShell('web', '/projects/web')
    await openLauncher()

    expect(bridge.previewWorkspaceSwitch).toHaveBeenCalledWith('api')
    expect(launcher()?.textContent).toContain('Leaving web stops:')
    expect(launcher()?.textContent).toContain('The dev server')
    expect(button('Stop web and open api').disabled).toBe(false)

    act(() => row('web').click())
    expect(button('Back to web').disabled).toBe(false)
    expect(launcher()?.textContent).not.toContain('Leaving web stops:')
  })

  it('says when nothing is running in the active workspace', async () => {
    renderShell('api', '/projects/api')
    act(() => button('api — switch workspace').click())
    await settle()

    expect(launcher()?.textContent).toContain('Nothing is running in api.')
    expect(button('Open web').disabled).toBe(false)
  })

  it('commits with exactly one switch call and no second question', async () => {
    renderShell('web', '/projects/web')
    await openLauncher()

    await act(async () => button('Stop web and open api').click())

    expect(bridge.switchWorkspace).toHaveBeenCalledExactlyOnceWith('api')
    expect(useActiveWorkspaceStore.getState()).toMatchObject({
      activeProjectId: 'api',
      pending: null
    })
    expect(routerMocks.navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/projects/$projectId',
      params: { projectId: 'api' }
    })
    expect(launcher()).toBeNull()
  })

  it('opens the selection with Enter in the search or a double click', async () => {
    renderShell(null, '/')
    await settle()
    type(search(), 'doc')
    await act(async () => press(search(), 'Enter'))
    expect(bridge.switchWorkspace).toHaveBeenCalledExactlyOnceWith('docs')

    act(() => root.unmount())
    root = createRoot(container)
    renderShell(null, '/')
    await settle()
    act(() => row('web').click())
    await act(async () => row('web').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    expect(bridge.switchWorkspace).toHaveBeenLastCalledWith('web')
  })

  it('leaves everything as it was on Escape or the close button', async () => {
    renderShell('web', '/projects/web')
    await openLauncher()
    press(search(), 'Escape')
    expect(launcher()).toBeNull()

    await openLauncher()
    act(() => button('Close').click())
    expect(launcher()).toBeNull()
    expect(bridge.switchWorkspace).not.toHaveBeenCalled()
    expect(routerMocks.navigate).not.toHaveBeenCalled()
    expect(useActiveWorkspaceStore.getState().activeProjectId).toBe('web')
  })

  it('offers to add a workspace from the launcher', async () => {
    const opened = vi.fn()
    const stop = onOpenCommandPalette(opened)
    renderShell(null, '/')
    await settle()

    act(() => button('Add workspace…').click())
    expect(opened).toHaveBeenCalledExactlyOnceWith({ open: 'add-project' })
    stop()
  })
})
