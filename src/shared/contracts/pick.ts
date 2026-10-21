/**
 * Element pick: the user clicks an element of a project's page and the
 * agent gets a description of it (`preview_picked_element`).
 *
 * Three hops, each decoded on arrival because everything starts in the page:
 *
 * 1. main → guest preload: `GUEST_PICK_CHANNELS.start` with an activation
 *    id main minted (`GuestPickStart`), or `cancel`;
 * 2. picker (the page's main world) → guest preload: `window.postMessage`
 *    of a `PickerMessage` carrying the preload's per-activation nonce. The
 *    page can read or forge it, so it is page data like any other;
 * 3. guest preload → main: `GUEST_PICK_CHANNELS.result`, a `GuestPickMessage`
 *    read from the guest's own `webContents.ipc` (never `ipcMain`).
 *
 * Main then pushes a `PreviewPickEvent` to the app windows (toolbar state
 * and toast). The caps (`PICK_LIMITS`) bound every string the page sends;
 * values over them are refused, not cut.
 *
 * This module imports nothing: the sandboxed guest preload bundles it, and
 * sharing a module with the app window's preload would split it into a
 * chunk the guest cannot load (the build checks; see `electron.vite.config.ts`).
 */

/** Longest values a picked element may carry. */
export const PICK_LIMITS = {
  selector: 1_000,
  tag: 64,
  role: 64,
  name: 200,
  text: 300,
  componentName: 120,
  components: 8,
  file: 500
} as const

/** The channels between main and the guest preload (not app IPC channels). */
export const GUEST_PICK_CHANNELS = {
  start: 'dbrowser-guest:pick-start',
  cancel: 'dbrowser-guest:pick-cancel',
  result: 'dbrowser-guest:pick-result'
} as const

/** The `source` field of the picker's `postMessage`s. */
export const PICKER_MESSAGE_SOURCE = 'dbrowser-picker'
/** The `source` field of the preload's stop request to the picker. */
export const PICKER_STOP_SOURCE = 'dbrowser-picker-stop'

/** A source location from React's development build (`_debugSource`). */
export interface PickedSource {
  readonly file: string
  readonly line: number
  readonly column: number | null
}

/** A React component that renders the element, nearest first. */
export interface PickedComponent {
  readonly name: string
  readonly source: PickedSource | null
}

/** The element's box in CSS pixels, relative to the viewport. */
export interface PickedBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What the picker reads from the page about the clicked element. */
export interface PickedElementPayload {
  /** A CSS selector that matched only this element when it was picked. */
  readonly selector: string
  readonly tag: string
  /** The explicit or implicit ARIA role, when known. */
  readonly role: string | null
  /** The accessible name, when cheap to compute. */
  readonly name: string | null
  /** The element's visible text, whitespace collapsed and cut. */
  readonly text: string
  readonly box: PickedBox
  /** React components owning the element (empty without React). */
  readonly components: ReadonlyArray<PickedComponent>
  /** Where the element's JSX is, when React's development build says. */
  readonly source: PickedSource | null
}

/** A picked element as main keeps it: the payload plus what main knows. */
export interface PickedElement extends PickedElementPayload {
  readonly projectId: string
  /** The page URL main read from the guest when the pick arrived. */
  readonly url: string
  readonly pickedAt: string
}

export interface GuestPickStart {
  readonly activationId: string
}

export type GuestPickMessage =
  | { readonly activationId: string; readonly kind: 'ready' }
  | {
      readonly activationId: string
      readonly kind: 'picked'
      readonly element: PickedElementPayload
    }
  | { readonly activationId: string; readonly kind: 'cancelled' }
  | { readonly activationId: string; readonly kind: 'failed' }

export type PickerMessage =
  | { readonly kind: 'ready' }
  | { readonly kind: 'picked'; readonly element: PickedElementPayload }
  | { readonly kind: 'cancelled' }

/** `MAX_PREVIEW_PROJECT_ID_LENGTH`, repeated so this module imports nothing (a test keeps them equal). */
export const MAX_PICK_PROJECT_ID_LENGTH = 200

/** Longest description and reason a pick event carries. */
export const MAX_PICK_EVENT_TEXT_LENGTH = 500

/** Pushed to the app windows: the toolbar's pressed state and the toast. */
export type PreviewPickEvent =
  | { readonly projectId: string; readonly status: 'picking' }
  | {
      readonly projectId: string
      readonly status: 'picked'
      /** A one-line description of the element for the toast. */
      readonly description: string
      /** Whether the description reached the clipboard. */
      readonly copied: boolean
    }
  | {
      readonly projectId: string
      readonly status: 'cancelled'
      /** Why, when the user did not cancel it themselves. */
      readonly reason: string | null
    }

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBoundedString(value: unknown, max: number, min = 0): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max
}

