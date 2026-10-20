/**
 * Pure helpers behind `terminalStore`: tab numbering and ordering, folding
 * main's session list, snapshots and events into tabs, drawer height bounds
 * and write splitting. No React, no bridge, so each rule is unit-tested.
 */
import type { TerminalEvent, TerminalSnapshot, TerminalSummary } from '@shared/contracts/terminal'

/**
 * `starting` until the shell printed something (a login shell with heavy
 * startup files can take seconds), then `running` until it exits.
 */
export type TerminalTabStatus = 'starting' | 'running' | 'exited'

export interface TerminalTab {
  readonly terminalId: string
  /** "Terminal N"; main does not store titles, so they are given here. */
  readonly title: string
  readonly status: TerminalTabStatus
  readonly exitCode: number | null
  /** The last error for the session (failed start, pty host crash). */
  readonly error: string | null
  /** Bumped by a restart, so the view re-attaches to the fresh session. */
  readonly generation: number
}

export const MIN_DRAWER_HEIGHT = 120
export const DEFAULT_DRAWER_HEIGHT = 280
/** The drawer takes at most this share of the window, leaving room for the page. */
export const MAX_DRAWER_HEIGHT_RATIO = 0.75

const TITLE = /^Terminal (\d+)$/

/** "Terminal N" with the lowest N no tab uses. */
export function nextTerminalTitle(tabs: ReadonlyArray<TerminalTab>): string {
  const used = new Set<number>()
  for (const tab of tabs) {
    const match = TITLE.exec(tab.title)
    if (match) used.add(Number(match[1]))
  }
  let number = 1
  while (used.has(number)) number += 1
  return `Terminal ${number}`
}

/** The tab to activate once `closingId` closes: its right neighbour, else its left one. */
export function nextActiveAfterClose(
  tabs: ReadonlyArray<TerminalTab>,
  closingId: string,
  activeId: string | null
): string | null {
  const remaining = tabs.filter((tab) => tab.terminalId !== closingId)
  if (activeId !== closingId && remaining.some((tab) => tab.terminalId === activeId)) {
    return activeId
  }
  const index = tabs.findIndex((tab) => tab.terminalId === closingId)
  const next = remaining[Math.min(Math.max(index, 0), remaining.length - 1)]
  return next?.terminalId ?? null
}

/** What happened to tabs after a list was requested, so a late answer does not undo it. */
export interface ListedTerminalsContext {
  /** Tabs whose open completed after the request: kept even when the list lacks them. */
  readonly openedSince?: ReadonlySet<string>
  /** Tabs closed after the request: never re-added from the list. */
  readonly closedSince?: ReadonlySet<string>
}

/**
 * Folds main's sessions into the tabs: known tabs keep their title and are
 * updated, tabs still starting (their session may not exist yet) or opened
 * since the request stay, other tabs main no longer knows are dropped, and
 * new sessions (unless closed since the request) are appended in creation
 * order.
 */
export function mergeListedTerminals(
  tabs: ReadonlyArray<TerminalTab>,
  sessions: ReadonlyArray<TerminalSummary>,
  context: ListedTerminalsContext = {}
): TerminalTab[] {
  const byId = new Map(sessions.map((session) => [session.terminalId, session]))
  const merged: TerminalTab[] = []
  for (const tab of tabs) {
    const session = byId.get(tab.terminalId)
    if (session) {
      merged.push(
        session.status === 'exited' ? { ...tab, status: 'exited', exitCode: session.exitCode } : tab
      )
    } else if (tab.status === 'starting' || context.openedSince?.has(tab.terminalId)) {
      merged.push(tab)
    }
  }
  for (const session of sessions) {
    if (context.closedSince?.has(session.terminalId)) continue
    if (merged.some((tab) => tab.terminalId === session.terminalId)) continue
    merged.push({
      terminalId: session.terminalId,
      title: nextTerminalTitle(merged),
      status: session.status,
      exitCode: session.exitCode,
      error: null,
      generation: 0
    })
  }
  return merged
}

/** A tab after its `open` answered. */
export function applyTerminalSnapshot(tab: TerminalTab, snapshot: TerminalSnapshot): TerminalTab {
  if (snapshot.status === 'exited') {
    return { ...tab, status: 'exited', exitCode: snapshot.exitCode }
  }
  if (snapshot.history.length > 0) return { ...tab, status: 'running', exitCode: null }
  return tab
}

/** A tab after a live event; the same object when nothing changed. */
export function applyTerminalEvent(tab: TerminalTab, event: TerminalEvent): TerminalTab {
  switch (event.type) {
    case 'output':
      return tab.status === 'starting' ? { ...tab, status: 'running' } : tab
    case 'exited':
      return { ...tab, status: 'exited', exitCode: event.exitCode }
    case 'error':
      return { ...tab, error: event.message }
  }
}

/** A drawer height between the minimum and a share of the window. */
export function clampDrawerHeight(height: number, windowHeight: number): number {
  const safe = Number.isFinite(height) ? Math.round(height) : DEFAULT_DRAWER_HEIGHT
  const max = Math.max(MIN_DRAWER_HEIGHT, Math.floor(windowHeight * MAX_DRAWER_HEIGHT_RATIO))
  return Math.min(Math.max(safe, MIN_DRAWER_HEIGHT), max)
}

/** Splits a write (a big paste) into chunks of at most `max` characters, never inside a surrogate pair. */
export function splitTerminalWrite(data: string, max: number): string[] {
  if (data.length <= max) return [data]
  const chunks: string[] = []
  let start = 0
  while (start < data.length) {
    let end = Math.min(start + max, data.length)
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff && end - 1 > start) end -= 1
    chunks.push(data.slice(start, end))
    start = end
  }
  return chunks
}
