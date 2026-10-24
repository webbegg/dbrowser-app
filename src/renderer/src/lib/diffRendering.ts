// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Turning patch text into what `@pierre/diffs` renders, and the stylesheet
 * that paints its surfaces with the app's code tokens. Ported from upstream's
 * `diffRendering.ts`; the whitespace filter, content versions and collapse
 * icon classes are left out until a surface needs them.
 */
import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'

const DIFF_THEME_NAMES = {
  light: 'pierre-light',
  dark: 'pierre-dark'
} as const

export type DiffThemeName = (typeof DIFF_THEME_NAMES)[keyof typeof DIFF_THEME_NAMES]

export function resolveDiffThemeName(theme: 'light' | 'dark'): DiffThemeName {
  return theme === 'dark' ? DIFF_THEME_NAMES.dark : DIFF_THEME_NAMES.light
}

const FNV_OFFSET_BASIS_32 = 0x811c9dc5
const FNV_PRIME_32 = 0x01000193
const SECONDARY_HASH_SEED = 0x9e3779b9
const SECONDARY_HASH_MULTIPLIER = 0x85ebca6b

export function fnv1a32(
  input: string,
  seed = FNV_OFFSET_BASIS_32,
  multiplier = FNV_PRIME_32
): number {
  let hash = seed >>> 0
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, multiplier) >>> 0
  }
  return hash >>> 0
}

/**
 * A patch without the blank lines around it. Only line breaks go at the end:
 * a hunk's last line can be a blank context line (one space), and trimming
 * every space would drop it and leave the hunk a line short. Upstream trims.
 */
function normalizePatch(patch: string): string {
  return patch.trimStart().replace(/(?:\r?\n)+$/u, '')
}

/** Two hashes and the length: what the viewer caches a parse and its highlighting against. */
export function buildPatchCacheKey(patch: string, scope = 'diff-panel'): string {
  const normalizedPatch = normalizePatch(patch)
  const primary = fnv1a32(normalizedPatch, FNV_OFFSET_BASIS_32, FNV_PRIME_32).toString(36)
  const secondary = fnv1a32(
    normalizedPatch,
    SECONDARY_HASH_SEED,
    SECONDARY_HASH_MULTIPLIER
  ).toString(36)
  return `${scope}:${normalizedPatch.length}:${primary}:${secondary}`
}

export type RenderablePatch =
  | {
      readonly kind: 'files'
      readonly files: FileDiffMetadata[]
    }
  | {
      readonly kind: 'raw'
      readonly text: string
      readonly reason: string
    }

export interface DiffLineStat {
  additions: number
  deletions: number
}

/** Added and removed lines summed over the hunks the viewer has. */
export function getDiffLineStat(files: ReadonlyArray<FileDiffMetadata>): DiffLineStat {
  return files.reduce<DiffLineStat>(
    (total, file) => {
      for (const hunk of file.hunks) {
        total.additions += hunk.additionLines
        total.deletions += hunk.deletionLines
      }
      return total
    },
    { additions: 0, deletions: 0 }
  )
}

/**
 * The parser keeps a partial patch's hunk starts in source-file coordinates,
 * but the virtualizer walks a partial patch as compact rows, so review diffs
 * need compact render starts (the `collapsedBefore` count still drives the
 * "N unmodified lines" separator).
 */
function compactPartialHunkOffsets(file: FileDiffMetadata): FileDiffMetadata {
  if (!file.isPartial) return file
  let splitLineStart = 0
  let unifiedLineStart = 0
  const hunks = file.hunks.map((hunk) => {
    const compactHunk = { ...hunk, splitLineStart, unifiedLineStart }
    splitLineStart += hunk.splitLineCount
    unifiedLineStart += hunk.unifiedLineCount
    return compactHunk
  })
  return {
    ...file,
    hunks,
    splitLineCount: splitLineStart,
    unifiedLineCount: unifiedLineStart,
    ...(file.cacheKey ? { cacheKey: `${file.cacheKey}:compact-partial` } : {})
  }
}

