/**
 * The pure half of the automation tools (`automationTools.ts`): decoding
 * tool inputs beyond what their zod schemas express (exactly one element
 * target, at least one wait condition), the preview's URL policy, the
 * project a call targets, and how results and failures read as text.
 *
 * An element is targeted by a `ref` from the latest `preview_snapshot`
 * (Playwright's AI-mode aria snapshot, resolved with `page.getByRef`) or by
 * a Playwright selector string (`page.locator`), never both.
 */
import { AutomationTimeoutError } from '../automation/automationSessions'
import { CdpLeaseError } from '../automation/debuggerLease'
import type { McpActiveWorkspace } from '@shared/contracts/mcp'
import { isAllowedGuestNavigation } from '../preview/webviewSecurity'

/** The default bound of one Playwright action or navigation. */
export const DEFAULT_ACTION_TIMEOUT_MS = 10_000
/** The longest a `preview_wait_for` call may wait. */
export const MAX_WAIT_TIMEOUT_MS = 30_000
/** The longest text (snapshot, evaluate result) a tool returns. */
export const MAX_TOOL_TEXT_LENGTH = 100_000
/** The longest error message a tool returns. */
const MAX_ERROR_LENGTH = 2_000

/** Aria refs look like `e2` or `f1e3` (an element in a frame). */
const REF_PATTERN = /^[A-Za-z0-9]+$/

export type Decoded<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string }

export type ElementTarget =
  | { readonly kind: 'ref'; readonly ref: string }
  | { readonly kind: 'selector'; readonly selector: string }

export interface TargetInput {
  readonly ref?: string
  readonly selector?: string
}

export interface ScrollInput extends TargetInput {
  readonly deltaX?: number
  readonly deltaY?: number
}

export interface ScrollRequest {
  /** The element to scroll into view, or to scroll inside by the delta; `null` for the page. */
  readonly target: ElementTarget | null
  readonly deltaX: number
  readonly deltaY: number
}

export type WaitState = 'visible' | 'hidden' | 'attached' | 'detached'

export interface WaitForInput extends TargetInput {
  readonly state?: WaitState
  readonly text?: string
  readonly url?: string
  readonly timeoutMs?: number
}

export interface WaitForRequest {
  readonly target: ElementTarget | null
  readonly state: WaitState
  readonly text: string | null
  readonly url: string | null
  readonly timeoutMs: number
}

const ok = <T>(value: T): Decoded<T> => ({ ok: true, value })
const fail = <T>(error: string): Decoded<T> => ({ ok: false, error })

/** An optional element target: at most one of `ref` and `selector`. */
export function decodeOptionalTarget(input: TargetInput): Decoded<ElementTarget | null> {
  const { ref, selector } = input
  if (ref !== undefined && selector !== undefined) {
    return fail('Pass either ref or selector, not both.')
  }
  if (ref !== undefined) {
    if (!REF_PATTERN.test(ref)) {
      return fail(
        `"${ref}" is not a snapshot ref; refs look like e12. Take a new preview_snapshot.`
      )
    }
    return ok({ kind: 'ref', ref })
  }
  if (selector !== undefined) {
    if (selector.trim() === '') return fail('The selector is empty.')
    return ok({ kind: 'selector', selector })
  }
  return ok(null)
}

/** The element a tool acts on: exactly one of `ref` and `selector`. */
export function decodeTarget(input: TargetInput): Decoded<ElementTarget> {
  const target = decodeOptionalTarget(input)
  if (!target.ok) return target
  if (target.value === null) {
    return fail('Pass ref (from preview_snapshot) or selector (a Playwright selector).')
  }
  return ok(target.value)
}

export function decodeScroll(input: ScrollInput): Decoded<ScrollRequest> {
  const target = decodeOptionalTarget(input)
  if (!target.ok) return target
  const deltaX = input.deltaX ?? 0
  const deltaY = input.deltaY ?? 0
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
    return fail('deltaX and deltaY must be finite numbers of CSS pixels.')
  }
  if (target.value === null && deltaX === 0 && deltaY === 0) {
    return fail(
      'Pass deltaX or deltaY to scroll the page, or ref/selector to scroll to an element.'
    )
  }
  return ok({ target: target.value, deltaX, deltaY })
}

export function decodeWaitFor(input: WaitForInput): Decoded<WaitForRequest> {
  const target = decodeOptionalTarget(input)
  if (!target.ok) return target
  const text = input.text ?? null
  const url = input.url ?? null
  if (target.value === null && text === null && url === null) {
    return fail('Pass at least one condition: ref or selector, text, or url.')
  }
  const timeoutMs = input.timeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return fail('timeoutMs must be a positive number of milliseconds.')
  }
  return ok({
    target: target.value,
    state: input.state ?? 'visible',
    text,
    url,
    timeoutMs: Math.min(Math.round(timeoutMs), MAX_WAIT_TIMEOUT_MS)
  })
}

