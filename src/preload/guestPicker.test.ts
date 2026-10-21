// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { PICK_LIMITS, decodePickedElementPayload } from '@shared/contracts/pick'
import {
  buildSelector,
  clipText,
  cssEscape,
  describeElement,
  pickerScript,
  reactComponents
} from './guestPicker'

afterEach(() => {
  document.body.innerHTML = ''
})

function only(selector: string): Element[] {
  return Array.from(document.querySelectorAll(selector))
}

describe('cssEscape', () => {
  it('escapes identifiers like CSS.escape', () => {
    expect(cssEscape('save')).toBe('save')
    expect(cssEscape('1st')).toBe('\\31 st')
    expect(cssEscape('-1')).toBe('-\\31 ')
    expect(cssEscape('-')).toBe('\\-')
    expect(cssEscape('a.b:c')).toBe('a\\.b\\:c')
    expect(cssEscape('é_ok-1')).toBe('é_ok-1')
  })
})

describe('buildSelector', () => {
  it('uses a unique id', () => {
    document.body.innerHTML = '<main><button id="save">Save</button></main>'
    const button = document.getElementById('save')!
    expect(buildSelector(button, PICK_LIMITS.selector)).toBe('#save')
  })

  it('escapes ids that are not identifiers', () => {
    document.body.innerHTML = '<p id="1:a">x</p>'
    const selector = buildSelector(document.querySelector('p')!, PICK_LIMITS.selector)
    expect(only(selector)).toEqual([document.querySelector('p')])
  })

  it('uses a unique test id when the id is missing or shared', () => {
    document.body.innerHTML =
      '<div id="dup"></div><button id="dup" data-testid="save-button">Save</button>'
    const button = document.querySelector('button')!
    expect(buildSelector(button, PICK_LIMITS.selector)).toBe('[data-testid="save-button"]')
  })

  it('builds the shortest unique path with nth-of-type where siblings share a tag', () => {
    document.body.innerHTML =
      '<section id="list"><ul><li>a</li><li><span>b</span></li><li>c</li></ul></section>'
    const target = document.querySelectorAll('li')[1]
    const selector = buildSelector(target, PICK_LIMITS.selector)
    expect(only(selector)).toEqual([target])
    expect(selector).toContain('li:nth-of-type(2)')
  })

  it('anchors the path on the nearest ancestor with a unique id', () => {
    document.body.innerHTML =
      '<div id="a"><div><span>x</span></div></div><div id="b"><div><span>y</span></div></div>'
    const target = document.querySelector('#b span')!
    const selector = buildSelector(target, PICK_LIMITS.selector)
    expect(only(selector)).toEqual([target])
    expect(selector.startsWith('#b')).toBe(true)
  })

  it('stays within the length cap', () => {
    let html = ''
    for (let depth = 0; depth < 60; depth++) html += '<div><div></div>'
    html += '<b>deep</b>'
    for (let depth = 0; depth < 60; depth++) html += '</div>'
    document.body.innerHTML = html
    const selector = buildSelector(document.querySelector('b')!, 120)
    expect(selector.length).toBeLessThanOrEqual(120)
    expect(selector.length).toBeGreaterThan(0)
  })
})

/** A fake React fiber chain: host fiber → components (nearest first). */
function attachFiber(node: Element, fiber: Record<string, unknown>): void {
  ;(node as unknown as Record<string, unknown>)['__reactFiber$abc123'] = fiber
}

describe('reactComponents', () => {
  it('walks .return to function, class, forwardRef and memo components', () => {
    function SaveButton(): null {
      return null
    }
    class Toolbar {}
    const forwardRef = {
      $$typeof: Symbol.for('react.forward_ref'),
      render: function Field(): null {
        return null
      }
    }
    const memo = { $$typeof: Symbol.for('react.memo'), type: { displayName: 'Panel' } }
    function App(): null {
      return null
    }
    document.body.innerHTML = '<button>Save</button>'
    const button = document.querySelector('button')!
    attachFiber(button, {
      type: 'button',
      _debugSource: { fileName: 'src/SaveButton.tsx', lineNumber: 14, columnNumber: 6 },
      return: {
        type: SaveButton,
        _debugSource: { fileName: 'src/Toolbar.tsx', lineNumber: 3 },
        return: {
          type: 'div',
          return: {
            type: Toolbar,
            return: {
              type: forwardRef,
              return: { type: memo, return: { type: App, return: null } }
            }
          }
        }
      }
    })
    expect(reactComponents(button, 5)).toEqual({
      components: [
        { name: 'SaveButton', source: { file: 'src/Toolbar.tsx', line: 3, column: null } },
        { name: 'Toolbar', source: null },
        { name: 'Field', source: null },
        { name: 'Panel', source: null },
        { name: 'App', source: null }
      ],
      source: { file: 'src/SaveButton.tsx', line: 14, column: 6 }
    })
  })

  it('stops at the limit and survives cycles and throwing getters', () => {
    document.body.innerHTML = '<i></i>'
    const node = document.querySelector('i')!
    const loop: Record<string, unknown> = {
      type: function Loop(): null {
        return null
      }
    }
    loop.return = loop
    attachFiber(node, loop)
    expect(reactComponents(node, 3).components).toHaveLength(3)
    const hostile = {
      get type(): never {
        throw new Error('nope')
      },
      return: null
    }
    attachFiber(node, hostile)
    expect(reactComponents(node, 3)).toEqual({ components: [], source: null })
  })

  it('returns nothing without React', () => {
    document.body.innerHTML = '<p>x</p>'
    expect(reactComponents(document.querySelector('p')!, 5)).toEqual({
      components: [],
      source: null
    })
  })
})

describe('describeElement', () => {
  it('reads tag, role, name, text and box into a payload main accepts', () => {
    document.body.innerHTML =
      '<button id="save" aria-label="Save the file">  Save\n  changes </button>'
    const button = document.querySelector('button')!
    const payload = describeElement(button, PICK_LIMITS)
    expect(payload).toMatchObject({
      selector: '#save',
      tag: 'button',
      role: 'button',
      name: 'Save the file',
      text: 'Save changes',
      components: [],
      source: null
    })
    expect(decodePickedElementPayload(payload)).toEqual(payload)
  })

  it('caps long text and names', () => {
    const long = 'word '.repeat(500)
    document.body.innerHTML = `<a href="/x" title="${long}">${long}</a>`
    const payload = describeElement(document.querySelector('a')!, PICK_LIMITS)
    expect(payload.role).toBe('link')
    expect(payload.text.length).toBeLessThanOrEqual(PICK_LIMITS.text)
    expect(payload.name!.length).toBeLessThanOrEqual(PICK_LIMITS.name)
    expect(decodePickedElementPayload(payload)).not.toBeNull()
  })
})

describe('clipText', () => {
  it('collapses whitespace and cuts with an ellipsis', () => {
    expect(clipText('  a \n\t b  ', 10)).toBe('a b')
    expect(clipText('abcdefghij', 5)).toBe('abcd…')
  })
})

describe('pickerScript', () => {
  it('is a self-contained script that parses', () => {
    const script = pickerScript('n'.repeat(32))
    expect(() => new Function(script)).not.toThrow()
    expect(script).toContain(JSON.stringify('n'.repeat(32)))
    expect(script).not.toMatch(/\brequire\(|\bimport\b/)
  })
})
