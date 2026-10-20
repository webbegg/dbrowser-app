// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Pure helpers behind `GlobalShortcuts`: which project's browser owns the
 * keyboard (the `previewFocus` context), and which commands are the
 * browser's own.
 *
 * Upstream: `isPreviewFocused` of t3code (`apps/web/src/lib/previewFocus.ts`),
 * answering the project instead of a boolean: the browser's chrome sits in
 * the project page's titlebar (`data-preview-chrome`) and its `<webview>` in
 * the browser host (`data-browser-webview`).
 */
import type { KeybindingCommand } from '@shared/keybindings'

export type PreviewCommand = Extract<KeybindingCommand, `preview.${string}`>

export function isPreviewCommand(command: KeybindingCommand | null): command is PreviewCommand {
  return command !== null && command.startsWith('preview.')
}

/**
 * The project whose browser has the keyboard when `element` is focused: its
 * URL bar or navigation buttons, or its `<webview>` (focused while its page
 * has the keyboard). `null` anywhere else.
 */
export function previewFocusProjectId(element: Element | null): string | null {
  if (!element || !element.isConnected) return null
  const owner = element.closest<HTMLElement>('[data-preview-chrome], [data-browser-webview]')
  if (!owner) return null
  const projectId = owner.dataset.previewChrome ?? owner.dataset.browserWebview ?? ''
  return projectId.length > 0 ? projectId : null
}
