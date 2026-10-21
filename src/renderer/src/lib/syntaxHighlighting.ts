// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Which Shiki engine highlights diffs. The workers use the Oniguruma WASM
 * engine: the JavaScript regex engine can backtrack catastrophically and hang
 * the thread it tokenizes on. A worker loaded from the app's own files runs
 * without the window's Content-Security-Policy, which has no
 * `'wasm-unsafe-eval'`, so WASM is only used there. The window itself, where
 * the viewer highlights while the pool starts or when it fails, keeps the
 * JavaScript engine. Upstream uses WASM in both places.
 */
import type { HighlighterTypes } from '@pierre/diffs'

/** The engine inside the diff workers. */
export const WORKER_HIGHLIGHTER: HighlighterTypes = 'shiki-wasm'

/** The engine in the window, which the CSP keeps from compiling WASM. */
export const WINDOW_HIGHLIGHTER: HighlighterTypes = 'shiki-js'
