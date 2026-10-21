/**
 * Keyboard input for a project's guest, delivered by Electron instead of the
 * debugger. Chromium routes the CDP `Input.insertText` and
 * `Input.dispatchKeyEvent` of a `<webview>` guest's page to the focused
 * widget of the window, so while the app's own page has focus (a terminal,
 * the URL bar, or simply an inactive window) an agent's keystrokes would land
 * in dbrowser itself. The debugger lease answers those commands here and
 * sends the input with the guest's own `webContents.insertText` and
 * `sendInputEvent`, which always reach the guest.
 *
 * Playwright's key events carry the DOM key and text; they become Electron
 * key codes (accelerator names for named keys). On macOS Playwright attaches
 * editing commands (`selectAll`, `copy`, ...) that the page would otherwise
 * ignore; those with an Electron equivalent run on the guest, the others
 * (caret moves, deletions Blink performs itself) are dropped. IME
 * composition is not supported.
 *
 * Electron gives no acknowledgement for `sendInputEvent`/`insertText`, so a
 * command is answered only after the guest settled the input: `settle`
 * (the lease runs `GUEST_INPUT_SETTLE_EXPRESSION` through the debugger) is a
 * round trip through the guest's main thread that ends with a posted task.
 * Blink runs queued input before such a task, so the next CDP command (a
 * read, a click) sees the effect of the keys. The wait is bounded by
 * `GUEST_INPUT_SETTLE_TIMEOUT_MS` (a page stuck in a dialog or a navigation
 * still gets its answer) and a failed round trip only skips the wait.
 * `createGuestInputSettler` keeps a hung page from costing that bound on
 * every key: after one round trip outlives it, keys answer at once (and
 * start no new round trip) until that round trip comes back.
 */
import type { InputEvent, KeyboardInputEvent } from 'electron'

type Modifier = NonNullable<InputEvent['modifiers']>[number]

export interface GuestKeyEvent {
  readonly type: KeyboardInputEvent['type']
  readonly keyCode: string
  readonly modifiers: Modifier[]
}

const EDIT_COMMANDS = ['selectAll', 'copy', 'cut', 'paste', 'undo', 'redo'] as const
export type GuestEditCommand = (typeof EDIT_COMMANDS)[number]

export interface GuestKeyDispatch {
  readonly events: GuestKeyEvent[]
  readonly commands: GuestEditCommand[]
}

/**
 * Resolves after a task posted from the guest's main thread ran, so input
 * queued before it was handled. A `MessageChannel` task, unlike a timer, is
 * not throttled in hidden or background pages.
 */
export const GUEST_INPUT_SETTLE_EXPRESSION =
  'new Promise((resolve) => { const channel = new MessageChannel(); ' +
  'channel.port1.onmessage = () => resolve(undefined); channel.port2.postMessage(null) })'

/** The longest a keyboard command waits for the guest to settle its input. */
export const GUEST_INPUT_SETTLE_TIMEOUT_MS = 1_000

export interface GuestKeyboardOptions {
  /**
   * Resolves once the guest handled the input sent so far, or when it is
   * not worth waiting longer; never rejects (`createGuestInputSettler`).
   */
  readonly settle: () => Promise<void>
}

/** The guest's `webContents`, as far as keyboard input needs it. */
export type GuestKeyboardTarget = {
  insertText(text: string): Promise<void>
  sendInputEvent(event: KeyboardInputEvent): void
} & Record<GuestEditCommand, () => void>

const KEYBOARD_METHODS = new Set([
  'Input.insertText',
  'Input.dispatchKeyEvent',
  'Input.imeSetComposition',
  'Input.imeCommitComposition'
])

/** DOM key values whose Electron key code differs or needs naming. */
const NAMED_KEYS: Readonly<Record<string, string>> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Enter: 'Enter',
  Tab: 'Tab',
  Escape: 'Escape',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Shift: 'Shift',
  Control: 'Control',
  Alt: 'Alt',
  Meta: 'Meta',
  CapsLock: 'Capslock',
  NumLock: 'Numlock',
  ScrollLock: 'Scrolllock',
  PrintScreen: 'PrintScreen'
}

/** CDP modifier bits, in Electron's order of names. */
const MODIFIER_BITS: ReadonlyArray<readonly [number, Modifier]> = [
  [1, 'alt'],
  [2, 'control'],
  [4, 'meta'],
  [8, 'shift']
]

