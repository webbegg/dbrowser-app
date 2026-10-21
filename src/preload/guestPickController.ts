/**
 * The guest preload's element pick state machine (`guest.ts` wires it to
 * Electron). One activation at a time:
 *
 * - `start(activationId)` replaces any current activation (asking its
 *   picker to stop), injects the picker with a fresh nonce
 *   (`pickerScript`), and listens for the page's messages tagged with it;
 * - a message passes only when it comes from the page window, carries the
 *   current nonce and decodes (`decodePickerMessage`: page data, strictly
 *   capped). `ready` is passed to main and the activation stays; `picked`
 *   and `cancelled` are passed and end it (the picker removed itself);
 * - a picker script that fails to run ends the activation with `failed`,
 *   unless a newer start already replaced it;
 * - `cancel()` from main ends the activation and asks its picker to stop,
 *   sending main nothing.
 *
 * The host gives it the page and IPC, so tests run it with fakes.
 */
import {
  PICKER_STOP_SOURCE,
  decodePickerMessage,
  type GuestPickMessage
} from '@shared/contracts/pick'
import { pickerScript } from './guestPicker'

export interface GuestPickHost {
  /** Sends one result to main. */
  send(message: GuestPickMessage): void
  /** Runs a script in the page's main world. */
  runInPage(script: string): Promise<unknown>
  addMessageListener(listener: (event: MessageEvent) => void): void
  removeMessageListener(listener: (event: MessageEvent) => void): void
  /** Posts a message to the page's window. */
  postToPage(message: unknown): void
  /** Whether a message event was posted by the page's own window. */
  isFromPage(event: MessageEvent): boolean
  /** A fresh unguessable nonce. */
  randomNonce(): string
}

export interface GuestPickController {
  start(activationId: string): void
  cancel(): void
}

interface Activation {
  readonly activationId: string
  readonly nonce: string
  readonly onMessage: (event: MessageEvent) => void
}

export function createGuestPickController(host: GuestPickHost): GuestPickController {
  let active: Activation | null = null

  /** Stops listening for the activation; asks the page's picker to go when `removePicker`. */
  const finish = (activation: Activation, removePicker: boolean): void => {
    host.removeMessageListener(activation.onMessage)
    if (active === activation) active = null
    if (removePicker) host.postToPage({ source: PICKER_STOP_SOURCE, nonce: activation.nonce })
  }

  return {
    start: (activationId) => {
      if (active) finish(active, true)
      const nonce = host.randomNonce()
      const activation: Activation = {
        activationId,
        nonce,
        onMessage: (event) => {
          if (!host.isFromPage(event) || active !== activation) return
          const message = decodePickerMessage(event.data, nonce)
          if (!message) return
          if (message.kind === 'ready') {
            host.send({ activationId, kind: 'ready' })
            return
          }
          finish(activation, false)
          host.send(
            message.kind === 'picked'
              ? { activationId, kind: 'picked', element: message.element }
              : { activationId, kind: 'cancelled' }
          )
        }
      }
      active = activation
      host.addMessageListener(activation.onMessage)
      host.runInPage(pickerScript(nonce)).catch(() => {
        if (active !== activation) return
        finish(activation, true)
        host.send({ activationId, kind: 'failed' })
      })
    },

    cancel: () => {
      if (active) finish(active, true)
    }
  }
}
