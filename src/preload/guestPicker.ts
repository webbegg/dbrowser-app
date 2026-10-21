/**
 * The element picker that runs in a guest page's main world. The guest
 * preload (`guest.ts`) injects `pickerScript(nonce)` with
 * `webFrame.executeJavaScript` when the user starts a pick; nothing of it
 * exists in the page before that.
 *
 * It needs the page's own world for one reason: React keeps its fiber on the
 * DOM node under a `__reactFiber$<random>` key that only the main world sees,
 * and the component names come from there. Everything it posts back is page
 * data: the page can patch the DOM APIs it calls, read the nonce and post
 * its own messages, so the preload and main decode every field.
 *
 * While active it covers the viewport with a transparent overlay (in a closed
 * shadow root, styled through the CSSOM so a page CSP does not block it) and
 * outlines the element under the pointer with a label. A click picks it,
 * Escape cancels; window capture listeners stop pointer, mouse and key events
 * so the page never gets the click. Picking, cancelling, a stop request from
 * the preload or leaving the page removes every listener and node.
 *
 * Each function here is serialized with `Function.prototype.toString`, so it
 * may only use its parameters, browser globals and the other functions
 * listed in `pickerScript` (no imports, no module constants).
 */
import { PICKER_MESSAGE_SOURCE, PICKER_STOP_SOURCE, PICK_LIMITS } from '@shared/contracts/pick'

/** The caps the picker applies (`PICK_LIMITS`), passed in as plain data. */
export type PickerLimits = typeof PICK_LIMITS

/** `CSS.escape`, with the CSSOM algorithm as a fallback. */
export function cssEscape(value: string): string {
  const css = (globalThis as { CSS?: { escape?: (value: string) => string } }).CSS
  if (css && typeof css.escape === 'function') return css.escape(value)
  let out = ''
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    const char = value.charAt(index)
    if (code === 0) {
      out += '�'
    } else if (
      (code >= 0x1 && code <= 0x1f) ||
      code === 0x7f ||
      (index === 0 && code >= 0x30 && code <= 0x39) ||
      (index === 1 && code >= 0x30 && code <= 0x39 && value.charCodeAt(0) === 0x2d)
    ) {
      out += `\\${code.toString(16)} `
    } else if (index === 0 && code === 0x2d && value.length === 1) {
      out += `\\${char}`
    } else if (
      code >= 0x80 ||
      code === 0x2d ||
      code === 0x5f ||
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a)
    ) {
      out += char
    } else {
      out += `\\${char}`
    }
  }
  return out
}

/** Whitespace collapsed and trimmed; cut to `max` characters with an ellipsis. */
export function clipText(value: string, max: number): string {
  const text = String(value).replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}

/**
 * A CSS selector that matches only `element` in its document: a unique id,
 * a unique test id attribute, or the shortest `>` path of tags (with
 * `:nth-of-type` where siblings share one) that is unique, anchored on the
 * nearest ancestor with a unique id. Never longer than `maxLength`.
 */
