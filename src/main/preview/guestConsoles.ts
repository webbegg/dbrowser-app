/**
 * The console log of each project's browser, for the `preview_console` MCP
 * tool. Messages come from the guest webContents' `console-message` event,
 * so capture never attaches the debugger and works while DevTools are open
 * or an agent drives the page. Chromium reports uncaught exceptions and
 * unhandled promise rejections there too, as `error` messages
 * ("Uncaught Error: …"), so page errors need no debugger either.
 *
 * Each project keeps one bounded buffer (`consoleBuffer.ts`). On a guest
 * change (`previewService.onGuestChange`: registered, replaced, destroyed,
 * project removed) the listener moves to the project's current guest and
 * the buffer is cleared when the guest is a different one. Navigations in
 * the same guest keep the log, so the errors that led to a reload or a
 * redirect stay readable; readers page with `since` or clear explicitly.
 * Messages logged before the renderer registers its guest are not seen.
 * Electron's own messages (its security warnings, whose source is
 * `node:electron/…`) are not part of the page's log and are never recorded.
 * Styled messages are recorded without their `%c` styling (`consoleText.ts`).
 *
 * With `push`, the app windows follow the log live (the Console tab): new
 * entries at or above `push.level` go out in one batch per project per
 * `push.intervalMs`, so a chatty page cannot flood IPC. Each entry is queued
 * for the next batch when it is logged, so an agent clearing the log
 * (`preview_console_clear`) before the batch goes out never keeps it from
 * the windows; the queue holds at most `capacity` entries and the batch
 * counts the ones it lost. A batch with `reset` says the log started over (a
 * replaced or closed guest). Pushes never change what `read` returns to
 * `preview_console`.
 */
import type { WebContents } from 'electron'

import {
  consoleLevelRank,
  createConsoleBuffer,
  DEFAULT_CONSOLE_CAPACITY,
  isConsoleLevel,
  type ConsoleBuffer,
  type ConsoleClearOptions,
  type ConsoleEntry,
  type ConsoleLevel,
  type ConsoleRead,
  type ConsoleReadOptions
} from './consoleBuffer'
import { cleanConsoleStyling } from './consoleText'
import { createThrottledPush } from './throttledPush'

/** How often a project's new entries may be pushed to the windows, at most. */
export const CONSOLE_PUSH_INTERVAL_MS = 200

/** New entries of one project's log, pushed to the app windows. */
export interface ConsoleBatch {
  readonly projectId: string
  /** The log started over: entries before this batch are gone. */
  readonly reset: boolean
  /** The entries since the previous batch (all kept ones after a reset), oldest first. */
  readonly entries: ConsoleEntry[]
  /** The newest sequence number the batch accounts for. */
  readonly cursor: number
  /** Entries at or above the push level lost for capacity before this batch could carry them. */
  readonly dropped: number
}

export interface ConsolePushOptions {
  /** Only entries at or above this level are pushed. */
  readonly level: ConsoleLevel
  /** At most one batch per project per this many milliseconds. */
  readonly intervalMs: number
  readonly emit: (batch: ConsoleBatch) => void
}

export interface GuestConsolesOptions {
  /** The project's live registered guest, or null (`previewService.guestFor`). */
  readonly guestFor: (projectId: string) => WebContents | null
  /** Milliseconds since the epoch; `Date.now` by default. */
  readonly now?: () => number
  readonly capacity?: number
  /** Live batches of new entries; none without it. */
  readonly push?: ConsolePushOptions
}

export interface GuestConsoles {
  /** Follows the project's current guest; call on every guest change. */
  guestChanged(projectId: string): void
  read(projectId: string, options: ConsoleReadOptions): ConsoleRead
  /** Forgets the project's entries `options` names (`ConsoleBuffer.clear`); how many. */
  clear(projectId: string, options: ConsoleClearOptions): number
  /** The newest sequence number of the project's log (0 when empty or unknown). */
  newestSeq(projectId: string): number
  /** Stops listening to every guest. */
  dispose(): void
}

