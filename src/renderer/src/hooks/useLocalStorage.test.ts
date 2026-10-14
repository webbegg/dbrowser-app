// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import {
  getLocalStorageItem,
  isFiniteNumber,
  LocalStorageOperationError,
  removeLocalStorageItem,
  setLocalStorageItem
} from './useLocalStorage'

afterEach(() => {
  window.localStorage.clear()
})

describe('guarded localStorage items', () => {
  it('round trips a value through JSON', () => {
    setLocalStorageItem('dbrowser:test-width', 320, isFiniteNumber)
    expect(window.localStorage.getItem('dbrowser:test-width')).toBe('320')
    expect(getLocalStorageItem('dbrowser:test-width', isFiniteNumber)).toBe(320)
  })

  it('returns null for a missing key and after removal', () => {
    expect(getLocalStorageItem('dbrowser:missing', isFiniteNumber)).toBeNull()
    setLocalStorageItem('dbrowser:test-width', 1, isFiniteNumber)
    removeLocalStorageItem('dbrowser:test-width')
    expect(getLocalStorageItem('dbrowser:test-width', isFiniteNumber)).toBeNull()
  })

  it('reports a decode error when the stored value fails the guard', () => {
    window.localStorage.setItem('dbrowser:test-width', '"wide"')
    expect(() => getLocalStorageItem('dbrowser:test-width', isFiniteNumber)).toThrow(
      LocalStorageOperationError
    )
    window.localStorage.setItem('dbrowser:test-width', '{not json')
    expect(() => getLocalStorageItem('dbrowser:test-width', isFiniteNumber)).toThrowError(
      /Failed to decode local storage item dbrowser:test-width/
    )
  })

  it('refuses to encode a value that fails the guard', () => {
    expect(() => setLocalStorageItem('dbrowser:test-width', Number.NaN, isFiniteNumber)).toThrow(
      LocalStorageOperationError
    )
    expect(window.localStorage.getItem('dbrowser:test-width')).toBeNull()
  })
})
