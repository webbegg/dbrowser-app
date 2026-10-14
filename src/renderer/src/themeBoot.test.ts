// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BUILT_IN_THEMES, getThemeColorsForAppearance } from '@shared/theme/themePalettes'

// Vitest runs from the repository root.
const html = readFileSync(resolve(process.cwd(), 'src/renderer/index.html'), 'utf8')
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
const bootScript = inlineScripts[0] ?? ''

function runBootScript(storage: Record<string, string>, systemDark: boolean): HTMLElement {
  const root = document.documentElement
  root.className = ''
  root.removeAttribute('style')
  delete root.dataset.themeId
  window.localStorage.clear()
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value)
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: systemDark }))
  )
  new Function(bootScript)()
  return root
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pre-paint theme script', () => {
  it('is the only inline script and is allowed by its CSP hash', () => {
    expect(inlineScripts).toHaveLength(1)
    const hash = createHash('sha256').update(bootScript).digest('base64')
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''
    expect(csp).toContain(`script-src 'self' 'sha256-${hash}'`)
  })

  it('paints the plum palette in dark mode before anything is stored', () => {
    const root = runBootScript({}, false)
    expect(root.classList.contains('dark')).toBe(true)
    expect(root.dataset.themeId).toBe('plum')
    expect(root.style.getPropertyValue('--app-theme-canvas')).toBe(
      'oklch(0.22813 0.020366 307.469)'
    )
  })

  it('follows the stored theme and the OS appearance in system mode', () => {
    const root = runBootScript(
      { 'dbrowser:theme': 'grove', 'dbrowser:theme-appearance-mode': 'system' },
      false
    )
    expect(root.classList.contains('dark')).toBe(false)
    expect(root.dataset.themeId).toBe('grove')
  })

  it('ignores unknown stored values', () => {
    const root = runBootScript(
      { 'dbrowser:theme': 'nope', 'dbrowser:theme-appearance-mode': 'sepia' },
      false
    )
    expect(root.classList.contains('dark')).toBe(true)
    expect(root.dataset.themeId).toBe('plum')
  })

  it('carries the canvas, chrome and text of every built-in theme', () => {
    for (const theme of BUILT_IN_THEMES) {
      for (const appearance of ['light', 'dark'] as const) {
        const root = runBootScript(
          { 'dbrowser:theme': theme.id, 'dbrowser:theme-appearance-mode': appearance },
          false
        )
        const colors = getThemeColorsForAppearance(theme, appearance)
        expect(root.style.getPropertyValue('--app-theme-canvas')).toBe(colors?.canvas)
        expect(root.style.getPropertyValue('--app-theme-chrome')).toBe(colors?.chrome)
        expect(root.style.getPropertyValue('--app-theme-text')).toBe(colors?.text)
      }
    }
  })
})
