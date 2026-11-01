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
 *
 * With `push`, the app windows follow the log live (the Console tab): new
 * entries at or above `push.level` go out in one batch per project per
 * `push.intervalMs`, so a chatty page cannot flood IPC. A batch with `reset`
 * says the log started over (a replaced or closed guest); it carries every
 * kept entry since. Pushes only read the buffer; nothing they do changes
 * what `read` returns to `preview_console`.
 */
import type { WebContents } from 'electron'

import {
  createConsoleBuffer,
  isConsoleLevel,
  type ConsoleBuffer,
  type ConsoleClearOptions,
  type ConsoleEntry,
  type ConsoleLevel,
  type ConsoleRead,
  type ConsoleReadOptions
} from './consoleBuffer'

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
  /** Entries dropped for capacity since the previous batch (since the reset). */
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
  /** The newest sequence number the last batch accounted for. */
  pushed: number
  /** The next batch must say the log started over. */
  resetPending: boolean
  timer: ReturnType<typeof setTimeout> | null
}

function levelOf(value: unknown): ConsoleLevel {
  return isConsoleLevel(value) ? value : 'info'
}

const EMPTY_READ: ConsoleRead = { entries: [], cursor: 0, more: false, dropped: 0 }

export function createGuestConsoles(options: GuestConsolesOptions): GuestConsoles {
  const now = options.now ?? Date.now
  const projects = new Map<string, ProjectConsole>()
  const push = options.push

  const flush = (projectId: string, project: ProjectConsole): void => {
    project.timer = null
    if (!push) return
    const reset = project.resetPending
    const since = reset ? 0 : project.pushed
    const read = project.buffer.read({ since, level: push.level })
    project.pushed = read.cursor
    project.resetPending = false
    if (!reset && read.entries.length === 0 && read.dropped === 0) return
    push.emit({
      projectId,
      reset,
      entries: read.entries,
      cursor: read.cursor,
      dropped: read.dropped
    })
  }

  const schedule = (projectId: string, project: ProjectConsole): void => {
    if (!push || project.timer !== null) return
    project.timer = setTimeout(() => flush(projectId, project), push.intervalMs)
  }

  const attach = (projectId: string, project: ProjectConsole, contents: WebContents): void => {
    const onMessage = (details: ConsoleMessageDetails): void => {
      project.buffer.push({
        level: levelOf(details.level),
        text: typeof details.message === 'string' ? details.message : String(details.message),
        source: typeof details.sourceId === 'string' ? details.sourceId : '',
        line: typeof details.lineNumber === 'number' ? details.lineNumber : 0,
        timestamp: now()
      })
      schedule(projectId, project)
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
          pushed: 0,
          resetPending: false,
          timer: null
        }
        projects.set(projectId, project)
      }
      project.detach()
      project.buffer.clear()
      project.resetPending = true
      schedule(projectId, project)
      if (contents) attach(projectId, project, contents)
    },

    read: (projectId, readOptions) =>
      projects.get(projectId)?.buffer.read(readOptions) ?? EMPTY_READ,

    clear: (projectId, clearOptions) => projects.get(projectId)?.buffer.clear(clearOptions) ?? 0,

    newestSeq: (projectId) => projects.get(projectId)?.buffer.newestSeq() ?? 0,

    dispose: () => {
      for (const project of projects.values()) {
        project.detach()
        if (project.timer !== null) clearTimeout(project.timer)
        project.timer = null
      }
    }
  }
}