/** Whether a page command is keyboard input the guest must receive itself. */
export function isGuestKeyboardMethod(method: string): boolean {
  return KEYBOARD_METHODS.has(method)
}

function keyCodeFor(key: string): string | null {
  const named = NAMED_KEYS[key]
  if (named !== undefined) return named
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key
  // One printable character (a code point, so emoji count as one).
  if ([...key].length === 1) return key
  return null
}

/** The Electron key events and editing commands for one CDP `Input.dispatchKeyEvent`. */
export function translateDispatchKeyEvent(
  params: Record<string, unknown>
): GuestKeyDispatch | { readonly error: string } {
  const { type, key } = params
  if (type !== 'keyDown' && type !== 'rawKeyDown' && type !== 'keyUp' && type !== 'char') {
    return { error: `Unsupported key event type ${String(type)}.` }
  }
  const text = typeof params['text'] === 'string' ? params['text'] : ''
  const mask = typeof params['modifiers'] === 'number' ? params['modifiers'] : 0
  const modifiers: Modifier[] = MODIFIER_BITS.filter(([bit]) => (mask & bit) !== 0).map(
    ([, name]) => name
  )
  if (params['isKeypad'] === true) modifiers.push('iskeypad')
  if (params['autoRepeat'] === true) modifiers.push('isautorepeat')

  if (type === 'char') {
    if (text === '') return { error: 'A char event needs text.' }
    return { events: [{ type: 'char', keyCode: text, modifiers }], commands: [] }
  }
  const keyCode = typeof key === 'string' ? keyCodeFor(key) : null
  if (keyCode === null) {
    return { error: `The key ${JSON.stringify(key)} is not supported in the embedded browser.` }
  }
  if (type === 'keyUp') return { events: [{ type: 'keyUp', keyCode, modifiers }], commands: [] }

  const requested = Array.isArray(params['commands']) ? params['commands'] : []
  const commands = EDIT_COMMANDS.filter((command) => requested.includes(command))
  const events: GuestKeyEvent[] = [{ type: 'rawKeyDown', keyCode, modifiers }]
  // An editing command replaces the text the key would type.
  if (text !== '' && commands.length === 0) events.push({ type: 'char', keyCode: text, modifiers })
  return { events, commands }
}

/**
 * A guest's settle step for keyboard commands, around `roundTrip` (a
 * round trip through the guest that ends after the input sent so far was
 * handled). Each call waits for a new round trip, at most `timeoutMs`; a
 * failed round trip only skips the wait. When a round trip outlives the
 * bound the guest counts as hung: calls resolve at once and start no round
 * trip until that one settles, so a stuck page costs one bound, not one per
 * key. Never rejects.
 */
export function createGuestInputSettler(
  roundTrip: () => Promise<unknown>,
  timeoutMs = GUEST_INPUT_SETTLE_TIMEOUT_MS
): () => Promise<void> {
  /** A round trip that outlived its wait and is still out. */
  let stalled: Promise<void> | null = null
  return async () => {
    if (stalled) return
    const trip = roundTrip().then(
      () => undefined,
      () => undefined
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), timeoutMs)
    })
    try {
      const outlived = await Promise.race([trip.then(() => false), timedOut])
      if (!outlived) return
      stalled = trip
      void trip.then(() => {
        if (stalled === trip) stalled = null
      })
    } finally {
      clearTimeout(timer)
    }
  }
}

/** Sends one keyboard page command's input to the guest. */
async function deliver(
  target: GuestKeyboardTarget,
  method: string,
  params: Record<string, unknown>
): Promise<void> {
  if (method === 'Input.insertText') {
    const text = params['text']
    if (typeof text !== 'string') throw new Error('Input.insertText needs text.')
    await target.insertText(text)
    return
  }
  if (method === 'Input.dispatchKeyEvent') {
    const dispatch = translateDispatchKeyEvent(params)
    if ('error' in dispatch) throw new Error(dispatch.error)
    for (const event of dispatch.events) target.sendInputEvent({ ...event })
    for (const command of dispatch.commands) target[command]()
    return
  }
  throw new Error(`${method} is not supported in the embedded browser.`)
}

/**
 * Delivers one keyboard page command to the guest and resolves with the CDP
 * result once the guest settled it (see the module comment).
 */
export async function dispatchGuestKeyboard(
  target: GuestKeyboardTarget,
  method: string,
  params: Record<string, unknown>,
  options: GuestKeyboardOptions
): Promise<Record<string, never>> {
  await deliver(target, method, params)
  await options.settle()
  return {}
}