export function buildSelector(element: Element, maxLength: number): string {
  const root = element.ownerDocument
  const matchesOnly = (selector: string, target: Element): boolean => {
    try {
      const found = root.querySelectorAll(selector)
      return found.length === 1 && found[0] === target
    } catch {
      return false
    }
  }
  const idSelector = (node: Element): string | null => {
    const id = node.getAttribute('id')
    if (!id) return null
    const selector = `#${cssEscape(id)}`
    return matchesOnly(selector, node) ? selector : null
  }
  const fits = (selector: string): boolean => selector.length > 0 && selector.length <= maxLength

  const byId = idSelector(element)
  if (byId && fits(byId)) return byId
  for (const attribute of ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa']) {
    const value = element.getAttribute(attribute)
    if (!value) continue
    const selector = `[${attribute}="${cssEscape(value)}"]`
    if (fits(selector) && matchesOnly(selector, element)) return selector
  }

  const parts: string[] = []
  let node: Element | null = element
  let best = ''
  for (let depth = 0; node && depth < 32; depth++) {
    if (node !== element) {
      const anchor = idSelector(node)
      if (anchor) {
        const anchored = [anchor, ...parts].join(' > ')
        if (fits(anchored) && matchesOnly(anchored, element)) return anchored
      }
    }
    const tag = cssEscape(node.localName)
    let part = tag
    const parent: Element | null = node.parentElement
    if (parent) {
      const current: Element = node
      const sameTag = Array.from(parent.children).filter(
        (child) => child.localName === current.localName
      )
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(current) + 1})`
    }
    parts.unshift(part)
    const candidate = parts.join(' > ')
    if (!fits(candidate)) break
    best = candidate
    if (matchesOnly(candidate, element)) return candidate
    node = parent
  }
  return best || cssEscape(element.localName).slice(0, maxLength)
}

/** The display name of a React fiber's `type`, or null for host and anonymous ones. */
export function componentName(type: unknown, depth = 0): string | null {
  if (depth > 3 || type === null || type === undefined) return null
  if (typeof type === 'function') {
    const named = type as { displayName?: unknown; name?: unknown }
    const name = typeof named.displayName === 'string' ? named.displayName : named.name
    return typeof name === 'string' && name.length > 0 ? name : null
  }
  if (typeof type !== 'object') return null
  const wrapper = type as { displayName?: unknown; render?: unknown; type?: unknown }
  if (typeof wrapper.displayName === 'string' && wrapper.displayName.length > 0) {
    return wrapper.displayName
  }
  if (typeof wrapper.render === 'function') return componentName(wrapper.render, depth + 1)
  if (wrapper.type !== undefined) return componentName(wrapper.type, depth + 1)
  return null
}

/** A fiber's `_debugSource` (React's development builds before 19), when well-formed. */
export function debugSource(
  fiber: unknown,
  maxFile = 500
): { file: string; line: number; column: number | null } | null {
  const source = (fiber as { _debugSource?: unknown })._debugSource as
    { fileName?: unknown; lineNumber?: unknown; columnNumber?: unknown } | null | undefined
  if (!source || typeof source !== 'object') return null
  const { fileName, lineNumber, columnNumber } = source
  if (typeof fileName !== 'string' || fileName.length === 0 || fileName.length > maxFile) {
    return null
  }
  const isLine = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 10_000_000
  if (!isLine(lineNumber)) return null
  return { file: fileName, line: lineNumber, column: isLine(columnNumber) ? columnNumber : null }
}

/**
 * The React components that render `element`, nearest first, up to `max`:
 * the fiber React keeps on the node (`__reactFiber$*`, or
 * `__reactInternalInstance$*` before React 17) and its `.return` chain.
 * `source` is the element's own JSX location when React's development
 * build records it. A hostile or odd fiber ends the walk.
 */
export function reactComponents(
  element: Element,
  max: number,
  maxName = 120,
  maxFile = 500
): {
  components: Array<{
    name: string
    source: { file: string; line: number; column: number | null } | null
  }>
  source: { file: string; line: number; column: number | null } | null
} {
  const components: Array<{
    name: string
    source: { file: string; line: number; column: number | null } | null
  }> = []
  let source: { file: string; line: number; column: number | null } | null = null
  try {
    const key = Object.keys(element).find(
      (candidate) =>
        candidate.startsWith('__reactFiber$') || candidate.startsWith('__reactInternalInstance$')
    )
    if (!key) return { components, source }
    let fiber = (element as unknown as Record<string, unknown>)[key] as {
      type?: unknown
      return?: unknown
    } | null
    source = fiber ? debugSource(fiber, maxFile) : null
    for (let steps = 0; fiber && components.length < max && steps < 500; steps++) {
      const name = componentName(fiber.type)
      if (name) {
        components.push({
          name: name.length > maxName ? `${name.slice(0, maxName - 1)}…` : name,
          source: debugSource(fiber, maxFile)
        })
      }
      fiber = (fiber.return ?? null) as typeof fiber
    }
  } catch {
    // A getter threw or the chain is not a fiber: keep what was read.
  }
  return { components, source }
}

/** The element's explicit role, or its implicit one for common elements. */
export function elementRole(element: Element): string | null {
  const explicit = (element.getAttribute('role') ?? '').trim().split(/\s+/)[0]
  if (explicit) return explicit
  const tag = element.localName
  const type = (element.getAttribute('type') ?? 'text').toLowerCase()
  if ((tag === 'a' || tag === 'area') && element.hasAttribute('href')) return 'link'
  if (tag === 'input') {
    if (type === 'checkbox' || type === 'radio') return type
    if (type === 'range') return 'slider'
    if (type === 'number') return 'spinbutton'
    if (type === 'search') return 'searchbox'
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button'
    if (type === 'hidden') return null
    return 'textbox'
  }
  if (/^h[1-6]$/.test(tag)) return 'heading'
  const roles: Record<string, string> = {
    button: 'button',
    textarea: 'textbox',
    img: 'img',
    nav: 'navigation',
    main: 'main',
    aside: 'complementary',
    form: 'form',
    ul: 'list',
    ol: 'list',
    li: 'listitem',
    table: 'table',
    dialog: 'dialog',
    option: 'option',
    progress: 'progressbar'
  }
  if (tag === 'select') {
    return element.hasAttribute('multiple') ? 'listbox' : 'combobox'
  }
  return roles[tag] ?? null
}

/** A cheap accessible name: ARIA labels, labels, alt, title, then content for named roles. */
export function accessibleName(element: Element, role: string | null, max: number): string | null {
  const clip = (value: string | null | undefined): string | null => {
    const text = clipText(value ?? '', max)
    return text.length > 0 ? text : null
  }
  const label = clip(element.getAttribute('aria-label'))
  if (label) return label
  const labelledBy = (element.getAttribute('aria-labelledby') ?? '').trim()
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => element.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
    const name = clip(text)
    if (name) return name
  }
  const labels = (element as { labels?: ArrayLike<Element> | null }).labels
  if (labels && labels.length > 0) {
    const name = clip(labels[0].textContent)
    if (name) return name
  }
  const alt = clip(element.getAttribute('alt'))
  if (alt) return alt
  const title = clip(element.getAttribute('title'))
  if (title) return title
  if (
    role &&
    ['button', 'link', 'heading', 'option', 'listitem', 'checkbox', 'radio'].includes(role)
  ) {
    return clip(element.textContent)
  }
  return clip(element.getAttribute('placeholder'))
}

/** Everything the picker reports about `element`, within `limits`. */
export function describeElement(
  element: Element,
  limits: PickerLimits
): {
  selector: string
  tag: string
  role: string | null
  name: string | null
  text: string
  box: { x: number; y: number; width: number; height: number }
  components: Array<{
    name: string
    source: { file: string; line: number; column: number | null } | null
  }>
  source: { file: string; line: number; column: number | null } | null
} {
  const tag = element.localName.slice(0, limits.tag)
  const rawRole = elementRole(element)
  const role = rawRole ? rawRole.slice(0, limits.role) : null
  const innerText = (element as { innerText?: unknown }).innerText
  const rect = element.getBoundingClientRect()
  const round = (value: number): number => (Number.isFinite(value) ? Math.round(value) : 0)
  const react = reactComponents(element, limits.components, limits.componentName, limits.file)
  return {
    selector: buildSelector(element, limits.selector),
    tag,
    role,
    name: accessibleName(element, role, limits.name),
    text: clipText(
      typeof innerText === 'string' ? innerText : (element.textContent ?? ''),
      limits.text
    ),
    box: {
      x: round(rect.left),
      y: round(rect.top),
      width: Math.max(0, round(rect.width)),
      height: Math.max(0, round(rect.height))
    },
    components: react.components,
    source: react.source
  }
}

/**
 * Installs the picker (see the module comment). `nonce` tags every message
 * it posts and the stop request it accepts; `messages` names the message
 * sources.
 */
export function installPicker(
  nonce: string,
  limits: PickerLimits,
  messages: { readonly source: string; readonly stop: string }
): void {
  const doc = document
  const host = doc.createElement('dbrowser-element-picker')
  const important = (element: HTMLElement, styles: Record<string, string>): void => {
    for (const [property, value] of Object.entries(styles)) {
      element.style.setProperty(property, value, 'important')
    }
  }
  important(host, {
    all: 'initial',
    position: 'fixed',
    inset: '0',
    'z-index': '2147483647',
    cursor: 'crosshair',
    display: 'block',
    'pointer-events': 'auto',
    background: 'transparent'
  })
  const shadow = host.attachShadow({ mode: 'closed' })
  const box = doc.createElement('div')
  important(box, {
    position: 'fixed',
    display: 'none',
    'box-sizing': 'border-box',
    border: '2px solid #3b82f6',
    background: 'rgba(59, 130, 246, 0.15)',
    'border-radius': '2px',
    'pointer-events': 'none'
  })
  const label = doc.createElement('div')
  important(label, {
    position: 'fixed',
    display: 'none',
    padding: '2px 6px',
    'border-radius': '4px',
    background: '#1d4ed8',
    color: '#ffffff',
    font: '12px/1.5 system-ui, sans-serif',
    'white-space': 'nowrap',
    'max-width': '60vw',
    overflow: 'hidden',
    'text-overflow': 'ellipsis',
    'pointer-events': 'none'
  })
  shadow.append(box, label)

  let current: Element | null = null
  let done = false
  const post = (message: Record<string, unknown>): void => {
    window.postMessage({ source: messages.source, nonce, ...message }, '*')
  }
  const elementAt = (x: number, y: number): Element | null => {
    for (const candidate of doc.elementsFromPoint(x, y)) {
      if (candidate !== host) return candidate
    }
    return null
  }
  const show = (element: Element | null): void => {
    current = element
    if (!element) {
      box.style.setProperty('display', 'none', 'important')
      label.style.setProperty('display', 'none', 'important')
      return
    }
    const rect = element.getBoundingClientRect()
    important(box, {
      display: 'block',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`
    })
    const id = element.getAttribute('id')
    const component = reactComponents(element, 1).components[0]?.name
    label.textContent =
      `${element.localName}${id ? `#${id}` : ''}` +
      `${component ? ` · ${component}` : ''} ${Math.round(rect.width)}×${Math.round(rect.height)}`
    const top = rect.top > 24 ? rect.top - 24 : rect.bottom + 4
    important(label, {
      display: 'block',
      left: `${Math.max(0, rect.left)}px`,
      top: `${Math.max(0, Math.min(top, window.innerHeight - 24))}px`
    })
  }

  const stop = (event: Event): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const onMove = (event: Event): void => {
    event.stopImmediatePropagation()
    const pointer = event as MouseEvent
    show(elementAt(pointer.clientX, pointer.clientY))
  }
  const onClick = (event: Event): void => {
    stop(event)
    const pointer = event as MouseEvent
    const element = elementAt(pointer.clientX, pointer.clientY) ?? current
    if (!element) return
    let payload: Record<string, unknown>
    try {
      payload = { kind: 'picked', element: describeElement(element, limits) }
    } catch {
      payload = { kind: 'cancelled' }
    }
    cleanup()
    post(payload)
  }
  const onKey = (event: Event): void => {
    stop(event)
    if ((event as KeyboardEvent).key !== 'Escape' || event.type !== 'keydown') return
    cleanup()
    post({ kind: 'cancelled' })
  }
  const onMessage = (event: MessageEvent): void => {
    const data = event.data as { source?: unknown; nonce?: unknown } | null
    if (event.source !== window || !data || data.source !== messages.stop) return
    if (data.nonce === nonce) cleanup()
  }
  const reposition = (): void => show(current && current.isConnected ? current : null)

  const blocked = [
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'dblclick',
    'auxclick',
    'contextmenu',
    'touchstart',
    'touchend'
  ]
  const listeners: Array<[EventTarget, string, (event: Event) => void, boolean]> = [
    [window, 'pointermove', onMove, true],
    [window, 'mousemove', onMove, true],
    [window, 'click', onClick, true],
    [window, 'keydown', onKey, true],
    [window, 'keyup', onKey, true],
    [window, 'keypress', onKey, true],
    [window, 'scroll', reposition, true],
    [window, 'resize', reposition, false],
    [window, 'message', onMessage as (event: Event) => void, false],
    [window, 'pagehide', () => cleanup(), false],
    ...blocked.map((type): [EventTarget, string, (event: Event) => void, boolean] => [
      window,
      type,
      stop,
      true
    ])
  ]

  function cleanup(): void {
    if (done) return
    done = true
    for (const [target, type, listener, capture] of listeners) {
      target.removeEventListener(type, listener, capture)
    }
    host.remove()
  }

  for (const [target, type, listener, capture] of listeners) {
    target.addEventListener(type, listener, capture)
  }
  doc.documentElement.append(host)
  post({ kind: 'ready' })
}

/** The functions `installPicker` calls, serialized into the injected script. */
const PICKER_FUNCTIONS = [
  cssEscape,
  clipText,
  buildSelector,
  componentName,
  debugSource,
  reactComponents,
  elementRole,
  accessibleName,
  describeElement,
  installPicker
]

/** The script the guest preload runs in the page's main world for one activation. */
export function pickerScript(nonce: string): string {
  const messages = { source: PICKER_MESSAGE_SOURCE, stop: PICKER_STOP_SOURCE }
  return [
    '(() => {',
    '"use strict";',
    ...PICKER_FUNCTIONS.map((fn) => fn.toString()),
    `${installPicker.name}(${JSON.stringify(nonce)}, ${JSON.stringify(PICK_LIMITS)}, ${JSON.stringify(messages)});`,
    '})();'
  ].join('\n')
}
