// Checks that the BUILT guest preload (`out/preload/guest.js`, from
// `electron-vite build`) still produces a working element picker. The picker
// is serialized with `Function.prototype.toString` (`src/preload/guestPicker.ts`),
// so a bundler or minifier change that renames or splits its functions would
// only break at runtime, in a page; the unit tests run the sources, and the
// pick smoke bundles its own copy with Vite.
//
// The file runs here as Electron would load it, a CommonJS script whose only
// import is `electron`, inside a jsdom window with a stand-in `ipcRenderer`
// and `webFrame` (`executeJavaScript` evaluates in the same window). The
// check starts a pick, expects `ready`, clicks a button and expects a
// `picked` result whose selector finds it, then starts again and cancels.
//
// `pnpm build` runs it after the build (`pnpm check:guest-preload` runs it
// alone; a path argument checks another file). Exits non-zero on a failure.
// No display needed.
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript, run by Node without a build */
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

const root = resolve(fileURLToPath(import.meta.url), '../../..')
const file = resolve(process.argv[2] ?? join(root, 'out/preload/guest.js'))
const START = 'dbrowser-guest:pick-start'
const CANCEL = 'dbrowser-guest:pick-cancel'
const RESULT = 'dbrowser-guest:pick-result'

let failures = 0
function check(label, ok, detail = '') {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === '' ? '' : ` — ${detail}`}`)
}

const code = await readFile(file, 'utf8').catch(() => null)
if (code === null) {
  console.error(`Missing ${file}; run \`pnpm build\` first.`)
  process.exit(1)
}

const dom = new JSDOM(
  '<!doctype html><body><main><button id="save" data-testid="save">Save</button></main></body>',
  { runScripts: 'outside-only', url: 'http://127.0.0.1:5173/' }
)
const { window } = dom
// jsdom's postMessage leaves `event.source` unset; the preload and the
// picker accept only messages from their own window, as in Chromium.
window.postMessage = (data) => {
  setTimeout(() =>
    window.dispatchEvent(new window.MessageEvent('message', { data, source: window }))
  )
}
const handlers = new Map()
const sent = []
const scriptErrors = []
const electron = {
  ipcRenderer: {
    on: (channel, handler) => handlers.set(channel, handler),
    send: (channel, message) => sent.push({ channel, message })
  },
  webFrame: {
    executeJavaScript: async (script) => {
      try {
        return window.eval(script)
      } catch (cause) {
        scriptErrors.push(String(cause))
        throw cause
      }
    }
  }
}
const required = []
const requireStub = (id) => {
  required.push(id)
  if (id !== 'electron') throw new Error(`The guest preload requires ${id}.`)
  return electron
}
const module = { exports: {} }
window.eval(`(function (require, module, exports) {\n${code}\n})`)(
  requireStub,
  module,
  module.exports
)
check(
  'the built preload requires only electron',
  required.every((id) => id === 'electron')
)
check('it listens for pick start and cancel', handlers.has(START) && handlers.has(CANCEL))

const settle = () => new Promise((done) => setTimeout(done, 20))
const results = () => sent.filter((item) => item.channel === RESULT).map((item) => item.message)
const activation = (char) => char.repeat(32)

handlers.get(START)?.({}, { activationId: activation('a') })
await settle()
check(
  'the injected picker runs and reports ready',
  results().some((message) => message.kind === 'ready' && message.activationId === activation('a')),
  scriptErrors.join(' | ') || JSON.stringify(results())
)

const button = window.document.getElementById('save')
// jsdom has no layout: point the picker at the button.
window.document.elementsFromPoint = () => [button]
button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }))
await settle()
const picked = results().find((message) => message.kind === 'picked')
check(
  'a click picks the element with a selector that finds it',
  picked !== undefined && window.document.querySelector(picked.element.selector) === button,
  JSON.stringify(picked ?? results())
)
check(
  'the picker removed its overlay',
  window.document.querySelector('dbrowser-element-picker') === null
)

handlers.get(START)?.({}, { activationId: activation('b') })
await settle()
handlers.get(CANCEL)?.({})
await settle()
check(
  'a cancel from main removes the picker',
  window.document.querySelector('dbrowser-element-picker') === null &&
    results().filter((message) => message.activationId === activation('b')).length === 1
)

window.close()
if (failures > 0) {
  console.error(`${failures} built guest preload check(s) failed.`)
  process.exit(1)
}
console.log('The built guest preload passed.')
