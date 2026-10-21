/**
 * Element pick, main's side: one pick at a time per project, started from
 * the browser toolbar (a trusted app-window invoke) and answered by the
 * project's guest.
 *
 * - `start` mints an activation id, sends it to the guest preload
 *   (`GUEST_PICK_CHANNELS.start`), focuses the guest so Escape reaches the
 *   picker, and resolves once the page reports the picker ready. It fails
 *   clearly without an open guest, without the guest preload, or when the
 *   page never answers.
 * - The guest's answer is read from that guest's own `webContents.ipc`,
 *   from its main frame only, and decoded as untrusted page data
 *   (`decodeGuestPickMessage`, strict caps). Only the current activation's
 *   first result counts.
 * - A pick is stored as the project's latest (with the URL main reads from
 *   the guest), copied to the clipboard as a short Markdown description,
 *   and pushed to the windows (`PreviewPickEvent`) for the toolbar and toast.
 * - The toolbar's cancel, Escape in the page, a navigation, a replaced or
 *   destroyed guest, or a removed project ends the activation.
 * - A failure is reported once: while `start` waits for the picker it
 *   rejects (`NO_PICKER`) and the cancelled event carries no reason (the
 *   toolbar toasts the rejection); after that the event's reason says why.
 *
 * Electron is reached through the guest `WebContents` and injected
 * functions, so tests use fakes.
 */
import type { Event, IpcMainEvent, WebContents } from 'electron'

import {
  GUEST_PICK_CHANNELS,
  MAX_PICK_EVENT_TEXT_LENGTH,
  decodeGuestPickMessage,
  type PickedElement,
  type PreviewPickEvent
} from '@shared/contracts/pick'

export type ElementPickErrorCode =
  /** The project has no open browser page. */
  | 'NOT_OPEN'
  /** The guest preload is missing from this build. */
  | 'UNAVAILABLE'
  /** The page did not start the picker. */
  | 'NO_PICKER'

export class ElementPickError extends Error {
  override readonly name = 'ElementPickError'

