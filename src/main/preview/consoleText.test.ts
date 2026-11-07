import { describe, expect, it } from 'vitest'

import { cleanConsoleStyling } from './consoleText'

// Electron's `console-message` gives the format string and the arguments
// joined by spaces, unformatted (observed on Electron 44).
describe('cleanConsoleStyling', () => {
  it('leaves a message without %c untouched, even when it mentions CSS', () => {
    expect(cleanConsoleStyling('plain %s and %d str 7')).toBe('plain %s and %d str 7')
    expect(cleanConsoleStyling('set color: red; on the header')).toBe(
      'set color: red; on the header'
    )
  })

  it('drops the %c markers and their CSS arguments, keeping the other arguments', () => {
    expect(
      cleanConsoleStyling('%cStyled %cTwo color: red; font-weight: bold color: blue tail 42')
    ).toBe('Styled Two tail 42')
  })

  it('cleans a styled banner and keeps its multi-line text', () => {
    expect(
      cleanConsoleStyling(
        '%cElectron Security Warning (Insecure Content-Security-Policy) font-weight: bold; This renderer process\n  has no policy.'
      )
    ).toBe(
      'Electron Security Warning (Insecure Content-Security-Policy) This renderer process\n  has no policy.'
    )
  })

  it('removes multi-token values: up to a semicolon, or a run of lengths and colors', () => {
    expect(
      cleanConsoleStyling(
        '%c[app]%c ready background: linear-gradient(90deg, red, blue); padding: 2px 4px; border-radius: 3px color: #ff0 user=ana'
      )
    ).toBe('[app] ready user=ana')
    expect(cleanConsoleStyling('%cBig font-size: 2em padding: 4px 8px')).toBe('Big')
  })

  it('drops a bare %c that has no CSS argument', () => {
    expect(cleanConsoleStyling('100%c done')).toBe('100 done')
  })

  // A page controls these strings and the main process cleans them synchronously, so the
  // inputs that made the first version quadratic (seconds for 80k characters) must stay fast.
  it('cleans huge or crafted messages in linear time', () => {
    const crafted = [
      '%c' + ' '.repeat(200_000) + 'x',
      '%c' + 'color:a( '.repeat(50_000),
      '%c' + 'color: '.repeat(50_000),
      '%c' + 'padding: 1px '.repeat(50_000)
    ]
    for (const text of crafted) {
      const started = performance.now()
      cleanConsoleStyling(text)
      expect(performance.now() - started).toBeLessThan(250)
    }
  })

  it('cleans only the start of a huge message and keeps the rest as logged', () => {
    const tail = ' color: red;'.repeat(2_000)
    const cleaned = cleanConsoleStyling('%cHi color: red;' + 'x'.repeat(20_000) + tail)
    expect(cleaned.startsWith('Hi xxx')).toBe(true)
    expect(cleaned.endsWith(tail)).toBe(true)
  })
})
