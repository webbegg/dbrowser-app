// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'
import {
  clampSidebarWidth,
  resolveInitialSidebarWidth,
  resolveSidebarMaximumWidth,
  resolveSidebarMinimumWidth,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_STORAGE_KEY
} from './sidebarWidth'

describe('resolveSidebarMinimumWidth', () => {
  it('keeps the default minimum when the brand fits', () => {
    expect(resolveSidebarMinimumWidth(0)).toBe(SIDEBAR_MIN_WIDTH)
    expect(resolveSidebarMinimumWidth(194)).toBe(SIDEBAR_MIN_WIDTH)
  })

  it('grows to a brand wider than the default, rounding up', () => {
    expect(resolveSidebarMinimumWidth(237.2)).toBe(238)
  })
})

describe('resolveSidebarMaximumWidth', () => {
  it('never drops below a raised minimum on a narrow viewport', () => {
    expect(resolveSidebarMaximumWidth(800, 238)).toBe(238)
    expect(resolveSidebarMaximumWidth(1200, 238)).toBe(560)
  })
})

describe('clampSidebarWidth', () => {
  it('widens a stored width below a raised minimum', () => {
    expect(clampSidebarWidth(208, 238, 560)).toBe(238)
  })

  it('keeps widths inside the range and caps wide ones', () => {
    expect(clampSidebarWidth(300, 238, 560)).toBe(300)
    expect(clampSidebarWidth(900, 238, 560)).toBe(560)
  })
})

describe('resolveInitialSidebarWidth', () => {
  it('uses the default width without a stored one, capped by the viewport', () => {
    expect(resolveInitialSidebarWidth(null, 1400)).toBe(256)
    expect(resolveInitialSidebarWidth(null, 840)).toBe(SIDEBAR_MIN_WIDTH)
  })

  it('raises a stored width below the minimum', () => {
    expect(resolveInitialSidebarWidth(100, 1400)).toBe(SIDEBAR_MIN_WIDTH)
  })

  it('stores the width under a dbrowser key', () => {
    expect(SIDEBAR_WIDTH_STORAGE_KEY).toBe('dbrowser:sidebar-width')
  })
})