function isNullableString(value: unknown, max: number): value is string | null {
  return value === null || isBoundedString(value, max, 1)
}

/** Lines and columns are 1-based. */
function isPosition(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= 10_000_000
}

/** CSS pixels; generous bounds, finite. */
const MAX_COORDINATE = 1_000_000

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
}

const TAG_PATTERN = /^[A-Za-z][A-Za-z0-9._:-]*$/
const ACTIVATION_ID_PATTERN = /^[0-9a-f]{32}$/

function decodeSource(value: unknown): PickedSource | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const { file, line, column } = value
  if (!isBoundedString(file, PICK_LIMITS.file, 1) || !isPosition(line)) return undefined
  if (column !== null && !isPosition(column)) return undefined
  return { file, line, column }
}

function decodeBox(value: unknown): PickedBox | null {
  if (!isRecord(value)) return null
  const { x, y, width, height } = value
  if (!isCoordinate(x) || !isCoordinate(y) || !isCoordinate(width) || !isCoordinate(height)) {
    return null
  }
  if (width < 0 || height < 0) return null
  return { x, y, width, height }
}

function decodeComponents(value: unknown): PickedComponent[] | null {
  if (!Array.isArray(value) || value.length > PICK_LIMITS.components) return null
  const components: PickedComponent[] = []
  for (const item of value) {
    if (!isRecord(item) || !isBoundedString(item.name, PICK_LIMITS.componentName, 1)) return null
    const source = decodeSource(item.source)
    if (source === undefined) return null
    components.push({ name: item.name, source })
  }
  return components
}

/** The picker's payload, or `null` when any field is malformed or over its cap. */
export function decodePickedElementPayload(value: unknown): PickedElementPayload | null {
  if (!isRecord(value)) return null
  const { selector, tag, role, name, text } = value
  if (!isBoundedString(selector, PICK_LIMITS.selector, 1)) return null
  if (!isBoundedString(tag, PICK_LIMITS.tag, 1) || !TAG_PATTERN.test(tag)) return null
  if (!isNullableString(role, PICK_LIMITS.role) || !isNullableString(name, PICK_LIMITS.name)) {
    return null
  }
  if (!isBoundedString(text, PICK_LIMITS.text)) return null
  const box = decodeBox(value.box)
  const components = decodeComponents(value.components)
  const source = decodeSource(value.source)
  if (box === null || components === null || source === undefined) return null
  return { selector, tag, role, name, text, box, components, source }
}

/** A message from the picker in the page, only with this activation's `nonce`. */
export function decodePickerMessage(value: unknown, nonce: string): PickerMessage | null {
  if (!isRecord(value) || value.source !== PICKER_MESSAGE_SOURCE || value.nonce !== nonce) {
    return null
  }
  if (value.kind === 'ready' || value.kind === 'cancelled') return { kind: value.kind }
  if (value.kind !== 'picked') return null
  const element = decodePickedElementPayload(value.element)
  return element === null ? null : { kind: 'picked', element }
}

export function isPickActivationId(value: unknown): value is string {
  return typeof value === 'string' && ACTIVATION_ID_PATTERN.test(value)
}

export function decodeGuestPickStart(value: unknown): GuestPickStart | null {
  if (!isRecord(value) || !isPickActivationId(value.activationId)) return null
  return { activationId: value.activationId }
}

export function decodeGuestPickMessage(value: unknown): GuestPickMessage | null {
  if (!isRecord(value) || !isPickActivationId(value.activationId)) return null
  const { activationId, kind } = value
  if (kind === 'ready' || kind === 'cancelled' || kind === 'failed') return { activationId, kind }
  if (kind !== 'picked') return null
  const element = decodePickedElementPayload(value.element)
  return element === null ? null : { activationId, kind, element }
}

function isProjectId(value: unknown): value is string {
  return isBoundedString(value, MAX_PICK_PROJECT_ID_LENGTH, 1)
}

export function decodePreviewPickEvent(value: unknown): PreviewPickEvent | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { projectId, status } = value
  if (status === 'picking') return { projectId, status }
  if (status === 'picked') {
    const { description, copied } = value
    if (!isBoundedString(description, MAX_PICK_EVENT_TEXT_LENGTH, 1)) return null
    if (typeof copied !== 'boolean') return null
    return { projectId, status, description, copied }
  }
  if (status === 'cancelled') {
    const { reason } = value
    if (!isNullableString(reason, MAX_PICK_EVENT_TEXT_LENGTH)) return null
    return { projectId, status, reason }
  }
  return null
}
