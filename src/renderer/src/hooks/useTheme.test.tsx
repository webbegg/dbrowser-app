// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ThemeApi = ReturnType<typeof import('./useTheme').useTheme>

let root: Root
let container: HTMLDivElement
let latest: ThemeApi | null = null

async function renderHook(systemDark = false): Promise<void> {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: systemDark,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  )
  const { useTheme } = await import('./useTheme')
  function Probe(): null {
    latest = useTheme()
    return null
  }
  await act(async () => root.render(<Probe />))
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.localStorage.clear()
  document.documentElement.className = ''
  delete document.documentElement.dataset.themeId
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  latest = null
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'desktopBridge')
})

describe('useTheme', () => {
  it('starts on the plum palette in dark mode when nothing is stored', async () => {
    await renderHook()
    expect(latest?.theme).toBe('plum')
    expect(latest?.appearanceMode).toBe('dark')
    expect(latest?.resolvedTheme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.dataset.themeId).toBe('plum')
  })

  it('persists the appearance mode and follows the OS in system mode', async () => {
    await renderHook(false)
    await act(async () => {
      latest?.setAppearanceMode('system')
    })
    expect(window.localStorage.getItem('dbrowser:theme-appearance-mode')).toBe('system')
    expect(latest?.resolvedTheme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('persists the theme id and applies its palette', async () => {
    await renderHook()
    await act(async () => {
      latest?.setTheme('ocean')
    })
    expect(window.localStorage.getItem('dbrowser:theme')).toBe('ocean')
    expect(document.documentElement.dataset.themeId).toBe('ocean')
  })

  it('replaces the pre-paint inline text color when the appearance changes', async () => {
    await renderHook()
    document.documentElement.style.color = 'rgb(1, 2, 3)'
    await act(async () => {
      latest?.setAppearanceMode('light')
    })
    expect(document.documentElement.style.color).not.toBe('rgb(1, 2, 3)')
  })

  it('syncs the appearance mode to the native shell through the desktop bridge', async () => {
    const setThemeSource = vi.fn().mockResolvedValue(undefined)
    Object.assign(window, { desktopBridge: { setThemeSource } })
    await renderHook()
    expect(setThemeSource).toHaveBeenLastCalledWith('dark')
    await act(async () => {
      latest?.setAppearanceMode('light')
    })
    expect(setThemeSource).toHaveBeenLastCalledWith('light')
  })
})
