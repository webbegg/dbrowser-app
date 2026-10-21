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
 */
import type { WebContents } from 'electron'

import {
  createConsoleBuffer,
  type ConsoleBuffer,
  type ConsoleClearOptions,
  type ConsoleLevel,
  type ConsoleRead,
  type ConsoleReadOptions
} from './consoleBuffer'

export interface GuestConsolesOptions {
  /** The project's live registered guest, or null (`previewService.guestFor`). */
  readonly guestFor: (projectId: string) => WebContents | null
  /** Milliseconds since the epoch; `Date.now` by default. */
  readonly now?: () => number
  readonly capacity?: number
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
}

const LEVELS: ReadonlySet<string> = new Set<ConsoleLevel>(['debug', 'info', 'warning', 'error'])

function levelOf(value: unknown): ConsoleLevel {
  return typeof value === 'string' && LEVELS.has(value) ? (value as ConsoleLevel) : 'info'
}

const EMPTY_READ: ConsoleRead = { entries: [], cursor: 0, more: false, dropped: 0 }

export function createGuestConsoles(options: GuestConsolesOptions): GuestConsoles {
  const now = options.now ?? Date.now
  const projects = new Map<string, ProjectConsole>()

  const attach = (project: ProjectConsole, contents: WebContents): void => {
    const onMessage = (details: ConsoleMessageDetails): void => {
      project.buffer.push({
        level: levelOf(details.level),
        text: typeof details.message === 'string' ? details.message : String(details.message),
        source: typeof details.sourceId === 'string' ? details.sourceId : '',
        line: typeof details.lineNumber === 'number' ? details.lineNumber : 0,
        timestamp: now()
      })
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
          detach: () => undefined
        }
        projects.set(projectId, project)
      }
      project.detach()
      project.buffer.clear()
      if (contents) attach(project, contents)
    },

    read: (projectId, readOptions) =>
      projects.get(projectId)?.buffer.read(readOptions) ?? EMPTY_READ,

    clear: (projectId, clearOptions) => projects.get(projectId)?.buffer.clear(clearOptions) ?? 0,

    newestSeq: (projectId) => projects.get(projectId)?.buffer.newestSeq() ?? 0,

    dispose: () => {
      for (const project of projects.values()) project.detach()
    }
  }
}