  constructor(
    readonly code: ElementPickErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** How long the page has to report the picker ready. */
export const DEFAULT_PICK_READY_TIMEOUT_MS = 3_000

export interface ElementPicksOptions {
  /** The project's live registered guest, or null. */
  readonly guestFor: (projectId: string) => WebContents | null
  /** Whether guests have the pick preload (the file exists). */
  readonly available: boolean
  /** Writes the pick's description to the clipboard. */
  readonly copyText: (text: string) => Promise<void>
  /** Pushes a pick event to the app windows. */
  readonly emit: (event: PreviewPickEvent) => void
  /** 32 lowercase hex characters, unguessable. */
  readonly newActivationId: () => string
  readonly now?: () => Date
  readonly readyTimeoutMs?: number
  readonly warn?: (message: string, cause?: unknown) => void
}

export interface ElementPicks {
  /** Starts picking in the project's page; resolves when the picker is up. */
  start(projectId: string): Promise<void>
  /** Ends the project's pick (the toolbar's toggle); false when none was active. */
  cancel(projectId: string): boolean
  /** The project's latest pick, or null. */
  latest(projectId: string): PickedElement | null
  isPicking(projectId: string): boolean
  /** The project's guest was registered, replaced or destroyed. */
  guestChanged(projectId: string): void
  /** Ends the project's pick and forgets its latest pick. */
  removeProject(projectId: string): void
}

interface Activation {
  readonly projectId: string
  readonly activationId: string
  readonly guest: WebContents
  /**
   * Settles `start`. `reject` returns whether it did (false once the picker
   * was up), so a failure is reported once: by the rejected `start` while
   * it waits, by the cancelled event's reason after.
   */
  readonly ready: { resolve: () => void; reject: (error: Error) => boolean }
  readonly detach: () => void
}

/** Inline code that survives backticks in the value. */
function inlineCode(value: string): string {
  return value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``
}

function location(source: { file: string; line: number; column: number | null }): string {
  return `${source.file}:${source.line}${source.column === null ? '' : `:${source.column}`}`
}

function oneLine(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** The Markdown description copied to the clipboard and shown to agents. */
export function formatPickedElement(pick: PickedElement): string {
  const element = [`<${pick.tag}>`]
  if (pick.role) element.push(`role=${pick.role}`)
  if (pick.name) element.push(`name=${JSON.stringify(pick.name)}`)
  const lines = [
    `Picked element on ${pick.url}`,
    `- Selector: ${inlineCode(pick.selector)}`,
    `- Element: ${element.join(' ')}`
  ]
  if (pick.text) lines.push(`- Text: ${JSON.stringify(pick.text)}`)
  if (pick.components.length > 0) {
    const chain = pick.components.map((component) =>
      component.source ? `${component.name} (${location(component.source)})` : component.name
    )
    lines.push(`- React: ${chain.join(' < ')}`)
  }
  if (pick.source) lines.push(`- Source: ${location(pick.source)}`)
  const { x, y, width, height } = pick.box
  lines.push(`- Box: ${width}×${height} at (${x}, ${y})`)
  return lines.join('\n')
}

/** One line for the toast: tag, name or text, nearest component. */
export function describePickedElement(pick: PickedElement): string {
  const label = pick.name ?? (pick.text || null)
  const parts = [`<${pick.tag}>`]
  if (label) parts.push(JSON.stringify(oneLine(label, 60)))
  const description = parts.join(' ')
  const component = pick.components[0]?.name
  return oneLine(
    component ? `${description} · ${component}` : description,
    MAX_PICK_EVENT_TEXT_LENGTH
  )
}

export function createElementPicks(options: ElementPicksOptions): ElementPicks {
  const now = options.now ?? (() => new Date())
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_PICK_READY_TIMEOUT_MS
  const active = new Map<string, Activation>()
  const latest = new Map<string, PickedElement>()

  /** Ends `activation` if it is still the project's; returns whether it was. */
  const end = (activation: Activation, cancelPage: boolean): boolean => {
    if (active.get(activation.projectId) !== activation) return false
    active.delete(activation.projectId)
    activation.detach()
    if (cancelPage && !activation.guest.isDestroyed()) {
      try {
        activation.guest.send(GUEST_PICK_CHANNELS.cancel)
      } catch (cause) {
        warn('Could not stop the element picker.', cause)
      }
    }
    // A pick that ends before the picker was up settles `start` quietly.
    activation.ready.resolve()
    return true
  }

  const cancelled = (activation: Activation, reason: string | null, cancelPage: boolean): void => {
    if (end(activation, cancelPage)) {
      options.emit({ projectId: activation.projectId, status: 'cancelled', reason })
    }
  }

  const picked = (activation: Activation, pick: PickedElement): void => {
    latest.set(activation.projectId, pick)
    const description = describePickedElement(pick)
    Promise.resolve()
      .then(() => options.copyText(formatPickedElement(pick)))
      .then(
        () => true,
        (cause: unknown) => {
          warn('Could not copy the picked element.', cause)
          return false
        }
      )
      .then((copied) =>
        options.emit({ projectId: activation.projectId, status: 'picked', description, copied })
      )
  }

  const listen = (activation: Omit<Activation, 'detach'>): (() => void) => {
    const { guest } = activation
    const onResult = (event: IpcMainEvent, payload: unknown): void => {
      const frame = event.senderFrame
      if (
        !frame ||
        frame.processId !== guest.mainFrame.processId ||
        frame.routingId !== guest.mainFrame.routingId
      ) {
        return
      }
      const current = active.get(activation.projectId)
      const message = decodeGuestPickMessage(payload)
      if (!current || !message || message.activationId !== current.activationId) return
      if (current.guest !== guest) return
      switch (message.kind) {
        case 'ready':
          current.ready.resolve()
          return
        case 'picked':
          if (end(current, false)) {
            picked(current, {
              ...message.element,
              projectId: current.projectId,
              url: guest.isDestroyed() ? '' : guest.getURL(),
              pickedAt: now().toISOString()
            })
          }
          return
        case 'cancelled':
          cancelled(current, null, false)
          return
        case 'failed': {
          const reason = 'The picker could not run on this page.'
          const rejected = current.ready.reject(new ElementPickError('NO_PICKER', reason))
          cancelled(current, rejected ? null : reason, false)
        }
      }
    }
    const onNavigation = (
      details: Event & { isMainFrame?: boolean; isSameDocument?: boolean }
    ): void => {
      if (!details.isMainFrame || details.isSameDocument) return
      const current = active.get(activation.projectId)
      if (current?.guest === guest) cancelled(current, 'The page navigated.', false)
    }
    const onGone = (): void => {
      const current = active.get(activation.projectId)
      if (current?.guest === guest) cancelled(current, 'The page went away.', false)
    }
    guest.ipc.on(GUEST_PICK_CHANNELS.result, onResult)
    guest.on('did-start-navigation', onNavigation)
    guest.on('render-process-gone', onGone)
    guest.on('destroyed', onGone)
    return () => {
      guest.ipc.removeListener(GUEST_PICK_CHANNELS.result, onResult)
      guest.removeListener('did-start-navigation', onNavigation)
      guest.removeListener('render-process-gone', onGone)
      guest.removeListener('destroyed', onGone)
    }
  }

  return {
    start: (projectId) => {
      if (!options.available) {
        return Promise.reject(
          new ElementPickError('UNAVAILABLE', 'Element pick is not available in this build.')
        )
      }
      const guest = options.guestFor(projectId)
      if (!guest || guest.isDestroyed()) {
        return Promise.reject(
          new ElementPickError('NOT_OPEN', "Open the project's page before picking an element.")
        )
      }
      const previous = active.get(projectId)
      if (previous) end(previous, true)

      let resolveReady: () => void = () => undefined
      let rejectReady: (error: Error) => void = () => undefined
      let readySettled = false
      const ready = new Promise<void>((resolve, reject) => {
        resolveReady = resolve
        rejectReady = reject
      })
      const base = {
        projectId,
        activationId: options.newActivationId(),
        guest,
        ready: {
          resolve: () => {
            readySettled = true
            resolveReady()
          },
          reject: (error: Error) => {
            if (readySettled) return false
            readySettled = true
            rejectReady(error)
            return true
          }
        }
      }
      const activation: Activation = { ...base, detach: listen(base) }
      active.set(projectId, activation)
      try {
        guest.send(GUEST_PICK_CHANNELS.start, { activationId: activation.activationId })
        guest.focus()
      } catch (cause) {
        cancelled(activation, null, false)
        return Promise.reject(cause)
      }
      options.emit({ projectId, status: 'picking' })

      const timer = setTimeout(() => {
        if (active.get(projectId) !== activation) return
        const rejected = activation.ready.reject(
          new ElementPickError(
            'NO_PICKER',
            'The page did not start the picker. Reload the page and try again.'
          )
        )
        cancelled(activation, rejected ? null : 'The page did not respond.', true)
      }, readyTimeoutMs)
      return ready.finally(() => clearTimeout(timer))
    },

    cancel: (projectId) => {
      const activation = active.get(projectId)
      if (!activation) return false
      cancelled(activation, null, true)
      return true
    },

    latest: (projectId) => latest.get(projectId) ?? null,

    isPicking: (projectId) => active.has(projectId),

    guestChanged: (projectId) => {
      const activation = active.get(projectId)
      if (activation && options.guestFor(projectId) !== activation.guest) {
        cancelled(activation, 'The page was replaced.', true)
      }
    },

    removeProject: (projectId) => {
      const activation = active.get(projectId)
      if (activation) end(activation, true)
      latest.delete(projectId)
    }
  }
}
