import { describe, expect, it } from 'vitest'

import {
  HIDDEN_WEBVIEW_OFFSET,
  hostedWebviewStyle,
  sameSurfaceRect,
  surfaceRectOf
} from './hostedWebviewStyle.logic'

describe('surfaceRectOf', () => {
  it('rounds a measured rect and keeps at least one pixel', () => {
    expect(surfaceRectOf({ x: 10.4, y: 52.6, width: 800.5, height: 0.2 })).toEqual({
      x: 10,
      y: 53,
      width: 801,
      height: 1
    })
  })

  it('compares rects by value', () => {
    const rect = { x: 1, y: 2, width: 3, height: 4 }
    expect(sameSurfaceRect(rect, { ...rect })).toBe(true)
    expect(sameSurfaceRect(rect, { ...rect, width: 5 })).toBe(false)
    expect(sameSurfaceRect(null, rect)).toBe(false)
  })
})

describe('hostedWebviewStyle', () => {
  const rect = { x: 240, y: 92, width: 900, height: 600 }

  it('covers the slot while it is shown', () => {
    expect(hostedWebviewStyle({ rect, visible: true, keepPaintable: false })).toEqual({
      left: 240,
      top: 92,
      width: 900,
      height: 600,
      zIndex: 30,
      pointerEvents: 'auto',
      visibility: 'visible'
    })
  })

  it('moves a hidden guest off-screen at its last size, without unmounting it', () => {
    expect(hostedWebviewStyle({ rect, visible: false, keepPaintable: false })).toEqual({
      left: HIDDEN_WEBVIEW_OFFSET,
      top: HIDDEN_WEBVIEW_OFFSET,
      width: 900,
      height: 600,
      zIndex: -1,
      pointerEvents: 'none',
      visibility: 'hidden'
    })
  })

  it('keeps a hidden guest paintable where Electron would blank it, and sizes a never-shown one', () => {
    expect(hostedWebviewStyle({ rect: null, visible: true, keepPaintable: true })).toEqual({
      left: HIDDEN_WEBVIEW_OFFSET,
      top: HIDDEN_WEBVIEW_OFFSET,
      width: 1280,
      height: 800,
      zIndex: -1,
      pointerEvents: 'none',
      visibility: 'visible'
    })
  })
})
