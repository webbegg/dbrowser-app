import { describe, expect, it } from 'vitest'

import { AutomationTimeoutError } from '../automation/automationSessions'
import { CdpLeaseError } from '../automation/debuggerLease'
import {
  DEFAULT_ACTION_TIMEOUT_MS,
  MAX_WAIT_TIMEOUT_MS,
  automationErrorMessage,
  decodeNavigateUrl,
  decodeScroll,
  decodeTarget,
  decodeWaitFor,
  projectIdInputDescription,
  resolveProjectId,
  serializeEvaluateValue,
  truncateText
} from './automationToolInputs'

describe('projectIdInputDescription', () => {
  it('names the active workspace and what a call without the id does', () => {
    expect(projectIdInputDescription('use the active workspace')).toBe(
      "The active workspace's project id. Omit it to use the active workspace; any other " +
        'project is refused.'
    )
  })
})

describe('decodeTarget', () => {
  it('accepts a ref from the latest snapshot', () => {
    expect(decodeTarget({ ref: 'e12' })).toEqual({ ok: true, value: { kind: 'ref', ref: 'e12' } })
    expect(decodeTarget({ ref: 'f1e3' })).toEqual({ ok: true, value: { kind: 'ref', ref: 'f1e3' } })
  })

  it('accepts a Playwright selector', () => {
    expect(decodeTarget({ selector: 'role=button[name="Save"]' })).toEqual({
      ok: true,
      value: { kind: 'selector', selector: 'role=button[name="Save"]' }
    })
  })

  it('requires exactly one of ref and selector', () => {
    expect(decodeTarget({})).toMatchObject({ ok: false })
    expect(decodeTarget({ ref: 'e1', selector: '#go' })).toMatchObject({ ok: false })
  })

  it('refuses malformed refs and blank selectors', () => {
    expect(decodeTarget({ ref: 'e1 >> css=body' })).toMatchObject({ ok: false })
    expect(decodeTarget({ ref: '' })).toMatchObject({ ok: false })
    expect(decodeTarget({ selector: '   ' })).toMatchObject({ ok: false })
  })
})

describe('decodeScroll', () => {
  it('scrolls the page by a delta', () => {
    expect(decodeScroll({ deltaY: 400 })).toEqual({
      ok: true,
      value: { target: null, deltaX: 0, deltaY: 400 }
    })
  })

  it('scrolls an element into view, or scrolls inside it by a delta', () => {
    expect(decodeScroll({ ref: 'e4' })).toEqual({
      ok: true,
      value: { target: { kind: 'ref', ref: 'e4' }, deltaX: 0, deltaY: 0 }
    })
    expect(decodeScroll({ selector: '#list', deltaX: -20 })).toEqual({
      ok: true,
      value: { target: { kind: 'selector', selector: '#list' }, deltaX: -20, deltaY: 0 }
    })
  })

  it('needs a target or a non-zero delta', () => {
    expect(decodeScroll({})).toMatchObject({ ok: false })
    expect(decodeScroll({ deltaX: 0, deltaY: 0 })).toMatchObject({ ok: false })
  })

  it('refuses two targets and non-finite deltas', () => {
    expect(decodeScroll({ ref: 'e1', selector: '#a' })).toMatchObject({ ok: false })
    expect(decodeScroll({ deltaY: Number.POSITIVE_INFINITY })).toMatchObject({ ok: false })
  })
})

describe('decodeWaitFor', () => {
  it('waits for an element, visible by default, with the default timeout', () => {
    expect(decodeWaitFor({ ref: 'e2' })).toEqual({
      ok: true,
      value: {
        target: { kind: 'ref', ref: 'e2' },
        state: 'visible',
        text: null,
        url: null,
        timeoutMs: DEFAULT_ACTION_TIMEOUT_MS
      }
    })
  })

  it('waits for text and a URL together', () => {
    expect(decodeWaitFor({ text: 'Saved', url: '**/done', timeoutMs: 2_000 })).toEqual({
      ok: true,
      value: { target: null, state: 'visible', text: 'Saved', url: '**/done', timeoutMs: 2_000 }
    })
  })

  it('caps the timeout', () => {
    expect(decodeWaitFor({ text: 'x', timeoutMs: 120_000 })).toMatchObject({
      ok: true,
      value: { timeoutMs: MAX_WAIT_TIMEOUT_MS }
    })
  })

  it('needs at least one condition', () => {
    expect(decodeWaitFor({})).toMatchObject({ ok: false })
    expect(decodeWaitFor({ state: 'hidden' })).toMatchObject({ ok: false })
  })

  it('refuses two element targets and a non-positive timeout', () => {
    expect(decodeWaitFor({ ref: 'e1', selector: '#a' })).toMatchObject({ ok: false })
    expect(decodeWaitFor({ text: 'x', timeoutMs: 0 })).toMatchObject({ ok: false })
  })
})

describe('decodeNavigateUrl', () => {
  it('accepts the http(s) pages the preview may open', () => {
    expect(decodeNavigateUrl('http://localhost:5173/')).toEqual({
      ok: true,
      value: 'http://localhost:5173/'
    })
    expect(decodeNavigateUrl('https://example.com/a?b=c')).toMatchObject({ ok: true })
  })

  it('refuses everything the preview refuses', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'chrome://settings',
      'data:text/html,hi',
      'localhost:5173',
      ''
    ]) {
      expect(decodeNavigateUrl(url), url).toMatchObject({ ok: false })
    }
  })
})

