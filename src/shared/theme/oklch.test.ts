import { describe, expect, it } from 'vitest'

import { oklchToHex, parseOklch } from './oklch'

describe('parseOklch', () => {
  it('reads unitless and percentage lightness with optional degree hue', () => {
    expect(parseOklch('oklch(0.22813 0.020366 307.469)')).toEqual({
      l: 0.22813,
      c: 0.020366,
      h: 307.469
    })
    expect(parseOklch('oklch(14.5% 0 0)')).toEqual({ l: 0.145, c: 0, h: 0 })
    expect(parseOklch('oklch(0.5 0.1 120deg)')).toEqual({ l: 0.5, c: 0.1, h: 120 })
  })

  it('rejects values that are not a plain oklch() literal', () => {
    expect(parseOklch('#ffffff')).toBeNull()
    expect(parseOklch('oklch(var(--x) 0 0)')).toBeNull()
    expect(parseOklch('oklch(0.5 0.1)')).toBeNull()
  })
})

describe('oklchToHex', () => {
  it.each([
    ['oklch(1 0 0)', '#ffffff'],
    ['oklch(0 0 0)', '#000000'],
    // Tailwind v4 neutral-950, the stock dark background (#0a0a0a).
    ['oklch(14.5% 0 0)', '#0a0a0a'],
    // The sRGB primaries expressed in OKLCH.
    ['oklch(0.627955 0.257683 29.2338)', '#ff0000'],
    ['oklch(0.519752 0.176858 142.495)', '#008000']
  ])('converts %s to %s', (value, hex) => {
    expect(oklchToHex(value)).toBe(hex)
  })

  it('clamps out-of-gamut channels instead of producing invalid hex', () => {
    expect(oklchToHex('oklch(0.7 0.4 150)')).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('returns null for unparseable input', () => {
    expect(oklchToHex('not a color')).toBeNull()
  })
})
