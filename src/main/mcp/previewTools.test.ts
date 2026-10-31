import { describe, expect, it } from 'vitest'

import type { McpActiveWorkspace } from './automationToolInputs'
import { registerPreviewTools, type McpGuestStatus } from './previewTools'
import { createToolHarness, resultText } from './toolTestHarness'

const WEB: McpActiveWorkspace = { projectId: 'project-1', title: 'web' }
const GUEST: McpGuestStatus = {
  projectId: 'project-1',
  url: 'http://localhost:5173/',
  title: 'App'
}

function setup(
  active: McpActiveWorkspace | null = WEB,
  guests: McpGuestStatus[] = [GUEST]
): ReturnType<typeof createToolHarness> {
  const harness = createToolHarness()
  registerPreviewTools(harness.server, {
    guests: () => guests,
    activeWorkspace: async () => active
  })
  return harness
}

describe('preview_status', () => {
  it("lists the active workspace's browser by default and when it is named", async () => {
    const expected = { activeProjectId: 'project-1', projects: [{ ...GUEST, active: true }] }
    const harness = setup()
    expect((await harness.call('preview_status')).structuredContent).toEqual(expected)
    const named = await harness.call('preview_status', { projectId: 'project-1' })
    expect(named.structuredContent).toEqual(expected)
  })

  it('refuses another workspace, naming the active one', async () => {
    const result = await setup().call('preview_status', { projectId: 'project-2' })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/"project-2" is not the active workspace/)
    expect(resultText(result)).toContain('"web" (project-1)')
  })

  it('reports no active workspace, and refuses a named project without one', async () => {
    const harness = setup(null, [])
    const status = await harness.call('preview_status')
    expect(status.isError).toBeFalsy()
    expect(status.structuredContent).toEqual({ activeProjectId: null, projects: [] })

    const named = await harness.call('preview_status', { projectId: 'project-1' })
    expect(named.isError).toBe(true)
    expect(resultText(named)).toMatch(/No active workspace/)
  })

  it('says when the active workspace has no open browser', async () => {
    const result = await setup(WEB, []).call('preview_status', { projectId: 'project-1' })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/No open browser for the active workspace "web"/)
  })
})
