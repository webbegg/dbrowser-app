/**
 * The preload of the projects' browser guests, set by main for every
 * `<webview>` (`hardenGuestWebPreferences`); a preload the renderer names is
 * always dropped. Guests stay sandboxed and context-isolated: this script
 * runs in its own world, exposes nothing to the page, and can only
 * `require('electron')`, so the build bundles it into one file
 * (`out/preload/guest.js`).
 *
 * It does nothing until main starts an element pick. Then it injects the
 * picker into the page's main world (`guestPicker.ts`), where React's fiber
 * keys are visible, listens for the picker's `postMessage`s tagged with a
 * fresh nonce, decodes them as untrusted page data, and sends main one
 * result for the activation main named. A cancel from main removes the
 * picker; a new start replaces the current one.
 */
import { ipcRenderer, webFrame } from 'electron'

import {
  GUEST_PICK_CHANNELS,
  PICKER_STOP_SOURCE,
  decodeGuestPickStart,
  decodePickerMessage,
  type GuestPickMessage
} from '@shared/contracts/pick'
import { pickerScript } from './guestPicker'

interface Activation {
  readonly activationId: string
  readonly nonce: string
  readonly onMessage: (event: MessageEvent) => void
}

let active: Activation | null = null

function randomNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function send(message: GuestPickMessage): void {
  ipcRenderer.send(GUEST_PICK_CHANNELS.result, message)
}

/** Stops listening for the activation; asks the page's picker to go when `removePicker`. */
function finish(activation: Activation, removePicker: boolean): void {
  window.removeEventListener('message', activation.onMessage)
  if (active === activation) active = null
  if (removePicker) {
    window.postMessage({ source: PICKER_STOP_SOURCE, nonce: activation.nonce }, '*')
  }
}

function start(activationId: string): void {
  if (active) finish(active, true)
  const nonce = randomNonce()
  const activation: Activation = {
    activationId,
    nonce,
    onMessage: (event) => {
      if (event.source !== window || active !== activation) return
      const message = decodePickerMessage(event.data, nonce)
      if (!message) return
      if (message.kind === 'ready') {
        send({ activationId, kind: 'ready' })
        return
      }
      finish(activation, false)
      send(
        message.kind === 'picked'
          ? { activationId, kind: 'picked', element: message.element }
          : { activationId, kind: 'cancelled' }
      )
    }
  }
  active = activation
  window.addEventListener('message', activation.onMessage)
  webFrame.executeJavaScript(pickerScript(nonce)).catch(() => {
    if (active !== activation) return
    finish(activation, true)
    send({ activationId, kind: 'failed' })
  })
}

ipcRenderer.on(GUEST_PICK_CHANNELS.start, (_event, input: unknown) => {
  const decoded = decodeGuestPickStart(input)
  if (decoded) start(decoded.activationId)
})

ipcRenderer.on(GUEST_PICK_CHANNELS.cancel, () => {
  if (active) finish(active, true)
})
