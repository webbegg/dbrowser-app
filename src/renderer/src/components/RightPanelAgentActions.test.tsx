// @vitest-environment jsdom
// The right panel's agent actions (Review, and Create PR in the header),
// rendered with the agent panel beside it, as the workspace shell shows it,
// and a fake desktop bridge whose agent session attaches when the test says.
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import type { LocalChangesResponse } from '@shared/contracts/localChanges'
import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import type { AgentTerminalOpenInput, TerminalSnapshot } from '@shared/contracts/terminal'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useAgentPanelStore } from '@renderer/agentPanelStore'
import { AgentPanel } from '@renderer/components/agent/AgentPanel'
import type { XtermSessionSource } from '@renderer/components/terminal/XtermPane'
import { useCurrentPullRequestStore } from '@renderer/currentPullRequestStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { useLocalChangesStore } from '@renderer/localChangesStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanel } from './RightPanel'
import { detail, FETCHED_AT } from './rightPanel/pullRequestHeader.fixture'

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select({ projectId: 'project-1' })
}))

vi.mock('./terminal/TerminalView', () => ({
  TerminalView: () => <div />
}))

// xterm needs a real layout; this pane only attaches its session, as the real one does on mount.
vi.mock('@renderer/components/terminal/XtermPane', () => ({
  XtermPane: ({ source }: { source: XtermSessionSource }) => {
    useEffect(
      () =>
        source.attach(
          { cols: 80, rows: 24 },
          { write: () => undefined, onSnapshot: () => undefined }
        ),
      [source]
    )
    return <div data-xterm-pane="" />
  }
}))

const MERGE_BASE = '0123456789abcdef0123456789abcdef01234567'

const LOCAL_CHANGES: LocalChangesResponse = {
  ok: true,
  branch: 'feat/header',
  defaultBranch: 'main',
  defaultBranchRef: 'origin/main',
  mergeBase: MERGE_BASE,
  files: [
    {
      path: 'src/app.ts',
      previousPath: null,
      status: 'modified',
      additions: 3,
      deletions: 1,
      binary: false
    }
  ],
  fetchedAt: FETCHED_AT
}

function currentPullRequest(pullRequest: PullRequestDetail | null): CurrentPullRequestResponse {
  return {
    ok: true,
    branch: 'feat/header',
    repository: 'acme/web',
    pullRequest,
    fetchedAt: FETCHED_AT
  }
}

function snapshotFor(input: AgentTerminalOpenInput): TerminalSnapshot {
  return {
    terminalId: 'agent-claude',
    projectId: input.projectId,
    status: 'running',
    pid: 100,
    shell: '/bin/zsh',
    exitCode: null,
    signal: null,
    createdAt: FETCHED_AT,
    history: ''
  }
}

/** The agent panel where the workspace shell puts it, beside the page's right panel. */
function Workspace(): React.JSX.Element {
  const agentFor = useAgentPanelStore((state) => state.openFor)
  return (
    <>
      {agentFor === null ? null : <AgentPanel projectId={agentFor} />}
      <RightPanel />
    </>
  )
}

const initialAgentPanelState = useAgentPanelStore.getState()
let root: Root
let container: HTMLDivElement
let opens: Array<{ input: AgentTerminalOpenInput; resolve: (s: TerminalSnapshot) => void }>
let writeTerminal: ReturnType<typeof vi.fn<(input: { terminalId: string; data: string }) => void>>
let getCurrentPullRequest: ReturnType<typeof vi.fn<() => Promise<CurrentPullRequestResponse>>>
let getLocalChanges: ReturnType<typeof vi.fn<() => Promise<LocalChangesResponse>>>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // Wide enough for the agent panel beside the right panel (jsdom's 1024px is not).
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
  window.localStorage.clear()
  opens = []
  writeTerminal = vi.fn()
  getCurrentPullRequest = vi.fn(async () => currentPullRequest(null))
  getLocalChanges = vi.fn(async () => LOCAL_CHANGES)
  Object.assign(window, {
    desktopBridge: {
      getCurrentPullRequest,
      getLocalChanges,
      openAgentTerminal: (input: AgentTerminalOpenInput) =>
        new Promise<TerminalSnapshot>((resolve) => opens.push({ input, resolve })),
      writeTerminal,
      resizeTerminal: vi.fn(),
      onTerminalEvent: vi.fn(() => () => undefined)
    }
  })
  useProjectsStore.setState({ projects: [{ id: 'project-1', title: 'Project 1' } as Project] })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useAgentPanelStore.getState().hide()
  useAgentPanelStore.setState(initialAgentPanelState, true)
  useRightPanelStore.setState({ byProjectId: {} })
  useRightPanelStore.getState().toggle('project-1')
  useDevServerStore.setState({ projects: {} })
  useLocalChangesStore.setState({ byProjectId: {} })
  useCurrentPullRequestStore.setState({ byProjectId: {} })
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

