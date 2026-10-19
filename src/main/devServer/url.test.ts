import { describe, expect, it } from 'vitest'
import { isAllowedFrameNavigation, isLoopbackUrl, parseDevUrl, stripAnsi } from './url'

const ESC = '\u001b'

describe('stripAnsi', () => {
  it('removes color codes from a Vite banner line', () => {
    const line = `  ${ESC}[32m➜${ESC}[39m  ${ESC}[1mLocal${ESC}[22m:   ${ESC}[36mhttp://localhost:${ESC}[1m5173${ESC}[22m/${ESC}[39m`
    expect(stripAnsi(line)).toBe('  ➜  Local:   http://localhost:5173/')
  })

  it('leaves plain text untouched', () => {
    expect(stripAnsi('plain text')).toBe('plain text')
  })
})

describe('parseDevUrl', () => {
  it('extracts the Local url on the default port', () => {
    expect(parseDevUrl('  ➜  Local:   http://localhost:5173/')).toBe('http://localhost:5173/')
  })

  it('uses the printed fallback port', () => {
    expect(parseDevUrl('  ➜  Local:   http://localhost:5174/')).toBe('http://localhost:5174/')
  })

  it('ignores the Network line', () => {
    expect(parseDevUrl('  ➜  Network: http://192.168.1.5:5173/')).toBeNull()
  })

  it('handles ANSI-wrapped lines', () => {
    const line = `  ${ESC}[32m➜${ESC}[39m  ${ESC}[1mLocal${ESC}[22m:   ${ESC}[36mhttp://localhost:${ESC}[1m5173${ESC}[22m/${ESC}[39m`
    expect(parseDevUrl(line)).toBe('http://localhost:5173/')
  })

  it('extracts an https Local url', () => {
    expect(parseDevUrl('  ➜  Local:   https://localhost:5173/')).toBe('https://localhost:5173/')
  })

  it('returns null when there is no match', () => {
    expect(parseDevUrl('VITE v7.3.0  ready in 312 ms')).toBeNull()
  })
})

describe('isLoopbackUrl', () => {
  it.each([
    'http://localhost:5173/',
    'http://127.0.0.1:5173/',
    'http://[::1]:5173/',
    'http://localhost:5173/about?x=1',
    'https://localhost:5173/',
    'https://127.0.0.1:5173/'
  ])('accepts %s', (url) => {
    expect(isLoopbackUrl(url)).toBe(true)
  })

  it.each([
    'http://192.168.1.5:5173/',
    'http://0.0.0.0:5173/',
    'http://localhost.evil.com:5173/',
    'http://127.0.0.1@evil.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ws://localhost:5173/',
    'https://user:pass@localhost:5173/',
    'not a url',
    ''
  ])('rejects %s', (url) => {
    expect(isLoopbackUrl(url)).toBe(false)
  })
})

describe('isAllowedFrameNavigation', () => {
  const ORIGIN = 'http://localhost:5173'

  it('allows a loopback URL on the exact allowed origin', () => {
    expect(isAllowedFrameNavigation('http://localhost:5173/embed?a=1#x', ORIGIN)).toBe(true)
  })

  it('blocks other origins, ports, schemes and hosts', () => {
    expect(isAllowedFrameNavigation('https://example.com/', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('http://localhost:3000/', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('https://localhost:5173/', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('http://127.0.0.1:5173/', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('http://localhost.evil.com:5173/', ORIGIN)).toBe(false)
  })

  it('blocks credentials, non-http schemes and unparsable input', () => {
    expect(isAllowedFrameNavigation('http://user@localhost:5173/', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('javascript:alert(1)', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('data:text/html,hi', ORIGIN)).toBe(false)
    expect(isAllowedFrameNavigation('not a url', ORIGIN)).toBe(false)
  })

  it('blocks everything when the allowed origin itself is not loopback', () => {
    expect(isAllowedFrameNavigation('http://example.com/', 'http://example.com')).toBe(false)
  })
})