describe('resolveProjectId', () => {
  const open = ['p1', 'p2']
  const web = { projectId: 'p2', title: 'web' }

  it('defaults to the active workspace', () => {
    expect(resolveProjectId(undefined, web, open)).toEqual({ ok: true, value: 'p2' })
  })

  it('takes the active workspace when it is named', () => {
    expect(resolveProjectId('p2', web, open)).toEqual({ ok: true, value: 'p2' })
  })

  it('refuses another workspace, naming the active one by title', () => {
    const result = resolveProjectId('p1', web, open)
    expect(result).toEqual({
      ok: false,
      error:
        'Project "p1" is not the active workspace. dbrowser lets agents act only on the ' +
        'active workspace, "web" (p2). Omit projectId to use it, or ask the user to switch ' +
        'to "p1" in dbrowser.'
    })
  })

  it('says there is no active workspace, with or without a project', () => {
    for (const requested of [undefined, 'p1']) {
      const result = resolveProjectId(requested, null, open)
      expect(result).toMatchObject({ ok: false })
      expect(!result.ok && result.error).toMatch(/^No active workspace in dbrowser\./)
    }
  })

  it('refuses an active workspace whose browser is closed', () => {
    const result = resolveProjectId(undefined, { projectId: 'p3', title: 'api' }, open)
    expect(result).toMatchObject({ ok: false })
    expect(!result.ok && result.error).toContain('No open browser for the active workspace "api"')
  })

  it('skips the browser check when no open browsers are given', () => {
    expect(resolveProjectId(undefined, { projectId: 'p3', title: 'api' })).toEqual({
      ok: true,
      value: 'p3'
    })
  })
})

describe('truncateText', () => {
  it('keeps short text', () => {
    expect(truncateText('hello', 10)).toBe('hello')
  })

  it('cuts long text with an explicit note', () => {
    const text = truncateText('a'.repeat(30), 10)
    expect(text.startsWith('a'.repeat(10))).toBe(true)
    expect(text).toContain('[Truncated: showing 10 of 30 characters.]')
  })

  it('never splits a surrogate pair', () => {
    const text = truncateText(`${'a'.repeat(9)}😀tail`, 10)
    expect(text.startsWith(`${'a'.repeat(9)}\n`)).toBe(true)
  })
})

describe('serializeEvaluateValue', () => {
  it('prints JSON values', () => {
    expect(serializeEvaluateValue({ a: [1, 'x', null, true] })).toBe(
      JSON.stringify({ a: [1, 'x', null, true] }, null, 2)
    )
    expect(serializeEvaluateValue('text')).toBe('"text"')
  })

  it('prints values JSON cannot hold', () => {
    expect(serializeEvaluateValue(undefined)).toBe('undefined')
    expect(serializeEvaluateValue(Number.NaN)).toBe('NaN')
    expect(serializeEvaluateValue(-0)).toBe('-0')
    expect(serializeEvaluateValue({ n: Number.POSITIVE_INFINITY })).toContain('"Infinity"')
    expect(serializeEvaluateValue(10n)).toBe('10n')
    expect(serializeEvaluateValue(new Map([['k', 1]]))).toContain('"k"')
    expect(serializeEvaluateValue(new Set([1, 2]))).toBe(JSON.stringify([1, 2], null, 2))
    expect(serializeEvaluateValue(/ab+/g)).toBe('"/ab+/g"')
    expect(serializeEvaluateValue(new Error('bad'))).toContain('"message": "bad"')
  })

  it('marks circular references', () => {
    const value: Record<string, unknown> = { name: 'loop' }
    value['self'] = value
    expect(serializeEvaluateValue(value)).toContain('"[Circular]"')
  })
})

describe('automationErrorMessage', () => {
  it('explains why a project cannot be driven', () => {
    expect(automationErrorMessage(new CdpLeaseError('DEVTOOLS_OPEN', 'Close DevTools.'))).toBe(
      "Close DevTools for this project's browser to let the agent drive it."
    )
    expect(automationErrorMessage(new CdpLeaseError('NOT_REGISTERED', 'x'))).toContain('not open')
    expect(automationErrorMessage(new CdpLeaseError('ATTACH_FAILED', 'x'))).toContain(
      'another debugger'
    )
  })

  it('reports a timed-out call', () => {
    expect(automationErrorMessage(new AutomationTimeoutError(15_000))).toContain('15000 ms')
  })

  it('keeps a Playwright error without its call log', () => {
    const error = new Error(
      'locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting for locator'
    )
    error.name = 'TimeoutError'
    expect(automationErrorMessage(error)).toBe('locator.click: Timeout 10000ms exceeded.')
  })

  it('tells the agent to retry after a disconnect', () => {
    expect(
      automationErrorMessage(
        new Error('page.click: Target page, context or browser has been closed')
      )
    ).toContain('Call the tool again')
  })

  it('handles non-errors', () => {
    expect(automationErrorMessage('plain')).toBe('plain')
  })
})