/** Patch text as files the viewer renders, or the raw text when it cannot be structured. */
export function getRenderablePatch(
  patch: string | undefined,
  cacheScope = 'diff-panel'
): RenderablePatch | null {
  if (!patch) return null
  const normalizedPatch = normalizePatch(patch)
  if (normalizedPatch.trim().length === 0) return null
  try {
    const files = parsePatchFiles(normalizedPatch, buildPatchCacheKey(normalizedPatch, cacheScope))
      .flatMap((parsedPatch) => parsedPatch.files)
      .map(compactPartialHunkOffsets)
    if (files.length > 0) return { kind: 'files', files }
    return {
      kind: 'raw',
      text: normalizedPatch,
      reason: 'Unsupported diff format. Showing raw patch.'
    }
  } catch {
    return {
      kind: 'raw',
      text: normalizedPatch,
      reason: 'Failed to parse patch. Showing raw patch.'
    }
  }
}

/**
 * The file's own name. Git quotes and escapes a name holding a tab, a newline,
 * a quote or a backslash, and the parser decodes it, so this is the name the
 * host knows the file by.
 */
export function resolveFileDiffPath(fileDiff: Pick<FileDiffMetadata, 'name' | 'prevName'>): string {
  return fileDiff.name ?? fileDiff.prevName ?? ''
}

/** What the file was called before the change; only a rename makes it differ. */
export function resolveFileDiffPreviousPath(
  fileDiff: Pick<FileDiffMetadata, 'name' | 'prevName'>
): string {
  return fileDiff.prevName ?? fileDiff.name ?? ''
}

/**
 * Maps every diff surface the viewer paints onto the app's code tokens, so
 * themed palettes reach the code body, gutter and row tints instead of the
 * renderer's bundled colors.
 */
export const DIFF_SURFACE_THEME_UNSAFE_CSS = `
[data-diffs-header],
[data-diff],
[data-file],
[data-error-wrapper],
[data-virtualizer-buffer] {
  --diffs-header-font-family: var(--font-sans) !important;
  --diffs-font-family: var(--font-mono) !important;
  --diffs-bg: var(--code-background) !important;
  --diffs-light-bg: var(--code-background) !important;
  --diffs-dark-bg: var(--code-background) !important;
  --diffs-token-light-bg: transparent;
  --diffs-token-dark-bg: transparent;

  /* Gutter, context and row tints all derive from the code surface the diff
     body sits on. */
  --diffs-bg-context-override: color-mix(in srgb, var(--code-background) 97%, var(--code-foreground));
  --diffs-bg-hover-override: color-mix(in srgb, var(--code-background) 94%, var(--code-foreground));
  --diffs-bg-separator-override: color-mix(
    in srgb,
    var(--code-background) 95%,
    var(--code-foreground)
  );
  --diffs-bg-buffer-override: color-mix(in srgb, var(--code-background) 90%, var(--code-foreground));

  --diffs-bg-addition-override: light-dark(
    color-mix(in srgb, var(--code-background) 50%, var(--diff-addition)),
    color-mix(in srgb, var(--code-background) 70%, var(--diff-addition))
  );
  --diffs-bg-addition-number-override: light-dark(
    color-mix(in srgb, var(--code-background) 35%, var(--diff-addition)),
    color-mix(in srgb, var(--code-background) 60%, var(--diff-addition))
  );
  --diffs-bg-addition-hover-override: color-mix(in srgb, var(--code-background) 85%, var(--diff-addition));
  --diffs-bg-addition-emphasis-override: color-mix(
    in srgb,
    var(--code-background) 80%,
    var(--diff-addition)
  );

  --diffs-bg-deletion-override: light-dark(
    color-mix(in srgb, var(--code-background) 50%, var(--diff-deletion)),
    color-mix(in srgb, var(--code-background) 70%, var(--diff-deletion))
  );
  --diffs-bg-deletion-number-override: light-dark(
    color-mix(in srgb, var(--code-background) 35%, var(--diff-deletion)),
    color-mix(in srgb, var(--code-background) 60%, var(--diff-deletion))
  );
  --diffs-bg-deletion-hover-override: color-mix(
    in srgb,
    var(--code-background) 85%,
    var(--diff-deletion)
  );
  --diffs-bg-deletion-emphasis-override: color-mix(
    in srgb,
    var(--code-background) 80%,
    var(--diff-deletion)
  );

  background-color: var(--diffs-bg) !important;
  color: var(--code-foreground) !important;
}
`
