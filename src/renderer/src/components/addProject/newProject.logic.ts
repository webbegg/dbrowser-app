/**
 * View model for the add-project "New project" source in the command
 * palette. Step 1 turns the input into a name field (with the folder-name
 * preview); step 2 reuses the Local folder browser to pick the parent folder,
 * starting in `~/projects/` (or `~/` when it does not exist). Enter browses
 * there and the primary modifier + Enter creates `<parent>/<slug>` (the main
 * process adds `-2`, `-3`, ... when taken). Backspace on an empty input goes
 * back a step. The React wiring lives in `CommandPalette.tsx`.
 */
import type { FilesystemBrowseEntry, NewProjectWarning } from '@shared/contracts'
import { newProjectFolderName } from '@shared/path'
import { ensureBrowseDirectoryPath } from '@shared/projectPaths'
import {
  resolveLocalFolderKeyAction,
  type BrowseHighlightedRow,
  type LocalFolderKeyAction
} from './localFolderBrowse.logic'

export type NewProjectFlow =
  { readonly step: 'name' } | { readonly step: 'location'; readonly name: string }

export const NEW_PROJECT_NAME_PLACEHOLDER = 'Project name'
/** Where the parent folder browser starts; `~/` when it does not exist. */
export const NEW_PROJECT_DEFAULT_PARENT_QUERY = '~/projects/'
export const NEW_PROJECT_FALLBACK_PARENT_QUERY = '~/'
export const NEW_PROJECT_CREATE_LABEL = 'Create project here'

export function getNewProjectNameState(query: string): {
  readonly name: string
  readonly canContinue: boolean
  readonly previewTitle: string
  readonly previewDescription: string
} {
  const name = query.trim()
  return name.length === 0
    ? {
        name,
        canContinue: false,
        previewTitle: 'New project',
        previewDescription: 'Name it, then pick the folder to create it in.'
      }
    : {
        name,
        canContinue: true,
        previewTitle: name,
        previewDescription: `Creates a folder named ${newProjectFolderName(name)}`
      }
}

/** The preview in the location step: the folder created in the parent being confirmed. */
export function getNewProjectLocationPreview(input: {
  readonly name: string
  readonly parentPath: string
}): { readonly previewTitle: string; readonly previewDescription: string } {
  return {
    previewTitle: input.name,
    previewDescription: `Creates ${ensureBrowseDirectoryPath(input.parentPath)}${newProjectFolderName(input.name)}`
  }
}

export function chooseNewProjectParentQuery(defaultParentExists: boolean): string {
  return defaultParentExists ? NEW_PROJECT_DEFAULT_PARENT_QUERY : NEW_PROJECT_FALLBACK_PARENT_QUERY
}

export interface NewProjectTransition {
  readonly flow: NewProjectFlow
  readonly query: string
}

/** Name step → location step, browsing `parentQuery`; `null` without a name. */
export function continueNewProject(
  flow: NewProjectFlow,
  query: string,
  parentQuery: string
): NewProjectTransition | null {
  const { name, canContinue } = getNewProjectNameState(query)
  if (flow.step !== 'name' || !canContinue) return null
  return { flow: { step: 'location', name }, query: parentQuery }
}

/** Location step → name step, with the name back in the input. */
export function backFromNewProjectLocation(
  flow: Extract<NewProjectFlow, { step: 'location' }>
): NewProjectTransition {
  return { flow: { step: 'name' }, query: flow.name }
}

export type NewProjectKeyAction =
  | { readonly kind: 'none' }
  /** Name step: go to the location step. */
  | { readonly kind: 'continue' }
  /** Name step: leave the flow (back to Sources). */
  | { readonly kind: 'exit' }
  /** Location step: back to the name step. */
  | { readonly kind: 'back' }
  | { readonly kind: 'create'; readonly parentPath: string }
  | Extract<LocalFolderKeyAction, { kind: 'open' | 'up' }>

/**
 * The New project keys. `null` means the palette handles the key as usual;
 * `none` means it is consumed without an action.
 */
export function resolveNewProjectKeyAction(input: {
  readonly flow: NewProjectFlow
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
}): NewProjectKeyAction | null {
  if (input.key === 'Backspace') {
    if (input.query !== '') return null
    return input.flow.step === 'name' ? { kind: 'exit' } : { kind: 'back' }
  }
  if (input.flow.step === 'name') {
    if (input.key !== 'Enter') return null
    if (input.otherModifier) return { kind: 'none' }
    return getNewProjectNameState(input.query).canContinue ? { kind: 'continue' } : { kind: 'none' }
  }
  const action = resolveLocalFolderKeyAction(input)
  if (action?.kind === 'add') return { kind: 'create', parentPath: action.path }
  return action
}

export function newProjectWarningTitle(warning: NewProjectWarning): string {
  return warning.kind === 'git-missing'
    ? 'Project created without Git'
    : 'Project created without a first commit'
}