async function renderWorkspace(): Promise<void> {
  act(() => root.render(<Workspace />))
  await settle()
}

/** Main answers the agent panel's open: the session is attached. */
async function attachAgent(): Promise<void> {
  for (const open of opens.splice(0)) open.resolve(snapshotFor(open.input))
  await settle()
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent === name
  )
  if (!found) throw new Error(`No ${name} button`)
  return found
}

function agentPanel(): HTMLElement | null {
  return container.querySelector('aside[aria-label="Claude agent"]')
}

function written(): string[] {
  return writeTerminal.mock.calls.map(([input]) => input.data)
}

describe('RightPanel Review tab', () => {
  beforeEach(() => {
    useRightPanelStore.getState().selectFileTab('project-1', 'review')
  })

  it('opens the agent panel and writes the review prompt once the session attaches', async () => {
    await renderWorkspace()
    expect(container.textContent).toContain('Ask the agent to review')
    expect(container.textContent).not.toContain('Claude')
    expect(container.textContent).toContain('main')

    act(() => button('Review changes').click())
    await settle()
    expect(agentPanel()).not.toBeNull()
    expect(opens).toHaveLength(1)
    expect(writeTerminal).not.toHaveBeenCalled()

    await attachAgent()

    expect(written()).toHaveLength(1)
    const [prompt] = written()
    expect(prompt).toMatch(/^Review the changes on branch `feat\/header`/)
    expect(prompt).toContain('the default branch `main`')
    expect(prompt).toContain(`merge-base \`${MERGE_BASE}\``)
    expect(prompt?.endsWith('\r')).toBe(true)
    expect(prompt?.slice(0, -1)).not.toMatch(/[\r\n]/)
    expect(writeTerminal.mock.calls[0]?.[0].terminalId).toBe('agent-claude')
  })

  it('never sends a duplicate prompt when clicked twice before the session attaches', async () => {
    await renderWorkspace()

    act(() => button('Review changes').click())
    act(() => button('Review changes').click())
    await settle()
    await attachAgent()

    expect(agentPanel()).not.toBeNull()
    expect(written()).toHaveLength(1)
  })

  it('cannot review until the changes against the default branch are known', async () => {
    getLocalChanges.mockResolvedValue({
      ok: false,
      error: { kind: 'no_default_branch', message: 'No default branch found.' }
    })
    await renderWorkspace()

    expect(button('Review changes').disabled).toBe(true)
    expect(container.textContent).toContain('No default branch found.')
  })
})

describe('RightPanel Create PR', () => {
  it('appears only when the branch has no pull request', async () => {
    getCurrentPullRequest.mockResolvedValue(currentPullRequest(detail()))
    await renderWorkspace()
    expect(container.textContent).not.toContain('Create PR')
  })

  it('is not offered on a detached HEAD, which has no branch to open it from', async () => {
    getCurrentPullRequest.mockResolvedValue({ ...currentPullRequest(null), branch: null })
    await renderWorkspace()
    expect(container.textContent).toContain('Detached HEAD')
    expect(container.textContent).not.toContain('Create PR')
  })

  it('opens the agent panel and writes the create-PR prompt once the session attaches', async () => {
    await renderWorkspace()

    act(() => button('Create PR').click())
    act(() => button('Create PR').click())
    await settle()
    expect(agentPanel()).not.toBeNull()
    expect(writeTerminal).not.toHaveBeenCalled()

    await attachAgent()

    expect(written()).toHaveLength(1)
    const [prompt] = written()
    expect(prompt).toMatch(/^Create a GitHub pull request for branch `feat\/header`/)
    expect(prompt).toContain('the default branch `main`')
    expect(prompt).toContain(`merge-base \`${MERGE_BASE}\``)
    expect(prompt?.endsWith('\r')).toBe(true)
  })
})
