// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { isPreviewCommand, previewFocusProjectId } from './GlobalShortcuts.logic'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('previewFocusProjectId', () => {
  it('names the project whose browser chrome or page has focus', () => {
    document.body.innerHTML = `
      <div data-preview-chrome="project-1"><input aria-label="Address" /><button>Back</button></div>
      <div data-browser-webview="project-2"><webview></webview></div>
      <button id="elsewhere">Elsewhere</button>
    `
    expect(previewFocusProjectId(document.querySelector('input'))).toBe('project-1')
    expect(previewFocusProjectId(document.querySelector('button'))).toBe('project-1')
    expect(previewFocusProjectId(document.querySelector('webview'))).toBe('project-2')
    expect(previewFocusProjectId(document.querySelector('#elsewhere'))).toBeNull()
    expect(previewFocusProjectId(document.body)).toBeNull()
    expect(previewFocusProjectId(null)).toBeNull()
  })

  it('ignores detached elements and empty project ids', () => {
    const detached = document.createElement('div')
    detached.dataset.previewChrome = 'project-1'
    expect(previewFocusProjectId(detached)).toBeNull()
    document.body.innerHTML = '<div data-preview-chrome=""><input /></div>'
    expect(previewFocusProjectId(document.querySelector('input'))).toBeNull()
  })
})

describe('isPreviewCommand', () => {
  it('tells the browser commands from the app commands', () => {
    expect(isPreviewCommand('preview.refresh')).toBe(true)
    expect(isPreviewCommand('preview.devtools')).toBe(true)
    expect(isPreviewCommand('sidebar.toggle')).toBe(false)
    expect(isPreviewCommand(null)).toBe(false)
  })
})
