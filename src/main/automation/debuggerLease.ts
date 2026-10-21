/**
 * Per-project debugger leases. A CDP client (Playwright, through the
 * loopback endpoint in `cdpEndpoint.ts`) drives a project's `<webview>`
 * guest through its `webContents.debugger`. Electron allows one debugger
 * client per webContents, so every CDP client of a project shares one lease:
 *
 * - the debugger attaches when the first client connects, never before, so
 *   idle guests and DevTools are unaffected;
 * - each client gets its own relay (`cdpRelay.ts`) and the debugger's
 *   events reach every client;
 * - the debugger detaches when the last client disconnects.
 *
 * A lease ends early, closing its clients with a reason, when the guest is
 * destroyed or replaced, when DevTools open on it, or when the debugger is
 * detached from elsewhere (a crash, another client). A connection is refused
 * while DevTools are open or another debugger holds the guest; the next
 * connection after they close attaches again.
 *
 * Keyboard input for the page (`Input.insertText`, `Input.dispatchKeyEvent`)
 * is delivered through the guest's own webContents (`guestKeyboard.ts`), so
 * it can never reach the app's own page while that has focus. Those
 * commands are answered after a round trip through the guest's main thread
 * (`Runtime.evaluate` of `GUEST_INPUT_SETTLE_EXPRESSION`), so later commands
 * see their effect; one settler per lease bounds that wait and skips it
 * while the page is hung (`createGuestInputSettler`).
 *
 * Guests come from the preview service (`guestFor`); Electron is reached
 * only through the guest's own objects so tests use fakes.
 */
import type { WebContents } from 'electron'

import { createCdpRelayConnection, type CdpRelayConnection } from './cdpRelay'
import {
  GUEST_INPUT_SETTLE_EXPRESSION,
  createGuestInputSettler,
  dispatchGuestKeyboard,
  isGuestKeyboardMethod
} from './guestKeyboard'

export type CdpLeaseErrorCode =
  /** The project has no live guest. */
  | 'NOT_REGISTERED'
  /** DevTools are open on the guest and hold its debugger. */
  | 'DEVTOOLS_OPEN'
  /** Another debugger is attached, or attaching failed. */
  | 'ATTACH_FAILED'

export class CdpLeaseError extends Error {
  override readonly name = 'CdpLeaseError'

