// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpDrivingSnapshot } from '@shared/contracts'
import { isProjectDriven, useAgentDrivingProjectIds } from './useAgentDriving'

let root: Root
let container: HTMLDivElement
let listener: ((snapshot: McpDrivingSnapshot) => void) | null
let unsubscribe: ReturnType<typeof vi.fn>
let seen: Array<ReadonlyArray<string>>

function Probe(): null {
  seen.push(useAgentDrivingProjectIds())
  return null
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  listener = null
  seen = []
  unsubscribe = vi.fn()
  Object.assign(window, {
    desktopBridge: {
      onAgentDriving: (next: (snapshot: McpDrivingSnapshot) => void) => {
        listener = next
        next({ projectIds: ['p1'] })
        return unsubscribe
      }
    }
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'desktopBridge')
})

describe('isProjectDriven', () => {
  it('is true only for a driven project', () => {
    expect(isProjectDriven(['p1', 'p2'], 'p2')).toBe(true)
    expect(isProjectDriven(['p1'], 'p2')).toBe(false)
    expect(isProjectDriven(['p1'], null)).toBe(false)
  })
})

describe('useAgentDrivingProjectIds', () => {
  it('starts from the current snapshot and follows every push', async () => {
    await act(async () => root.render(createElement(Probe)))
    expect(seen.at(-1)).toEqual(['p1'])
    await act(async () => listener?.({ projectIds: ['p1', 'p2'] }))
    expect(seen.at(-1)).toEqual(['p1', 'p2'])
    await act(async () => listener?.({ projectIds: [] }))
    expect(seen.at(-1)).toEqual([])
  })

  it('unsubscribes on unmount', async () => {
    await act(async () => root.render(createElement(Probe)))
    await act(async () => root.unmount())
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    root = createRoot(container)
  })

  it('reports nothing without the desktop bridge', async () => {
    Reflect.deleteProperty(window, 'desktopBridge')
    await act(async () => root.render(createElement(Probe)))
    expect(seen.at(-1)).toEqual([])
  })
})
