import { describe, expect, it } from 'vitest'

import { checkMcpRequest, tokensMatch } from './requestGuard'

const TOKEN = 'k'.repeat(43)
const PORT = 48123

function request(overrides: {
  headers?: Record<string, string | undefined>
  remoteAddress?: string
}): Parameters<typeof checkMcpRequest>[0] {
  return {
    headers: {
      host: `127.0.0.1:${PORT}`,
      authorization: `Bearer ${TOKEN}`,
      ...overrides.headers
    },
    remoteAddress: overrides.remoteAddress ?? '127.0.0.1'
  }
}

const expected = { port: PORT, token: TOKEN }

describe('checkMcpRequest', () => {
  it('accepts a loopback request with the token', () => {
    expect(checkMcpRequest(request({}), expected)).toBeNull()
    expect(
      checkMcpRequest(request({ headers: { host: `localhost:${PORT}` } }), expected)
    ).toBeNull()
    expect(checkMcpRequest(request({ remoteAddress: '::ffff:127.0.0.1' }), expected)).toBeNull()
  })

  it('accepts a loopback Origin', () => {
    expect(
      checkMcpRequest(request({ headers: { origin: 'http://localhost:5173' } }), expected)
    ).toBeNull()
  })

  it.each([
    ['a foreign Host', { host: 'attacker.example' }],
    ['a loopback Host on another port', { host: '127.0.0.1:1' }],
    ['a missing Host', { host: undefined }],
    ['a foreign Origin', { origin: 'https://attacker.example' }],
    ['a null Origin', { origin: 'null' }],
    ['a file Origin', { origin: 'file://' }]
  ])('refuses %s with 403', (_label, headers) => {
    expect(checkMcpRequest(request({ headers }), expected)?.status).toBe(403)
  })

  it('refuses a non-loopback peer with 403', () => {
    expect(checkMcpRequest(request({ remoteAddress: '192.168.1.2' }), expected)?.status).toBe(403)
  })

  it.each([
    ['no Authorization', undefined],
    ['a wrong token', `Bearer ${'x'.repeat(43)}`],
    ['a shorter token', `Bearer ${TOKEN.slice(1)}`],
    ['another scheme', `Basic ${TOKEN}`],
    ['an empty bearer', 'Bearer ']
  ])('refuses %s with 401', (_label, authorization) => {
    expect(checkMcpRequest(request({ headers: { authorization } }), expected)?.status).toBe(401)
  })

  it('checks Host before the token', () => {
    expect(
      checkMcpRequest(
        request({ headers: { host: 'attacker.example', authorization: undefined } }),
        expected
      )?.status
    ).toBe(403)
  })
})

describe('tokensMatch', () => {
  it('compares equal-length tokens and rejects different lengths', () => {
    expect(tokensMatch(TOKEN, TOKEN)).toBe(true)
    expect(tokensMatch(`${TOKEN}x`, TOKEN)).toBe(false)
    expect(tokensMatch('', TOKEN)).toBe(false)
  })
})
