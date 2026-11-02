/**
 * A project's local changes, computed with git in the project's folder: the
 * working tree against the merge-base of `HEAD` and the default branch, the
 * way a pull request would show them (committed-but-unpushed work,
 * uncommitted edits, and untracked files that are not ignored, as added).
 *
 * The default branch comes from the remote's HEAD (`origin/HEAD`), then a
 * local `main`, then a local `master`; when none resolves the answer is a
 * typed `no_default_branch` error instead of a guess.
 *
 * Git gets an argument array (no shell), `GIT_TERMINAL_PROMPT=0` so a
 * credential helper cannot block it, `LC_ALL=C` for untranslated output, no
 * external diff driver or colors from the user's config, and a timeout. It
 * waits for the login-shell PATH (`ready`). Paths are relative to the
 * project's folder (`--relative`), so a project inside a larger repository
 * sees its own files only.
 *
 * Built as one repository step (`openRepository`: the project's folder, and a
 * git runner bound to it) and one base step (`resolveBase`), so further reads
 * of the same repository (one file's patch, status counts, the file list)
 * reuse both.
 *
 * The Checks tab's local git status reads here as well: how many files have
 * uncommitted changes (in the project's folder) and how many commits no
 * remote has yet. It runs `status` with `--no-optional-locks`, so polling
 * never takes the index lock an agent's own git command may need.
 *
 * The All files tab reads through here too: the project's file list (git's
 * tracked plus untracked, not ignored files) and one file's contents, which
 * `projectFileReader.ts` confines to the project's folder.
 */
import type { Project } from '@shared/contracts'
import type {
  ProjectFileInput,
  ProjectFileResponse,
  ProjectFilesInput,
  ProjectFilesResponse
} from '@shared/contracts/projectFiles'
import { MAX_PROJECT_FILES } from '@shared/contracts/projectFiles'
import type {
  LocalChangedFile,
  LocalChangesError,
  LocalChangesInput,
  LocalChangesResponse,
  LocalGitStatus,
  LocalGitStatusResponse,
  LocalFilePatch,
  LocalFilePatchError,
  LocalFilePatchInput,
  LocalFilePatchResponse
} from '@shared/contracts/localChanges'
import {
  CommandTimeoutError,
  isCommandMissingError,
  type CommandOutput,
  type RunCommand
} from '../providers/runCommand'
import { countUntrackedFile } from './untrackedFiles'
import { parseNameStatus, parseNumstat, mergeDiffListing } from './gitDiffParsing'
import { readProjectFile } from './projectFileReader'

const GIT_TIMEOUT_MS = 15_000
/** Listings of a large change can pass the runner's default cap; records past this are dropped. */
const LISTING_MAX_OUTPUT_CHARS = 32 * 1024 * 1024
/** One file's patch past this is not shown; the answer says it is too large. */
const PATCH_MAX_OUTPUT_CHARS = 2 * 1024 * 1024
/** Git's notice for a binary file in a patch, in place of hunks. */
const BINARY_PATCH_LINE = /^(?:Binary files .* differ|GIT binary patch)$/m
/** Plain listings and patches: no external diff driver, colors or text conversion. */
const DIFF_ARGS = ['diff', '--no-ext-diff', '--no-color', '--no-textconv'] as const

export interface LocalChangesService {
  changes(input: LocalChangesInput): Promise<LocalChangesResponse>
  /** Uncommitted files in the project's folder and unpushed commits on its branch. */
  status(input: LocalChangesInput): Promise<LocalGitStatusResponse>
  /** One changed file's patch against the same base; only for a path the listing names. */
  filePatch(input: LocalFilePatchInput): Promise<LocalFilePatchResponse>
  /** The project's files: tracked plus untracked, not ignored, sorted. */
  files(input: ProjectFilesInput): Promise<ProjectFilesResponse>
  /** One file's contents, read only; a path leading outside the project is refused. */
  readFile(input: ProjectFileInput): Promise<ProjectFileResponse>
}

export interface LocalChangesServiceOptions {
  readonly runCommand: RunCommand
  readonly env: () => NodeJS.ProcessEnv
  /** Main's project lookup: the renderer names a project, never a path. */
  readonly getProject: (projectId: string) => Promise<Project | null>
  /** Settles once PATH is repaired from the login shell; git waits for it. */
  readonly ready?: Promise<unknown>
  readonly now?: () => Date
}

/** A failure that ends a read with a typed error. */
class LocalChangesFailure extends Error {
  constructor(readonly error: LocalFilePatchError) {
    super(error.message)
  }
}

