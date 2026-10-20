import { describe, expect, it } from 'vitest'

import { resolveAddressBarInput } from './addressBar.logic'

describe('resolveAddressBarInput', () => {
  it('adds http:// to loopback hosts and https:// to other hosts', () => {
    expect(resolveAddressBarInput('localhost:3000')).toBe('http://localhost:3000/')
    expect(resolveAddressBarInput('  localhost  ')).toBe('http://localhost/')
    expect(resolveAddressBarInput('127.0.0.1:5173/about')).toBe('http://127.0.0.1:5173/about')
    expect(resolveAddressBarInput('[::1]:8080')).toBe('http://[::1]:8080/')
    expect(resolveAddressBarInput('example.com')).toBe('https://example.com/')
    expect(resolveAddressBarInput('devbox:8080')).toBe('https://devbox:8080/')
  })

  it('keeps explicit http and https URLs', () => {
    expect(resolveAddressBarInput('http://example.com/a?b=1')).toBe('http://example.com/a?b=1')
    expect(resolveAddressBarInput('https://localhost:5173')).toBe('https://localhost:5173/')
  })

  it('searches for text that is not an address', () => {
    expect(resolveAddressBarInput('vite config docs')).toBe(
      'https://duckduckgo.com/?q=vite%20config%20docs'
    )
    expect(resolveAddressBarInput('hello')).toBe('https://duckduckgo.com/?q=hello')
  })

  it('refuses empty input and other schemes', () => {
    expect(resolveAddressBarInput('')).toBeNull()
    expect(resolveAddressBarInput('   ')).toBeNull()
    expect(resolveAddressBarInput('file:///etc/passwd')).toBeNull()
    expect(resolveAddressBarInput('javascript:alert(1)')).toBeNull()
    expect(resolveAddressBarInput('mailto:someone@example.com')).toBeNull()
    expect(resolveAddressBarInput('data:text/html,hi')).toBeNull()
    expect(resolveAddressBarInput('ftp://example.com')).toBeNull()
  })
})
