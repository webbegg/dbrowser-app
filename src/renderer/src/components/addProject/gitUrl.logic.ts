/**
 * View model for the add-project "Git URL" source in the command palette.
 * Step 1 turns the input into a clone URL field with a preview of the
 * normalized URL (never its credentials) and the folder git will create;
 * step 2 reuses the New project parent-folder browser, starting in
 * `~/projects/` (or `~/`): Enter browses, the primary modifier + Enter (or
 * "Clone here") clones into `<parent>/<repo>`. Backspace on an empty input
 * goes back a step. The React wiring lives in `CommandPalette.tsx`.
 *
 * The labels follow the upstream Git URL flow; dbrowser change: the
 * destination is picked as a parent folder (like New project) instead of an
 * editable `<base>/<repo>` path with the repository folder pinned.
 */
import type { FilesystemBrowseEntry } from '@shared/contracts'
import { parseCloneUrlInput } from '@shared/cloneUrlInput'
import { ensureBrowseDirectoryPath } from '@shared/projectPaths'
import {
  resolveLocalFolderKeyAction,
  type BrowseHighlightedRow,
  type LocalFolderKeyAction
} from './localFolderBrowse.logic'

export type GitUrlFlow =
  | { readonly step: 'url' }
  | {
      readonly step: 'destination'
      /** What was typed, restored when going back. */
      readonly input: string
      /** What git is given; may carry credentials. */
      readonly remoteUrl: string
      /** Credential-free; shown in the preview. */
      readonly displayUrl: string
      readonly directoryName: string
    }

export const GIT_URL_PLACEHOLDER = 'Enter Git clone URL'
export const GIT_URL_EMPTY_STATE = 'Enter a Git clone URL and press Enter to continue.'
export const GIT_URL_CLONE_LABEL = 'Clone here'

export function getGitUrlInputState(query: string): {
  readonly canContinue: boolean
  readonly isError: boolean
  readonly previewTitle: string
  readonly previewDescription: string
} {
  const parsed = parseCloneUrlInput(query)
  switch (parsed.kind) {
    case 'empty':
      return {
        canContinue: false,
        isError: false,
        previewTitle: 'Git URL',
        previewDescription: GIT_URL_EMPTY_STATE
      }
    case 'invalid':
      return {
        canContinue: false,
        isError: true,
        previewTitle: 'Git URL',
        previewDescription: parsed.error
      }
    case 'valid':
      return {
        canContinue: true,
        isError: false,
        previewTitle: parsed.displayUrl,
        previewDescription: `Clones into a folder named ${parsed.directoryName}`
      }
  }
}

/** The preview in the destination step: the folder cloned into in the parent being confirmed. */
export function getGitUrlDestinationPreview(input: {
  readonly flow: Extract<GitUrlFlow, { step: 'destination' }>
  readonly parentPath: string
}): { readonly previewTitle: string; readonly previewDescription: string } {
  return {
    previewTitle: input.flow.displayUrl,
    previewDescription: `Clones into ${ensureBrowseDirectoryPath(input.parentPath)}${input.flow.directoryName}`
  }
}

export interface GitUrlTransition {
  readonly flow: GitUrlFlow
  readonly query: string
}

/** URL step → destination step, browsing `parentQuery`; `null` without a valid URL. */
export function continueGitUrl(
  flow: GitUrlFlow,
  query: string,
  parentQuery: string
): GitUrlTransition | null {
  if (flow.step !== 'url') return null
  const parsed = parseCloneUrlInput(query)
  if (parsed.kind !== 'valid') return null
  return {
    flow: {
      step: 'destination',
      input: query.trim(),
      remoteUrl: parsed.remoteUrl,
      displayUrl: parsed.displayUrl,
      directoryName: parsed.directoryName
    },
    query: parentQuery
  }
}

/** Destination step → URL step, with the typed URL back in the input. */
export function backFromGitUrlDestination(
  flow: Extract<GitUrlFlow, { step: 'destination' }>
): GitUrlTransition {
  return { flow: { step: 'url' }, query: flow.input }
}

export type GitUrlKeyAction =
  | { readonly kind: 'none' }
  /** URL step: go to the destination step. */
  | { readonly kind: 'continue' }
  /** URL step: leave the flow (back to Sources). */
  | { readonly kind: 'exit' }
  /** Destination step: back to the URL step. */
  | { readonly kind: 'back' }
  | { readonly kind: 'clone'; readonly parentPath: string }
  | Extract<LocalFolderKeyAction, { kind: 'open' | 'up' }>

/**
 * The Git URL keys. `null` means the palette handles the key as usual;
 * `none` means it is consumed without an action.
 */
export function resolveGitUrlKeyAction(input: {
  readonly flow: GitUrlFlow
  readonly key: string
  /** Cmd on macOS, Ctrl elsewhere. */
  readonly primaryModifier: boolean
  /** Any other modifier (Shift, Alt, or the non-primary Cmd/Ctrl). */
  readonly otherModifier: boolean
  readonly query: string
  readonly canSubmitBrowsePath: boolean
  readonly highlightedRow: BrowseHighlightedRow
  readonly exactEntry: FilesystemBrowseEntry | null
  readonly typedPath: string
}): GitUrlKeyAction | null {
  if (input.key === 'Backspace') {
    if (input.query !== '') return null
    return input.flow.step === 'url' ? { kind: 'exit' } : { kind: 'back' }
  }
  if (input.flow.step === 'url') {
    if (input.key !== 'Enter') return null
    if (input.otherModifier) return { kind: 'none' }
    return getGitUrlInputState(input.query).canContinue ? { kind: 'continue' } : { kind: 'none' }
  }
  const action = resolveLocalFolderKeyAction(input)
  if (action?.kind === 'add') return { kind: 'clone', parentPath: action.path }
  return action
}