function fail(kind: LocalFilePatchError['kind'], message: string): never {
  throw new LocalChangesFailure({ kind, message })
}

/** A thrown failure as a typed error: its own when typed, else `failed`. */
function failureOf(cause: unknown, fallback: string): LocalFilePatchError {
  if (cause instanceof LocalChangesFailure) return cause.error
  return { kind: 'failed', message: cause instanceof Error ? cause.message : fallback }
}

type Git = (
  args: readonly string[],
  options?: { readonly maxOutputChars?: number }
) => Promise<CommandOutput>

interface Repository {
  /** The project's folder; git runs there. */
  readonly root: string
  readonly git: Git
}

interface DiffBase {
  readonly branch: string | null
  readonly defaultBranch: string
  readonly defaultBranchRef: string
  readonly mergeBase: string
}

/**
 * Entries in `git status --porcelain=v1 -z` output, one per file. A rename or
 * copy carries its previous path as the next field, which is not a file of
 * its own; an incomplete last field (output cut short) is dropped.
 */
function countStatusEntries(output: string): number {
  const fields = output.split('\0')
  let count = 0
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? ''
    if (field.length < 4) continue
    count += 1
    if (/^[RC]|^.[RC]/.test(field)) index += 1
  }
  return count
}

export function createLocalChangesService(
  options: LocalChangesServiceOptions
): LocalChangesService {
  const now = options.now ?? ((): Date => new Date())

  const projectRoot = async (projectId: string): Promise<string> => {
    const project = await options.getProject(projectId)
    if (project === null) fail('project_not_found', 'The project no longer exists.')
    return project.workspaceRoot
  }

  const openRepository = async (projectId: string): Promise<Repository> => {
    const root = await projectRoot(projectId)
    await options.ready
    const git: Git = async (args, gitOptions) => {
      try {
        return await options.runCommand('git', ['-C', root, ...args], {
          timeoutMs: GIT_TIMEOUT_MS,
          env: { ...options.env(), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
          ...(gitOptions?.maxOutputChars ? { maxOutputChars: gitOptions.maxOutputChars } : {})
        })
      } catch (cause) {
        if (isCommandMissingError(cause))
          fail('git_unavailable', 'Git is not installed or not on the PATH.')
        if (cause instanceof CommandTimeoutError) fail('timeout', 'Git took too long to answer.')
        fail('failed', cause instanceof Error ? cause.message : 'Git could not run.')
      }
    }
    const inside = await git(['rev-parse', '--is-inside-work-tree'])
    if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
      fail('not_a_repository', 'The project folder is not a git repository.')
    }
    return { root, git }
  }

  const resolveDefaultBranch = async (repo: Repository): Promise<{ name: string; ref: string }> => {
    const remoteHead = await repo.git(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])
    const remoteRef = remoteHead.stdout.trim()
    if (remoteHead.code === 0 && remoteRef.startsWith('refs/remotes/origin/')) {
      return {
        name: remoteRef.slice('refs/remotes/origin/'.length),
        ref: remoteRef.slice('refs/remotes/'.length)
      }
    }
    for (const name of ['main', 'master']) {
      const local = await repo.git([
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${name}^{commit}`
      ])
      if (local.code === 0) return { name, ref: name }
    }
    fail('no_default_branch', 'No default branch: no origin/HEAD, main or master.')
  }

  const resolveBase = async (repo: Repository): Promise<DiffBase> => {
    const defaultBranch = await resolveDefaultBranch(repo)
    const mergeBase = await repo.git(['merge-base', 'HEAD', defaultBranch.ref])
    if (mergeBase.code !== 0) {
      fail('failed', `HEAD has no common history with ${defaultBranch.ref}.`)
    }
    const head = await repo.git(['symbolic-ref', '--quiet', '--short', 'HEAD'])
    return {
      branch: head.code === 0 ? head.stdout.trim() || null : null,
      defaultBranch: defaultBranch.name,
      defaultBranchRef: defaultBranch.ref,
      mergeBase: mergeBase.stdout.trim()
    }
  }

  /** Tracked changes from the base to the working tree, then untracked files as added. */
  const listChanges = async (repo: Repository, base: DiffBase): Promise<LocalChangedFile[]> => {
    const diffArgs = [...DIFF_ARGS, '-M', '--relative', '-z']
    const [nameStatus, numstat, untracked] = await Promise.all([
      repo.git([...diffArgs, '--name-status', base.mergeBase, '--'], {
        maxOutputChars: LISTING_MAX_OUTPUT_CHARS
      }),
      repo.git([...diffArgs, '--numstat', base.mergeBase, '--'], {
        maxOutputChars: LISTING_MAX_OUTPUT_CHARS
      }),
      repo.git(['ls-files', '--others', '--exclude-standard', '-z'], {
        maxOutputChars: LISTING_MAX_OUTPUT_CHARS
      })
    ])
    for (const output of [nameStatus, numstat, untracked]) {
      if (output.code !== 0)
        fail('failed', output.stderr.trim() || 'Git could not list the changes.')
    }
    const tracked = mergeDiffListing(
      parseNameStatus(nameStatus.stdout),
      parseNumstat(numstat.stdout)
    )
    const listed = new Set(tracked.map((file) => file.path))
    const added = await Promise.all(
      untracked.stdout
        .split('\0')
        .filter((path) => path.length > 0 && !listed.has(path))
        .map((path) => countUntrackedFile(repo.root, path))
    )
    return [...tracked, ...added.filter((file) => file !== null)].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0
    )
  }

  /**
   * Commits on `HEAD` that are not on the upstream; without one, those on no
   * remote branch at all; without remote branches, nothing to compare with.
   */
  const countUnpushed = async (
    repo: Repository,
    upstream: string | null
  ): Promise<number | null> => {
    let range: string[]
    if (upstream !== null) {
      range = ['@{upstream}..HEAD']
    } else {
      const remotes = await repo.git([
        'for-each-ref',
        '--count=1',
        '--format=%(refname)',
        'refs/remotes'
      ])
      if (remotes.code !== 0 || remotes.stdout.trim().length === 0) return null
      const head = await repo.git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
      if (head.code !== 0) return 0
      range = ['HEAD', '--not', '--remotes']
    }
    const counted = await repo.git(['rev-list', '--count', ...range])
    const count = Number.parseInt(counted.stdout.trim(), 10)
    if (counted.code !== 0 || !Number.isSafeInteger(count)) {
      fail('failed', counted.stderr.trim() || 'Git could not count the unpushed commits.')
    }
    return count
  }

  const readStatus = async (repo: Repository): Promise<LocalGitStatus> => {
    const [porcelain, head, upstream] = await Promise.all([
      repo.git(
        [
          '--no-optional-locks',
          'status',
          '--porcelain=v1',
          '-z',
          '--untracked-files=all',
          '--',
          '.'
        ],
        { maxOutputChars: LISTING_MAX_OUTPUT_CHARS }
      ),
      repo.git(['symbolic-ref', '--quiet', '--short', 'HEAD']),
      repo.git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
    ])
    if (porcelain.code !== 0) {
      fail('failed', porcelain.stderr.trim() || 'Git could not read the status.')
    }
    const upstreamName = upstream.code === 0 ? upstream.stdout.trim() || null : null
    return {
      branch: head.code === 0 ? head.stdout.trim() || null : null,
      upstream: upstreamName,
      uncommittedFiles: countStatusEntries(porcelain.stdout),
      unpushedCommits: await countUnpushed(repo, upstreamName)
    }
  }

  /**
   * How the listing shows `path`: a tracked change from the base, else an
   * untracked file (added). A path the listing does not name is refused, so
   * only the project's own changed files are ever read.
   */
  const findChange = async (
    repo: Repository,
    base: DiffBase,
    path: string
  ): Promise<{
    status: LocalFilePatch['status']
    previousPath: string | null
    untracked: boolean
  }> => {
    const [nameStatus, untracked] = await Promise.all([
      repo.git([...DIFF_ARGS, '-M', '--relative', '-z', '--name-status', base.mergeBase, '--'], {
        maxOutputChars: LISTING_MAX_OUTPUT_CHARS
      }),
      repo.git(['ls-files', '--others', '--exclude-standard', '-z'], {
        maxOutputChars: LISTING_MAX_OUTPUT_CHARS
      })
    ])
    for (const output of [nameStatus, untracked]) {
      if (output.code !== 0)
        fail('failed', output.stderr.trim() || 'Git could not list the changes.')
    }
    const tracked = parseNameStatus(nameStatus.stdout).find((entry) => entry.path === path)
    if (tracked) return { ...tracked, untracked: false }
    if (untracked.stdout.split('\0').includes(path)) {
      return { status: 'added', previousPath: null, untracked: true }
    }
    fail('not_changed', 'The file has no changes any more.')
  }

  const readFilePatch = async (
    repo: Repository,
    base: DiffBase,
    path: string
  ): Promise<LocalFilePatch> => {
    const change = await findChange(repo, base, path)
    // An untracked file is compared with nothing; a tracked one with the
    // base, naming both paths of a rename so git pairs them. Pathspecs are
    // literal, so a name with `*` or `:` means only itself.
    const output = change.untracked
      ? await repo.git([...DIFF_ARGS, '--no-index', '--', '/dev/null', path], {
          maxOutputChars: PATCH_MAX_OUTPUT_CHARS
        })
      : await repo.git(
          [
            '--literal-pathspecs',
            ...DIFF_ARGS,
            '-M',
            '--relative',
            base.mergeBase,
            '--',
            ...(change.previousPath === null ? [] : [change.previousPath]),
            path
          ],
          { maxOutputChars: PATCH_MAX_OUTPUT_CHARS }
        )
    // `--no-index` exits 1 when the files differ, which they always do here.
    const succeeded = output.code === 0 || (change.untracked && output.code === 1)
    if (!succeeded) fail('failed', output.stderr.trim() || 'Git could not read the file’s changes.')
    const file = { path, previousPath: change.previousPath, status: change.status }
    if (output.stdout.length >= PATCH_MAX_OUTPUT_CHARS) {
      return { ...file, patch: null, binary: false, tooLarge: true }
    }
    if (BINARY_PATCH_LINE.test(output.stdout)) {
      return { ...file, patch: null, binary: true, tooLarge: false }
    }
    return { ...file, patch: output.stdout, binary: false, tooLarge: false }
  }

  /** Tracked files still on disk plus untracked ones git does not ignore, once each. */
  const listFiles = async (repo: Repository): Promise<{ files: string[]; truncated: boolean }> => {
    const listing = { maxOutputChars: LISTING_MAX_OUTPUT_CHARS }
    const [present, deleted] = await Promise.all([
      repo.git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], listing),
      repo.git(['ls-files', '--deleted', '-z'], listing)
    ])
    for (const output of [present, deleted]) {
      if (output.code !== 0) fail('failed', output.stderr.trim() || 'Git could not list the files.')
    }
    const gone = new Set(deleted.stdout.split('\0'))
    const files = [...new Set(present.stdout.split('\0'))]
      .filter((path) => path.length > 0 && !gone.has(path))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    return {
      files: files.slice(0, MAX_PROJECT_FILES),
      truncated: files.length > MAX_PROJECT_FILES
    }
  }

  /** Runs a read, turning its typed failure (or anything unexpected) into an error answer. */
  const answer = async <T extends object>(
    run: () => Promise<T>,
    fallback: string
  ): Promise<({ ok: true; fetchedAt: string } & T) | { ok: false; error: LocalChangesError }> => {
    try {
      return { ok: true, ...(await run()), fetchedAt: now().toISOString() }
    } catch (cause) {
      const { kind, message } = failureOf(cause, fallback)
      // Only a single file's patch can find its file unchanged.
      return { ok: false, error: { kind: kind === 'not_changed' ? 'failed' : kind, message } }
    }
  }

  return {
    changes: (input) =>
      answer(async () => {
        const repo = await openRepository(input.projectId)
        const base = await resolveBase(repo)
        return { ...base, files: await listChanges(repo, base) }
      }, 'Could not read the changes.'),
    status: (input) =>
      answer(
        async () => readStatus(await openRepository(input.projectId)),
        'Could not read the git status.'
      ),
    files: (input) =>
      answer(
        async () => listFiles(await openRepository(input.projectId)),
        'Could not list the files.'
      ),
    readFile: async (input) => {
      try {
        const root = await projectRoot(input.projectId)
        return await readProjectFile(root, input.path, now)
      } catch (cause) {
        if (cause instanceof LocalChangesFailure && cause.error.kind === 'project_not_found') {
          return { ok: false, error: { kind: 'project_not_found', message: cause.error.message } }
        }
        return {
          ok: false,
          error: {
            kind: 'failed',
            message: cause instanceof Error ? cause.message : 'Could not read the file.'
          }
        }
      }
    },
    filePatch: async (input) => {
      try {
        const repo = await openRepository(input.projectId)
        const base = await resolveBase(repo)
        const file = await readFilePatch(repo, base, input.path)
        return { ok: true, ...file, fetchedAt: now().toISOString() }
      } catch (cause) {
        return { ok: false, error: failureOf(cause, 'Could not read the file’s changes.') }
      }
    }
  }
}