/** The preview's own rule (`webviewSecurity.ts`): only absolute http(s) URLs. */
export function decodeNavigateUrl(url: string): Decoded<string> {
  if (!isAllowedGuestNavigation(url)) {
    return fail('Only absolute http:// and https:// URLs can be opened in the preview.')
  }
  return ok(url)
}

/**
 * The description of a tool's `projectId` input: the active workspace, the
 * only project a tool acts on. `omitted` says what a call without it does.
 */
export function projectIdInputDescription(omitted: string): string {
  return `The active workspace's project id. Omit it to ${omitted}; any other project is refused.`
}

/**
 * The project a call acts on: always the active workspace. `requested`
 * may name it, and any other project is refused with a message naming the
 * active one, so the agent can tell the user. When `openProjectIds` is
 * given, the workspace's browser must be open too.
 */
export function resolveProjectId(
  requested: string | undefined,
  active: McpActiveWorkspace | null,
  openProjectIds?: ReadonlyArray<string>
): Decoded<string> {
  if (active === null) {
    return fail(
      'No active workspace in dbrowser. Ask the user to open a workspace in dbrowser first.'
    )
  }
  const { projectId, title } = active
  if (requested !== undefined && requested !== projectId) {
    return fail(
      `Project "${requested}" is not the active workspace. dbrowser lets agents act only on ` +
        `the active workspace, "${title}" (${projectId}). Omit projectId to use it, or ask the ` +
        `user to switch to "${requested}" in dbrowser.`
    )
  }
  if (openProjectIds !== undefined && !openProjectIds.includes(projectId)) {
    return fail(
      `No open browser for the active workspace "${title}" (${projectId}). ` +
        "Ask the user to open the workspace's browser in dbrowser."
    )
  }
  return ok(projectId)
}

/** `text`, cut to `max` characters (never inside a surrogate pair) with a note saying so. */
export function truncateText(text: string, max = MAX_TOOL_TEXT_LENGTH): string {
  if (text.length <= max) return text
  let end = max
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${text.slice(0, end)}\n[Truncated: showing ${end} of ${text.length} characters.]`
}

/** A `preview_evaluate` result as readable text: JSON where possible, labels elsewhere. */
export function serializeEvaluateValue(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return `${value}n`
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value)
  if (Object.is(value, -0)) return '-0'
  const seen = new WeakSet<object>()
  try {
    return JSON.stringify(
      value,
      (_key, item: unknown) => {
        if (typeof item === 'bigint') return `${item}n`
        if (typeof item === 'number' && !Number.isFinite(item)) return String(item)
        if (typeof item === 'function' || typeof item === 'symbol') return String(item)
        if (item instanceof RegExp) return String(item)
        if (item instanceof Error) return { name: item.name, message: item.message }
        if (typeof item === 'object' && item !== null) {
          if (seen.has(item)) return '[Circular]'
          seen.add(item)
          if (item instanceof Map) return [...item.entries()]
          if (item instanceof Set) return [...item.values()]
        }
        return item
      },
      2
    )
  } catch {
    return String(value)
  }
}

/** The first part of an error message, without Playwright's call log, bounded. */
function cleanMessage(message: string): string {
  const withoutLog = message.split(/\n\s*Call log:/)[0] ?? message
  return truncateText(withoutLog.trim(), MAX_ERROR_LENGTH)
}

const DISCONNECTED_PATTERN =
  /Target page, context or browser has been closed|Browser has been closed|Target closed/i

/** What a failed tool call tells the agent. */
export function automationErrorMessage(cause: unknown): string {
  if (cause instanceof CdpLeaseError) {
    switch (cause.code) {
      case 'DEVTOOLS_OPEN':
        return "Close DevTools for this project's browser to let the agent drive it."
      case 'NOT_REGISTERED':
        return 'The browser is not open for this project. Open the project in dbrowser, then try again.'
      case 'ATTACH_FAILED':
        return "Could not attach to this project's browser; another debugger may hold it. Close it and try again."
    }
  }
  if (cause instanceof AutomationTimeoutError) {
    return `${cause.message} The connection was reset; call the tool again.`
  }
  if (cause instanceof Error) {
    if (DISCONNECTED_PATTERN.test(cause.message)) {
      return (
        'The browser disconnected (DevTools opened, or the page was replaced or closed). ' +
        'Call the tool again to reconnect.'
      )
    }
    return cleanMessage(cause.message)
  }
  return cleanMessage(String(cause))
}
