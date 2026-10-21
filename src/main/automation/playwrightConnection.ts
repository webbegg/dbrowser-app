/**
 * Connects Playwright to a project's page over the loopback CDP endpoint.
 * The endpoint's URL is asked for on every connection, because its token
 * rotates when a lease ends and when the guest changes; `url` rejects with
 * `CdpLeaseError` when the project cannot be driven (no open browser,
 * DevTools open), before anything connects.
 *
 * The relay exposes one page in one default context, so the session drives
 * the first page of the first context. Closing the connection disconnects
 * Playwright only: the page stays open in dbrowser.
 */
import { chromium, type Page } from 'playwright-core'

import type { AutomationConnection } from './automationSessions'

/** How long `connectOverCDP` may take. */
const CONNECT_TIMEOUT_MS = 15_000

export interface PlaywrightConnectOptions {
  /** The project's current CDP WebSocket URL (`cdpEndpoint.url`). */
  readonly url: (projectId: string) => Promise<string>
  /** The default timeout of every Playwright action and navigation. */
  readonly actionTimeoutMs: number
}

export function createPlaywrightConnector(
  options: PlaywrightConnectOptions
): (projectId: string) => Promise<AutomationConnection<Page>> {
  return async (projectId) => {
    const url = await options.url(projectId)
    const browser = await chromium.connectOverCDP(url, { timeout: CONNECT_TIMEOUT_MS })
    const page = browser.contexts()[0]?.pages()[0]
    if (!page) {
      await browser.close().catch(() => undefined)
      throw new Error("The project's browser has no page to drive.")
    }
    page.setDefaultTimeout(options.actionTimeoutMs)
    page.setDefaultNavigationTimeout(options.actionTimeoutMs)
    return {
      page,
      close: () => browser.close(),
      onDisconnect: (listener) => {
        if (!browser.isConnected()) {
          listener()
          return
        }
        browser.once('disconnected', () => listener())
      }
    }
  }
}
