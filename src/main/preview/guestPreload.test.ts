import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { resolveGuestPreload } from './guestPreload'

describe('resolveGuestPreload', () => {
  it('resolves out/preload/guest.js next to the main bundle', () => {
    const exists = vi.fn(() => true)
    expect(resolveGuestPreload('/app/out/main', exists)).toBe(join('/app/out/preload/guest.js'))
    expect(exists).toHaveBeenCalledWith(join('/app/out/preload/guest.js'))
  })

  it('answers null and warns when the build did not emit it', () => {
    const warn = vi.fn()
    expect(resolveGuestPreload('/app/out/main', () => false, warn)).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
  })
})
