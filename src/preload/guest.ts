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
 * picker; a new start replaces the current one. The state machine is
 * `guestPickController.ts`; this file wires it to Electron and the window.
 */
import { ipcRenderer, webFrame } from 'electron'

import { GUEST_PICK_CHANNELS, decodeGuestPickStart } from '@shared/contracts/pick'
import { createGuestPickController } from './guestPickController'

function randomNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const picks = createGuestPickController({
  send: (message) => ipcRenderer.send(GUEST_PICK_CHANNELS.result, message),
  runInPage: (script) => webFrame.executeJavaScript(script),
  addMessageListener: (listener) => window.addEventListener('message', listener),
  removeMessageListener: (listener) => window.removeEventListener('message', listener),
  postToPage: (message) => window.postMessage(message, '*'),
  isFromPage: (event) => event.source === window,
  randomNonce
})

ipcRenderer.on(GUEST_PICK_CHANNELS.start, (_event, input: unknown) => {
  const decoded = decodeGuestPickStart(input)
  if (decoded) picks.start(decoded.activationId)
})

ipcRenderer.on(GUEST_PICK_CHANNELS.cancel, () => picks.cancel())