/** What Electron 44 passes first to a `console-message` listener. */
interface ConsoleMessageDetails {
  readonly level?: unknown
  readonly message?: unknown
  readonly lineNumber?: unknown
  readonly sourceId?: unknown
}

interface ProjectConsole {
  readonly buffer: ConsoleBuffer
  contents: WebContents | null
  detach: () => void
  /** The entries at or above the push level logged since the last batch, oldest first. */
  readonly unsent: ConsoleEntry[]
  /** How many of those the bounded queue lost. */
  unsentDropped: number
}

/** Whether Electron itself logged the message (its source is `node:electron/…`), not the page. */
export function isElectronInternalMessage(details: ConsoleMessageDetails): boolean {
  return typeof details.sourceId === 'string' && details.sourceId.startsWith('node:electron/')
}

function levelOf(value: unknown): ConsoleLevel {
  return isConsoleLevel(value) ? value : 'info'
}

const EMPTY_READ: ConsoleRead = { entries: [], cursor: 0, more: false, dropped: 0 }

export function createGuestConsoles(options: GuestConsolesOptions): GuestConsoles {
  const now = options.now ?? Date.now
  const projects = new Map<string, ProjectConsole>()
  const push = options.push
  const capacity = Math.max(1, options.capacity ?? DEFAULT_CONSOLE_CAPACITY)
  const pushRank = push ? consoleLevelRank(push.level) : 0

  const batches = push
    ? createThrottledPush<ConsoleBatch>({
        intervalMs: push.intervalMs,
        take: (projectId, reset) => {
          const project = projects.get(projectId)
          const entries = project?.unsent.splice(0) ?? []
          const dropped = project?.unsentDropped ?? 0
          if (project) project.unsentDropped = 0
          return { projectId, reset, entries, cursor: project?.buffer.newestSeq() ?? 0, dropped }
        },
        emit: push.emit
      })
    : null

  const attach = (projectId: string, project: ProjectConsole, contents: WebContents): void => {
    const onMessage = (details: ConsoleMessageDetails): void => {
      if (isElectronInternalMessage(details)) return
      project.buffer.push({
        level: levelOf(details.level),
        text: cleanConsoleStyling(
          typeof details.message === 'string' ? details.message : String(details.message)
        ),
        source: typeof details.sourceId === 'string' ? details.sourceId : '',
        line: typeof details.lineNumber === 'number' ? details.lineNumber : 0,
        timestamp: now()
      })
      const entry = project.buffer.newest()
      if (!batches || entry === null || consoleLevelRank(entry.level) < pushRank) return
      project.unsent.push(entry)
      if (project.unsent.length > capacity) {
        project.unsent.shift()
        project.unsentDropped += 1
      }
      batches.schedule(projectId)
    }
    contents.on('console-message', onMessage)
    project.contents = contents
    project.detach = () => {
      contents.off('console-message', onMessage)
      project.contents = null
      project.detach = () => undefined
    }
  }

  return {
    guestChanged: (projectId) => {
      const live = options.guestFor(projectId)
      const contents = live && !live.isDestroyed() ? live : null
      let project = projects.get(projectId)
      if (project?.contents === contents) return
      if (!project) {
        project = {
          buffer: createConsoleBuffer({ capacity: options.capacity }),
          contents: null,
          detach: () => undefined,
          unsent: [],
          unsentDropped: 0
        }
        projects.set(projectId, project)
      }
      project.detach()
      project.buffer.clear()
      project.unsent.length = 0
      project.unsentDropped = 0
      batches?.restart(projectId)
      if (contents) attach(projectId, project, contents)
    },

    read: (projectId, readOptions) =>
      projects.get(projectId)?.buffer.read(readOptions) ?? EMPTY_READ,

    clear: (projectId, clearOptions) => projects.get(projectId)?.buffer.clear(clearOptions) ?? 0,

    newestSeq: (projectId) => projects.get(projectId)?.buffer.newestSeq() ?? 0,

    dispose: () => {
      for (const project of projects.values()) project.detach()
      batches?.dispose()
    }
  }
}
