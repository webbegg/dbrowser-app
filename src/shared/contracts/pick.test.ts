import { describe, expect, it } from 'vitest'

import { MAX_PREVIEW_PROJECT_ID_LENGTH } from './preview'
import {
  MAX_PICK_PROJECT_ID_LENGTH,
  PICK_LIMITS,
  decodeGuestPickMessage,
  decodeGuestPickStart,
  decodePickedElementPayload,
  decodePickerMessage,
  decodePreviewPickEvent,
  type PickedElementPayload
} from './pick'

const ACTIVATION_ID = '0123456789abcdef0123456789abcdef'

const ELEMENT: PickedElementPayload = {
  selector: '#save',
  tag: 'button',
  role: 'button',
  name: 'Save',
  text: 'Save changes',
  box: { x: 10, y: 20, width: 120, height: 32 },
  components: [
    { name: 'SaveButton', source: { file: 'src/SaveButton.tsx', line: 12, column: 4 } },
    { name: 'Toolbar', source: null }
  ],
  source: { file: 'src/SaveButton.tsx', line: 14, column: null }
}

describe('decodePickedElementPayload', () => {
  it('accepts a well-formed element and returns only the known fields', () => {
    expect(decodePickedElementPayload({ ...ELEMENT, extra: 'dropped' })).toEqual(ELEMENT)
  })

  it('accepts an element without role, name, React components or source', () => {
    const plain = { ...ELEMENT, role: null, name: null, components: [], source: null }
    expect(decodePickedElementPayload(plain)).toEqual(plain)
  })

  it('refuses values over the caps', () => {
    const long = (length: number): string => 'a'.repeat(length)
    expect(
      decodePickedElementPayload({ ...ELEMENT, selector: long(PICK_LIMITS.selector + 1) })
    ).toBeNull()
    expect(decodePickedElementPayload({ ...ELEMENT, text: long(PICK_LIMITS.text + 1) })).toBeNull()
    expect(decodePickedElementPayload({ ...ELEMENT, name: long(PICK_LIMITS.name + 1) })).toBeNull()
    const components = Array.from({ length: PICK_LIMITS.components + 1 }, () => ({
      name: 'A',
      source: null
    }))
    expect(decodePickedElementPayload({ ...ELEMENT, components })).toBeNull()
    expect(
      decodePickedElementPayload({
        ...ELEMENT,
        components: [{ name: long(PICK_LIMITS.componentName + 1), source: null }]
      })
    ).toBeNull()
    expect(
      decodePickedElementPayload({
        ...ELEMENT,
        source: { file: long(PICK_LIMITS.file + 1), line: 1, column: null }
      })
    ).toBeNull()
  })

  it('refuses malformed fields', () => {
    expect(decodePickedElementPayload(null)).toBeNull()
    expect(decodePickedElementPayload({ ...ELEMENT, selector: '' })).toBeNull()
    expect(decodePickedElementPayload({ ...ELEMENT, tag: 'button onclick=x' })).toBeNull()
    expect(
      decodePickedElementPayload({ ...ELEMENT, box: { x: 1, y: 2, width: -1, height: 3 } })
    ).toBeNull()
    expect(
      decodePickedElementPayload({ ...ELEMENT, box: { x: Number.NaN, y: 2, width: 1, height: 3 } })
    ).toBeNull()
    expect(decodePickedElementPayload({ ...ELEMENT, components: 'App' })).toBeNull()
    expect(
      decodePickedElementPayload({ ...ELEMENT, source: { file: 'a.tsx', line: 0, column: null } })
    ).toBeNull()
    expect(
      decodePickedElementPayload({ ...ELEMENT, source: { file: 'a.tsx', line: 1.5, column: null } })
    ).toBeNull()
  })
})

describe('decodePickerMessage', () => {
  const nonce = 'n'.repeat(32)

  it('accepts a picked element, a cancel and the ready signal carrying the nonce', () => {
    expect(
      decodePickerMessage(
        { source: 'dbrowser-picker', nonce, kind: 'picked', element: ELEMENT },
        nonce
      )
    ).toEqual({ kind: 'picked', element: ELEMENT })
    expect(
      decodePickerMessage({ source: 'dbrowser-picker', nonce, kind: 'cancelled' }, nonce)
    ).toEqual({
      kind: 'cancelled'
    })
    expect(decodePickerMessage({ source: 'dbrowser-picker', nonce, kind: 'ready' }, nonce)).toEqual(
      {
        kind: 'ready'
      }
    )
  })

  it('refuses another nonce, another source or a bad element', () => {
    expect(
      decodePickerMessage({ source: 'dbrowser-picker', nonce: 'x', kind: 'cancelled' }, nonce)
    ).toBeNull()
    expect(decodePickerMessage({ source: 'page', nonce, kind: 'cancelled' }, nonce)).toBeNull()
    expect(
      decodePickerMessage({ source: 'dbrowser-picker', nonce, kind: 'picked', element: {} }, nonce)
    ).toBeNull()
    expect(decodePickerMessage('cancelled', nonce)).toBeNull()
  })
})

describe('guest pick messages', () => {
  it('decodes the start message and the guest results', () => {
    expect(decodeGuestPickStart({ activationId: ACTIVATION_ID })).toEqual({
      activationId: ACTIVATION_ID
    })
    expect(decodeGuestPickStart({ activationId: 'short' })).toBeNull()
    expect(decodeGuestPickMessage({ activationId: ACTIVATION_ID, kind: 'ready' })).toEqual({
      activationId: ACTIVATION_ID,
      kind: 'ready'
    })
    expect(
      decodeGuestPickMessage({ activationId: ACTIVATION_ID, kind: 'picked', element: ELEMENT })
    ).toEqual({ activationId: ACTIVATION_ID, kind: 'picked', element: ELEMENT })
    expect(decodeGuestPickMessage({ activationId: ACTIVATION_ID, kind: 'failed' })).toEqual({
      activationId: ACTIVATION_ID,
      kind: 'failed'
    })
    expect(decodeGuestPickMessage({ activationId: ACTIVATION_ID, kind: 'evaluate' })).toBeNull()
    expect(decodeGuestPickMessage({ activationId: ACTIVATION_ID, kind: 'picked' })).toBeNull()
  })
})

describe('decodePreviewPickEvent', () => {
  it('caps project ids like the preview contract', () => {
    expect(MAX_PICK_PROJECT_ID_LENGTH).toBe(MAX_PREVIEW_PROJECT_ID_LENGTH)
  })

  it('decodes the three statuses', () => {
    expect(decodePreviewPickEvent({ projectId: 'p', status: 'picking' })).toEqual({
      projectId: 'p',
      status: 'picking'
    })
    expect(
      decodePreviewPickEvent({
        projectId: 'p',
        status: 'picked',
        description: 'button',
        copied: true
      })
    ).toEqual({ projectId: 'p', status: 'picked', description: 'button', copied: true })
    expect(decodePreviewPickEvent({ projectId: 'p', status: 'cancelled', reason: null })).toEqual({
      projectId: 'p',
      status: 'cancelled',
      reason: null
    })
  })

  it('refuses malformed events', () => {
    expect(decodePreviewPickEvent({ projectId: '', status: 'picking' })).toBeNull()
    expect(decodePreviewPickEvent({ projectId: 'p', status: 'picked', copied: true })).toBeNull()
    expect(decodePreviewPickEvent({ projectId: 'p', status: 'done' })).toBeNull()
  })
})
