// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import { resolveSidebarState } from './sidebarState'

describe('responsive sidebar state', () => {
  it('uses mobile sheet visibility for the shared responsive state', () => {
    expect(resolveSidebarState({ isMobile: true, open: true, openMobile: false })).toBe('collapsed')
    expect(resolveSidebarState({ isMobile: true, open: false, openMobile: true })).toBe('expanded')
    expect(resolveSidebarState({ isMobile: false, open: true, openMobile: false })).toBe('expanded')
  })
})
