import { describe, expect, it } from 'vitest'

import type { PickedElement } from '@shared/contracts/pick'
import { formatPickedElement } from '../preview/elementPick'
import { registerPickTools } from './pickTools'
import { createToolHarness, resultText } from './toolTestHarness'

const PICK: PickedElement = {
  projectId: 'project-1',
  url: 'http://localhost:5173/',
  pickedAt: '2026-10-21T12:00:00.000Z',
  selector: '#save',
  tag: 'button',
  role: 'button',
  name: 'Save',
  text: 'Save',
  box: { x: 1, y: 2, width: 3, height: 4 },
  components: [{ name: 'SaveButton', source: null }],
  source: null
}

function setup(activeProjectId: string | null = 'project-1'): ReturnType<typeof createToolHarness> {
  const harness = createToolHarness()
  registerPickTools(harness.server, {
    latest: (projectId) => (projectId === 'project-1' ? PICK : null),
    activeProjectId: () => activeProjectId
  })
  return harness
}

describe('preview_picked_element', () => {
  it("returns the active project's latest pick, described and structured", async () => {
    const result = await setup().call('preview_picked_element')
    expect(result.isError).toBeFalsy()
    expect(resultText(result)).toContain(formatPickedElement(PICK))
    expect(result.structuredContent).toEqual({ projectId: 'project-1', picked: PICK })
  })

  it('says clearly when nothing was picked yet', async () => {
    const result = await setup().call('preview_picked_element', { projectId: 'project-2' })
    expect(result.isError).toBeFalsy()
    expect(resultText(result)).toMatch(/Nothing picked yet/)
    expect(result.structuredContent).toEqual({ projectId: 'project-2', picked: null })
  })

  it('asks for a project id when dbrowser shows none', async () => {
    const result = await setup(null).call('preview_picked_element')
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/projectId/)
  })
})