  constructor(
    readonly code: CdpLeaseErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** The CDP protocol version Electron's debugger speaks. */
const PROTOCOL_VERSION = '1.3'

/** Where a client's messages go; the transport implements it. */
export interface CdpClientSink {
  /** Sends one CDP message (JSON text) to the client. */
  readonly send: (message: string) => void
  /** Closes the client because its lease ended. */
  readonly close: (reason: string) => void
}

export interface CdpClient {
  /** Feeds one CDP message (JSON text) from the client. */
  readonly receive: (raw: string) => void
  /** The client went away; the last one out detaches the debugger. Idempotent. */
  readonly disconnect: () => void
}

export interface DebuggerLeasesOptions {
  /** The project's registered guest, or null (unknown project, none, destroyed). */
  readonly guestFor: (projectId: string) => WebContents | null
  readonly warn?: (message: string, cause?: unknown) => void
}

export interface DebuggerLeases {
  /**
   * Connects a CDP client to the project's guest, attaching the debugger for
   * the first one. Throws `CdpLeaseError` when the guest cannot be leased.
   */
  connect(projectId: string, sink: CdpClientSink): CdpClient
  /** Throws the `CdpLeaseError` `connect` would throw, without attaching. */
  check(projectId: string): void
  /** Ends the project's lease when its guest is no longer the registered one. */
  guestChanged(projectId: string): void
  /** How many clients the project's lease has (0 without a lease). */
  clientCount(projectId: string): number
  /** Listens for leases ending, whatever the cause. Returns the unsubscribe. */
  onLeaseEnd(listener: (projectId: string) => void): () => void
  /** Ends every lease (the app is quitting). */
  dispose(): void
}

interface ClientEntry {
  readonly relay: CdpRelayConnection
  readonly sink: CdpClientSink
}

interface Lease {
  readonly contents: WebContents
  readonly clients: Set<ClientEntry>
  /** Removes the listeners and detaches the debugger when still attached. */
  readonly release: () => void
  /** Waits for the guest to handle keyboard input, shared by the lease's clients. */
  readonly settleInput: () => Promise<void>
}

export function createDebuggerLeases(options: DebuggerLeasesOptions): DebuggerLeases {
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const leases = new Map<string, Lease>()
  const endListeners = new Set<(projectId: string) => void>()

  const liveGuest = (projectId: string): WebContents => {
    const contents = options.guestFor(projectId)
    if (!contents || contents.isDestroyed()) {
      throw new CdpLeaseError('NOT_REGISTERED', 'The browser is not open for this project.')
    }
    return contents
  }

  /** Throws unless a new lease could attach to `contents`. */
  const assertAttachable = (contents: WebContents): void => {
    if (contents.isDevToolsOpened()) {
      throw new CdpLeaseError(
        'DEVTOOLS_OPEN',
        "Close this page's DevTools to let an agent drive it."
      )
    }
    if (contents.debugger.isAttached()) {
      throw new CdpLeaseError('ATTACH_FAILED', 'Another debugger is attached to this page.')
    }
  }

  const end = (projectId: string, lease: Lease, reason: string | null): void => {
    if (leases.get(projectId) !== lease) return
    leases.delete(projectId)
    lease.release()
    const clients = [...lease.clients]
    lease.clients.clear()
    if (reason !== null) {
      for (const client of clients) {
        try {
          client.sink.close(reason)
        } catch (cause) {
          warn('Could not close a CDP client.', cause)
        }
      }
    }
    for (const listener of endListeners) listener(projectId)
  }

  const open = (projectId: string, contents: WebContents): Lease => {
    assertAttachable(contents)
    const dbg = contents.debugger
    const clients = new Set<ClientEntry>()
    const onMessage = (
      _event: unknown,
      method: string,
      params: unknown,
      sessionId: string
    ): void => {
      for (const client of clients) client.relay.event(method, params, sessionId)
    }
    const onDetach = (_event: unknown, reason: string): void => {
      end(projectId, lease, `The debugger was detached (${reason}).`)
    }
    const onDestroyed = (): void => end(projectId, lease, 'The page was closed.')
    const onDevToolsOpened = (): void =>
      end(projectId, lease, 'DevTools were opened for this page.')

    const removeListeners = (): void => {
      dbg.off('message', onMessage)
      dbg.off('detach', onDetach)
      contents.off('destroyed', onDestroyed)
      contents.off('devtools-opened', onDevToolsOpened)
    }
    const lease: Lease = {
      contents,
      clients,
      release: () => {
        removeListeners()
        try {
          if (!contents.isDestroyed() && dbg.isAttached()) dbg.detach()
        } catch (cause) {
          warn('Could not detach the debugger.', cause)
        }
      },
      settleInput: createGuestInputSettler(() =>
        dbg.sendCommand('Runtime.evaluate', {
          expression: GUEST_INPUT_SETTLE_EXPRESSION,
          awaitPromise: true,
          returnByValue: true,
          silent: true
        })
      )
    }

    dbg.on('message', onMessage)
    dbg.on('detach', onDetach)
    contents.on('destroyed', onDestroyed)
    contents.on('devtools-opened', onDevToolsOpened)
    try {
      dbg.attach(PROTOCOL_VERSION)
    } catch (cause) {
      removeListeners()
      throw new CdpLeaseError(
        'ATTACH_FAILED',
        `Could not attach to this page: ${cause instanceof Error ? cause.message : String(cause)}`
      )
    }
    leases.set(projectId, lease)
    return lease
  }

  /** The project's lease on its current guest, ending one on a stale guest. */
  const currentLease = (projectId: string, contents: WebContents): Lease | null => {
    const lease = leases.get(projectId)
    if (!lease) return null
    if (lease.contents === contents) return lease
    end(projectId, lease, 'The page was replaced.')
    return null
  }

  return {
    connect: (projectId, sink) => {
      const contents = liveGuest(projectId)
      const lease = currentLease(projectId, contents) ?? open(projectId, contents)
      const dbg = contents.debugger
      let entry: ClientEntry | null = null
      const relay = createCdpRelayConnection(
        {
          send: (method, params, sessionId) => {
            if (sessionId !== undefined) return dbg.sendCommand(method, params, sessionId)
            // The page's keyboard input goes through the guest itself: the
            // debugger would route it to whatever has focus in the window.
            if (isGuestKeyboardMethod(method)) {
              return dispatchGuestKeyboard(contents, method, params, {
                settle: lease.settleInput
              })
            }
            return dbg.sendCommand(method, params)
          },
          targetId: () =>
            dbg
              .sendCommand('Target.getTargetInfo')
              .then((result: { targetInfo: { targetId: string } }) => result.targetInfo.targetId),
          url: () => contents.getURL(),
          title: () => contents.getTitle(),
          userAgent: () => contents.getUserAgent()
        },
        // A closed client's late replies have nowhere to go.
        (message) => {
          if (entry && lease.clients.has(entry)) sink.send(message)
        }
      )
      entry = { relay, sink }
      lease.clients.add(entry)
      const own = entry
      return {
        receive: (raw) => {
          if (lease.clients.has(own)) relay.receive(raw)
        },
        disconnect: () => {
          if (!lease.clients.delete(own)) return
          if (lease.clients.size === 0) end(projectId, lease, null)
        }
      }
    },

    check: (projectId) => {
      const contents = liveGuest(projectId)
      if (leases.get(projectId)?.contents === contents) return
      assertAttachable(contents)
    },

    guestChanged: (projectId) => {
      const lease = leases.get(projectId)
      if (!lease) return
      const contents = options.guestFor(projectId)
      if (contents === lease.contents && !contents.isDestroyed()) return
      end(projectId, lease, 'The page was replaced.')
    },

    clientCount: (projectId) => leases.get(projectId)?.clients.size ?? 0,

    onLeaseEnd: (listener) => {
      endListeners.add(listener)
      return () => endListeners.delete(listener)
    },

    dispose: () => {
      for (const [projectId, lease] of [...leases]) end(projectId, lease, 'The app is quitting.')
    }
  }
}
