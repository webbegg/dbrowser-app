/**
 * The file and size rules of the `preview_screenshot` MCP tool.
 *
 * Size: screenshots are taken at CSS pixel scale, and a full-page shot is cut
 * to `MAX_SCREENSHOT_SIDE` pixels per side from the top left (the limit
 * common model image inputs accept). An image over
 * `MAX_INLINE_SCREENSHOT_BYTES` is not returned inline; it can still be
 * saved to a file.
 *
 * Saving: `savePath` must resolve inside the project's folder. A relative
 * path is resolved against the folder; an absolute one must already be
 * inside it. Symbolic links are resolved before anything is created: the
 * deepest existing folder of the path must really be inside the project
 * (so a link to elsewhere is refused before any folder is made through it),
 * and the missing folders are created below it. Only `.png` files are
 * written, and an existing file is replaced only with `overwrite` (never
 * through a symbolic link that leads out of the project). The checks run
 * just before the write; a concurrent change to the folders in between is
 * not guarded against.
 */
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** The longest side of a screenshot, in CSS pixels. */
export const MAX_SCREENSHOT_SIDE = 8_000
/** The largest PNG returned inline (5 MB). */
export const MAX_INLINE_SCREENSHOT_BYTES = 5 * 1024 * 1024

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export interface ImageSize {
  readonly width: number
  readonly height: number
}

/** The width and height in a PNG's header, or `null` when `bytes` is not a PNG. */
export function pngSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return null
  }
  const chunk = String.fromCharCode(...bytes.subarray(12, 16))
  if (chunk !== 'IHDR') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** The clip of a full-page screenshot of a page this large, or `null` when it fits. */
export function fullPageClip(
  page: ImageSize
): { x: number; y: number; width: number; height: number } | null {
  if (page.width <= MAX_SCREENSHOT_SIDE && page.height <= MAX_SCREENSHOT_SIDE) return null
  return {
    x: 0,
    y: 0,
    width: Math.min(page.width, MAX_SCREENSHOT_SIDE),
    height: Math.min(page.height, MAX_SCREENSHOT_SIDE)
  }
}

export type ScreenshotSaveErrorCode =
  'INVALID_PATH' | 'OUTSIDE_PROJECT' | 'EXISTS' | 'PROJECT_NOT_FOUND'

export class ScreenshotSaveError extends Error {
  override readonly name = 'ScreenshotSaveError'

  constructor(
    readonly code: ScreenshotSaveErrorCode,
    message: string
  ) {
    super(message)
  }
}

export interface SaveScreenshotOptions {
  /** The project's folder. */
  readonly root: string
  /** Relative to the folder, or absolute inside it; must end in `.png`. */
  readonly savePath: string
  readonly bytes: Uint8Array
  readonly overwrite?: boolean
}

const outsideProject = (): ScreenshotSaveError =>
  new ScreenshotSaveError('OUTSIDE_PROJECT', "savePath must stay inside the project's folder.")

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}

function isMissing(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/** The deepest existing folder of `path`'s parents (`path` itself excluded) and the rest. */
async function existingAncestor(
  root: string,
  folder: string
): Promise<{ existing: string; missing: string[] }> {
  const missing: string[] = []
  let current = folder
  while (current !== root) {
    try {
      await lstat(current)
      break
    } catch (cause) {
      if (!isMissing(cause)) throw cause
      missing.unshift(basename(current))
      current = dirname(current)
    }
  }
  return { existing: current, missing }
}

/** Writes the screenshot inside the project's folder; resolves with the file's real path. */
export async function saveScreenshot(options: SaveScreenshotOptions): Promise<string> {
  const { savePath, bytes } = options
  if (savePath.trim() === '' || savePath.includes('\0')) {
    throw new ScreenshotSaveError('INVALID_PATH', 'savePath is empty or not a valid path.')
  }
  if (extname(savePath).toLowerCase() !== '.png') {
    throw new ScreenshotSaveError('INVALID_PATH', 'savePath must name a .png file.')
  }
  let root: string
  try {
    root = await realpath(options.root)
  } catch {
    throw new ScreenshotSaveError('PROJECT_NOT_FOUND', "The project's folder was not found.")
  }
  const given = resolve(options.root)
  let target: string
  if (isAbsolute(savePath)) {
    const absolute = resolve(savePath)
    if (isInside(root, absolute)) target = absolute
    else if (isInside(given, absolute)) target = join(root, relative(given, absolute))
    else throw outsideProject()
  } else {
    target = resolve(root, savePath)
    if (!isInside(root, target)) throw outsideProject()
  }

  // Resolve links in the folders that exist, then create the rest below them.
  const { existing, missing } = await existingAncestor(root, dirname(target))
  const realExisting = await realpath(existing)
  if (realExisting !== root && !isInside(root, realExisting)) throw outsideProject()
  const folder = join(realExisting, ...missing)
  for (let index = 1; index <= missing.length; index++) {
    await mkdir(join(realExisting, ...missing.slice(0, index))).catch((cause: unknown) => {
      if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause
    })
  }
  let file = join(folder, basename(target))

  if (!options.overwrite) {
    try {
      await writeFile(file, bytes, { flag: 'wx' })
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new ScreenshotSaveError(
          'EXISTS',
          'A file already exists at savePath. Pass overwrite: true to replace it.'
        )
      }
      throw cause
    }
    return file
  }

  const existingFile = await lstat(file).catch((cause: unknown) => {
    if (isMissing(cause)) return null
    throw cause
  })
  if (existingFile?.isSymbolicLink()) {
    const linked = await realpath(file).catch(() => null)
    if (linked === null || !isInside(root, linked)) throw outsideProject()
    file = linked
  } else if (existingFile?.isDirectory()) {
    throw new ScreenshotSaveError('INVALID_PATH', 'savePath names a folder.')
  }
  // O_NOFOLLOW: never write through a link that appeared after the check.
  const handle = await open(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0),
    0o644
  )
  try {
    await handle.writeFile(bytes)
  } finally {
    await handle.close()
  }
  return file
}
