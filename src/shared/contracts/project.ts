/**
 * Projects persisted by the main process in `<userData>/projects.json`. A
 * project is a folder on disk; `workspaceRoot` is absolute and normalized,
 * and is unique across projects. Field names follow the upstream project
 * record so later phases (clone, dev server, PRs) can extend it.
 */

/** Longest accepted project id: ids are store-generated, anything longer is not one. */
export const MAX_PROJECT_ID_LENGTH = 200

/** Whether `value` can be a project id; input decoders reject anything else. */
export function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROJECT_ID_LENGTH
}

export interface Project {
  readonly id: string
  /** Defaults to the folder name. */
  readonly title: string
  /** Absolute, normalized folder path. */
  readonly workspaceRoot: string
  /** ISO timestamp. */
  readonly createdAt: string
  /** ISO timestamp of the last add/open; sorts the palette's quick switcher. */
  readonly lastOpenedAt: string
}

export interface AddProjectResult {
  readonly project: Project
  /** `false` when the folder already was a project; that project is returned instead. */
  readonly created: boolean
}

/** What "New project" asks for: a name and the folder to create it in. */
export interface CreateNewProjectInput {
  readonly name: string
  /** An existing folder (`~` is expanded); the project goes in `<parentPath>/<slug>`. */
  readonly parentPath: string
}

/** A non-fatal problem: the project exists, but without a repository or a first commit. */
export interface NewProjectWarning {
  readonly kind: 'git-missing' | 'commit-failed'
  readonly message: string
}

export interface CreateNewProjectResult extends AddProjectResult {
  readonly warning: NewProjectWarning | null
}

export interface StoredProjectsFile {
  readonly version: 1
  readonly projects: ReadonlyArray<Project>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** Decodes one stored project; `null` when a required field is missing. */
export function decodeProject(raw: unknown): Project | null {
  if (!isRecord(raw)) return null
  const { id, title, workspaceRoot, createdAt, lastOpenedAt } = raw
  if (
    !nonEmptyString(id) ||
    !nonEmptyString(title) ||
    !nonEmptyString(workspaceRoot) ||
    !nonEmptyString(createdAt)
  ) {
    return null
  }
  return {
    id,
    title,
    workspaceRoot,
    createdAt,
    lastOpenedAt: nonEmptyString(lastOpenedAt) ? lastOpenedAt : createdAt
  }
}

/** Decodes the stored file, skipping entries that do not decode. */
export function decodeProjectList(raw: unknown): Project[] {
  if (!isRecord(raw) || !Array.isArray(raw.projects)) return []
  return raw.projects.flatMap((entry) => {
    const project = decodeProject(entry)
    return project ? [project] : []
  })
}
