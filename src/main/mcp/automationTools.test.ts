import type { Page } from 'playwright-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AutomationTimeoutError } from '../automation/automationSessions'
import { registerAutomationTools } from './automationTools'
import type { McpActiveWorkspace } from './automationToolInputs'
import { createToolHarness, resultText } from './toolTestHarness'

interface FakeLocator {
  readonly press: ReturnType<typeof vi.fn>
  readonly waitFor: ReturnType<typeof vi.fn>
}

type FakePage = ReturnType<typeof createFakePage>

/** A Playwright page with only what the tested tools touch. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the fake's shape is its inferred type
function createFakePage() {
  const locators = new Map<string, FakeLocator>()
  const locator = (key: string): FakeLocator => {
    let found = locators.get(key)
    if (!found) {
      found = { press: vi.fn(async () => undefined), waitFor: vi.fn(async () => undefined) }
      locators.set(key, found)
    }
    return found
  }
  const page = {
    locators,
    keyboard: { press: vi.fn(async () => undefined) },
    locator: (selector: string) => locator(`selector:${selector}`),
    getByRef: (ref: string) => locator(`ref:${ref}`),
    getByText: (text: string) => ({ first: () => locator(`text:${text}`) }),
    waitForURL: vi.fn(async () => undefined),
    url: () => 'http://127.0.0.1:5173/done',
    // Runs the page function here, as the page would.
    evaluate: vi.fn(async (fn: (arg: unknown) => unknown, arg: unknown) => fn(arg))
  }
  return page
}

interface Setup {
  readonly harness: ReturnType<typeof createToolHarness>
  readonly page: FakePage
  readonly run: ReturnType<typeof vi.fn>
}

function setup(
  options: {
    active?: McpActiveWorkspace | null
    open?: string[]
    run?: (projectId: string, action: (page: Page) => Promise<unknown>) => Promise<unknown>
  } = {}
): Setup {
  const page = createFakePage()
  const run = vi.fn(
    options.run ??
      (async (_projectId: string, action: (page: Page) => Promise<unknown>) =>
        action(page as unknown as Page))
  )
  const harness = createToolHarness()
  registerAutomationTools(harness.server, {
    openProjectIds: () => options.open ?? ['project-1', 'project-2'],
    activeWorkspace: async () =>
      options.active === undefined ? { projectId: 'project-1', title: 'web' } : options.active,
    sessions: { run: run as never }
  })
  return { harness, page, run }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('automation tool handlers', () => {
  it('drives the active workspace by default and when it is named', async () => {
    const { harness, run } = setup()
    await harness.call('preview_press', { key: 'Enter' })
    await harness.call('preview_press', { key: 'Enter', projectId: 'project-1' })
    expect(run.mock.calls.map(([projectId]) => projectId)).toEqual(['project-1', 'project-1'])
  })

  it('refuses another workspace, naming the active one', async () => {
    const { harness, run } = setup()
    const result = await harness.call('preview_press', { key: 'Enter', projectId: 'project-2' })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/"project-2" is not the active workspace/)
    expect(resultText(result)).toContain('"web" (project-1)')
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses without an active workspace or its browser', async () => {
    const none = setup({ active: null })
    const noActive = await none.harness.call('preview_press', { key: 'Enter' })
    expect(noActive.isError).toBe(true)
    expect(resultText(noActive)).toMatch(/No active workspace/)

    const { harness, run } = setup({ open: [] })
    const closed = await harness.call('preview_press', { key: 'Enter' })
    expect(closed.isError).toBe(true)
    expect(resultText(closed)).toMatch(/No open browser for the active workspace "web"/)
    expect(run).not.toHaveBeenCalled()
    expect(none.run).not.toHaveBeenCalled()
  })

  it('turns a timed-out call into a tool error', async () => {
    const { harness } = setup({
      run: async () => {
        throw new AutomationTimeoutError(15_000)
      }
    })
    const result = await harness.call('preview_snapshot')
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/15000 ms.*call the tool again/)
  })

  it('presses on the focused element without a target, and on the target otherwise', async () => {
    const { harness, page } = setup()
    const focused = await harness.call('preview_press', { key: 'Escape' })
    expect(resultText(focused)).toBe('Pressed Escape.')
    expect(page.keyboard.press).toHaveBeenCalledWith('Escape')

    const targeted = await harness.call('preview_press', { key: 'Enter', ref: 'e4' })
    expect(resultText(targeted)).toBe('Pressed Enter on ref e4.')
    expect(page.locators.get('ref:e4')?.press).toHaveBeenCalledWith('Enter')
    expect(page.keyboard.press).toHaveBeenCalledTimes(1)

    const both = await harness.call('preview_press', { key: 'Enter', ref: 'e4', selector: '#a' })
    expect(both.isError).toBe(true)
  })

  it('shares one deadline between the conditions of wait_for', async () => {
    let now = 1_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const { harness, page } = setup()
    page.locator('#done').waitFor.mockImplementation(async () => {
      now += 400
    })
    page
      .getByText('Saved')
      .first()
      .waitFor.mockImplementation(async () => {
        now += 250
      })
    const result = await harness.call('preview_wait_for', {
      selector: '#done',
      text: 'Saved',
      url: '**/done',
      timeoutMs: 1_000
    })
    expect(result.isError).toBeUndefined()
    expect(resultText(result)).toBe(
      'Done: selector #done is visible; "Saved" is visible; the URL is http://127.0.0.1:5173/done.'
    )
    expect(page.locators.get('selector:#done')?.waitFor).toHaveBeenCalledWith({
      state: 'visible',
      timeout: 1_000
    })
    expect(page.locators.get('text:Saved')?.waitFor).toHaveBeenCalledWith({
      state: 'visible',
      timeout: 600
    })
    expect(page.waitForURL).toHaveBeenCalledWith('**/done', { timeout: 350 })
  })

  it('evaluates expressions and calls function sources', async () => {
    const { harness } = setup()
    expect(resultText(await harness.call('preview_evaluate', { expression: '6 * 7' }))).toBe('42')
    expect(
      resultText(await harness.call('preview_evaluate', { expression: '() => ({ ok: true })' }))
    ).toBe('{\n  "ok": true\n}')
  })
})
