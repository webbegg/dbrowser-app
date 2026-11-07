/**
 * Pure fit of the agent panel and the right panel into the window. The rail
 * is fixed and the browser keeps at least `MIN_BROWSER_WIDTH`, so the panels
 * share what is left:
 *
 * - one open panel: its stored width, cut down so the browser keeps its
 *   minimum, but never below the panel's own minimum;
 * - both open and they fit: both as stored; if not, the panel opened earlier
 *   (the other one is "in front") shrinks first toward its minimum, then the
 *   front one;
 * - both open and even both minimums do not fit: the earlier panel is not
 *   rendered (`null`) and the front one is shown, cut down as above. When
 *   not even the front panel's minimum leaves the browser its minimum, it is
 *   still shown at that minimum: a panel the user opened always appears.
 *
 * A panel's stored width is never changed by the fit; it comes back as soon
 * as the window has room again.
 */

/** The workspace rail's width, in pixels (the rail renders this wide). */
export const WORKSPACE_RAIL_WIDTH = 76
/** What the panels always leave to the browser, in pixels. */
export const MIN_BROWSER_WIDTH = 480

export type WorkspacePanelId = 'agent' | 'right'

export interface WorkspacePanelFitInput {
  readonly open: boolean
  /** The width the user chose, which is what renders when it fits. */
  readonly width: number
  readonly minWidth: number
}

export interface WorkspaceFitInput {
  readonly windowWidth: number
  readonly railWidth?: number
  readonly minBrowserWidth?: number
  /** The panel opened most recently; with none, the agent counts as in front. */
  readonly front: WorkspacePanelId | null
  readonly agent: WorkspacePanelFitInput
  readonly right: WorkspacePanelFitInput
}

/** The widths to render; `null` for a panel that is closed or hidden for space. */
export interface WorkspaceFit {
  readonly agentWidth: number | null
  readonly rightWidth: number | null
}

/** A panel alone in `available` pixels. */
function fitAlone(panel: WorkspacePanelFitInput, available: number): number {
  return Math.max(panel.minWidth, Math.min(panel.width, available))
}

export function fitWorkspacePanels(input: WorkspaceFitInput): WorkspaceFit {
  const {
    windowWidth,
    railWidth = WORKSPACE_RAIL_WIDTH,
    minBrowserWidth = MIN_BROWSER_WIDTH,
    agent,
    right
  } = input
  const available = windowWidth - railWidth - minBrowserWidth

  if (agent.open && right.open) {
    const frontId = input.front ?? 'agent'
    const front = frontId === 'agent' ? agent : right
    const earlier = frontId === 'agent' ? right : agent
    let frontWidth: number
    let earlierWidth: number | null
    if (front.minWidth + earlier.minWidth > available) {
      frontWidth = fitAlone(front, available)
      earlierWidth = null
    } else if (front.width + earlier.width <= available) {
      frontWidth = front.width
      earlierWidth = earlier.width
    } else {
      earlierWidth = Math.max(earlier.minWidth, Math.min(earlier.width, available - front.width))
      frontWidth = Math.max(front.minWidth, Math.min(front.width, available - earlierWidth))
    }
    return frontId === 'agent'
      ? { agentWidth: frontWidth, rightWidth: earlierWidth }
      : { agentWidth: earlierWidth, rightWidth: frontWidth }
  }

  return {
    agentWidth: agent.open ? fitAlone(agent, available) : null,
    rightWidth: right.open ? fitAlone(right, available) : null
  }
}
