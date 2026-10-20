// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ZoomIndicator } from './ZoomIndicator'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

function render(zoomFactor: number, onReset = vi.fn()): void {
  act(() => root.render(<ZoomIndicator zoomFactor={zoomFactor} onReset={onReset} />))
}

function pill(): HTMLButtonElement {
  const button = container.querySelector('button')
  if (button === null) throw new Error('no pill')
  return button
}

describe('ZoomIndicator', () => {
  it('stays hidden on mount', () => {
    render(1)
    expect(pill().getAttribute('aria-hidden')).toBe('true')
  })

  it('shows the new zoom, then hides after a pause', () => {
    render(1)
    render(1.1)
    expect(pill().getAttribute('aria-hidden')).toBe('false')
    expect(pill().textContent).toBe('110%')

    act(() => vi.advanceTimersByTime(1500))
    expect(pill().getAttribute('aria-hidden')).toBe('true')
  })

  it('still hides when the zoom then moves by less than it shows', () => {
    render(1)
    render(1.1)
    render(1.1000001)

    act(() => vi.advanceTimersByTime(1500))
    expect(pill().getAttribute('aria-hidden')).toBe('true')
  })

  it('resets the zoom on click', () => {
    const onReset = vi.fn()
    render(1, onReset)
    render(1.25, onReset)

    act(() => pill().click())
    expect(onReset).toHaveBeenCalledTimes(1)
  })
})
