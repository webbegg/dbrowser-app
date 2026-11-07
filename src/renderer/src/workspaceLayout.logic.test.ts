import { describe, expect, it } from 'vitest'

import {
  fitWorkspacePanels,
  MIN_BROWSER_WIDTH,
  WORKSPACE_RAIL_WIDTH,
  type WorkspaceFit,
  type WorkspacePanelFitInput,
  type WorkspacePanelId
} from './workspaceLayout.logic'

const AGENT: WorkspacePanelFitInput = { open: true, width: 420, minWidth: 280 }
const RIGHT: WorkspacePanelFitInput = { open: true, width: 352, minWidth: 352 }
const CLOSED = { open: false, width: 0, minWidth: 0 }

type Combination =
  'none' | 'agent only' | 'right only' | 'both, agent in front' | 'both, right in front'

function fit(windowWidth: number, combination: Combination): WorkspaceFit {
  const both = combination.startsWith('both')
  return fitWorkspacePanels({
    windowWidth,
    front: (combination === 'both, right in front' ? 'right' : 'agent') as WorkspacePanelId,
    agent: both || combination === 'agent only' ? AGENT : CLOSED,
    right: both || combination === 'right only' ? RIGHT : CLOSED
  })
}

describe('workspace layout constants', () => {
  it('keeps 480px for the browser beside the 76px rail', () => {
    expect(MIN_BROWSER_WIDTH).toBe(480)
    expect(WORKSPACE_RAIL_WIDTH).toBe(76)
  })
})

describe('fitWorkspacePanels', () => {
  // Room for the panels: window − rail (76) − browser (480).
  const TABLE: ReadonlyArray<{
    readonly windowWidth: number
    readonly expected: Readonly<Record<Combination, WorkspaceFit>>
  }> = [
    {
      // 884 free: everything fits as stored.
      windowWidth: 1440,
      expected: {
        none: { agentWidth: null, rightWidth: null },
        'agent only': { agentWidth: 420, rightWidth: null },
        'right only': { agentWidth: null, rightWidth: 352 },
        'both, agent in front': { agentWidth: 420, rightWidth: 352 },
        'both, right in front': { agentWidth: 420, rightWidth: 352 }
      }
    },
    {
      // 724 free: the stored widths (772) do not fit; the right panel is already at its 352px
      // minimum, so the agent gives way whichever is in front.
      windowWidth: 1280,
      expected: {
        none: { agentWidth: null, rightWidth: null },
        'agent only': { agentWidth: 420, rightWidth: null },
        'right only': { agentWidth: null, rightWidth: 352 },
        'both, agent in front': { agentWidth: 372, rightWidth: 352 },
        'both, right in front': { agentWidth: 372, rightWidth: 352 }
      }
    },
    {
      // 544 free: the two minimums (632) do not fit, so the earlier panel is hidden.
      windowWidth: 1100,
      expected: {
        none: { agentWidth: null, rightWidth: null },
        'agent only': { agentWidth: 420, rightWidth: null },
        'right only': { agentWidth: null, rightWidth: 352 },
        'both, agent in front': { agentWidth: 420, rightWidth: null },
        'both, right in front': { agentWidth: null, rightWidth: 352 }
      }
    },
    {
      // 468 free: a single panel still fits as stored (420, 352).
      windowWidth: 1024,
      expected: {
        none: { agentWidth: null, rightWidth: null },
        'agent only': { agentWidth: 420, rightWidth: null },
        'right only': { agentWidth: null, rightWidth: 352 },
        'both, agent in front': { agentWidth: 420, rightWidth: null },
        'both, right in front': { agentWidth: null, rightWidth: 352 }
      }
    },
    {
      // 244 free: not even one minimum fits; the panel opened last still shows at its minimum.
      windowWidth: 800,
      expected: {
        none: { agentWidth: null, rightWidth: null },
        'agent only': { agentWidth: 280, rightWidth: null },
        'right only': { agentWidth: null, rightWidth: 352 },
        'both, agent in front': { agentWidth: 280, rightWidth: null },
        'both, right in front': { agentWidth: null, rightWidth: 352 }
      }
    }
  ]

  for (const { windowWidth, expected } of TABLE) {
    describe(`a ${windowWidth}px window`, () => {
      for (const [combination, fitted] of Object.entries(expected) as Array<
        [Combination, WorkspaceFit]
      >) {
        it(`renders ${JSON.stringify(fitted)} for ${combination}`, () => {
          expect(fit(windowWidth, combination)).toEqual(fitted)
        })
      }
    })
  }

  it('shrinks the earlier panel to its minimum before the front one gives way', () => {
    // 694 free (1250px), the right panel stored at 500: the earlier panel goes to its minimum,
    // then the front one shrinks.
    const wideRight = { ...RIGHT, width: 500 }
    const fitWide = (front: WorkspacePanelId): WorkspaceFit =>
      fitWorkspacePanels({ windowWidth: 1250, front, agent: AGENT, right: wideRight })
    expect(fitWide('agent')).toEqual({ agentWidth: 342, rightWidth: 352 })
    expect(fitWide('right')).toEqual({ agentWidth: 280, rightWidth: 414 })
  })

  it('never renders a panel narrower than its own minimum or wider than it is stored', () => {
    for (let windowWidth = 400; windowWidth <= 1800; windowWidth += 7) {
      for (const combination of [
        'agent only',
        'right only',
        'both, agent in front',
        'both, right in front'
      ] as const) {
        const { agentWidth, rightWidth } = fit(windowWidth, combination)
        if (agentWidth !== null) expect(agentWidth).toBeGreaterThanOrEqual(280)
        if (agentWidth !== null) expect(agentWidth).toBeLessThanOrEqual(420)
        if (rightWidth !== null) expect(rightWidth).toBeGreaterThanOrEqual(352)
        if (rightWidth !== null) expect(rightWidth).toBeLessThanOrEqual(352)
        // The browser keeps its minimum whenever the front panel can give way for it.
        const frontMinimum =
          combination === 'agent only' || combination === 'both, agent in front' ? 280 : 352
        if (windowWidth - WORKSPACE_RAIL_WIDTH - MIN_BROWSER_WIDTH >= frontMinimum) {
          const used = (agentWidth ?? 0) + (rightWidth ?? 0)
          expect(windowWidth - WORKSPACE_RAIL_WIDTH - used).toBeGreaterThanOrEqual(
            MIN_BROWSER_WIDTH
          )
        }
      }
    }
  })

  it('leaves a panel that is closed unrendered, whatever its stored width', () => {
    expect(
      fitWorkspacePanels({
        windowWidth: 1440,
        front: null,
        agent: { open: false, width: 420, minWidth: 280 },
        right: RIGHT
      })
    ).toEqual({ agentWidth: null, rightWidth: 352 })
  })

  it('takes the room a custom rail and browser minimum leave', () => {
    expect(
      fitWorkspacePanels({
        windowWidth: 1000,
        railWidth: 100,
        minBrowserWidth: 500,
        front: 'agent',
        agent: AGENT,
        right: CLOSED
      })
    ).toEqual({ agentWidth: 400, rightWidth: null })
  })
})
