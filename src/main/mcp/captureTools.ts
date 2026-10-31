/**
 * The MCP tools that read a project's browser without driving it:
 *
 * - `preview_screenshot`: a PNG of the viewport, the full page or one
 *   element (`ref` or `selector`, as in the automation tools), returned
 *   inline as MCP image content with its size, and optionally saved inside
 *   the project's folder (`screenshots.ts` has the size caps and the path
 *   rules). It runs through the project's automation session like the
 *   other Playwright tools, so it never interleaves with them.
 * - `preview_console`: the project's console log (`guestConsoles.ts`),
 *   read with a cursor; it never touches the page or the debugger, and it
 *   never changes the log (read-only, safe to repeat).
 * - `preview_console_clear`: forgets messages up to a sequence number
 *   (`through`, the `#seq` of the last message handled or the read's
 *   cursor), optionally only at or above a level. Messages logged after
 *   `through`, and messages below `level` that a filtered read skipped,
 *   always stay; `through` past the newest message is refused. Clearing is
 *   its own tool, annotated destructive, so the frequent read keeps a
 *   read-only annotation clients can rely on (annotations are per tool, not
 *   per call).
 *
 * Both resolve `projectId` like the other preview tools: only the active
 * workspace, with its browser open.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Page } from 'playwright-core'
import * as z from 'zod'

import { MAX_MCP_PROJECT_ID_LENGTH } from '@shared/contracts/mcp'
import type { AutomationSessions } from '../automation/automationSessions'
import {
  CONSOLE_LEVELS,
  DEFAULT_CONSOLE_CAPACITY,
  type ConsoleClearOptions,
  type ConsoleEntry,
  type ConsoleRead,
  type ConsoleReadOptions
} from '../preview/consoleBuffer'
import {
  MAX_TOOL_TEXT_LENGTH,
  automationErrorMessage,
  decodeOptionalTarget,
  resolveProjectId,
  truncateText,
  type McpActiveWorkspace
} from './automationToolInputs'
import { describeTarget, locate } from './automationTools'
import {
  MAX_INLINE_SCREENSHOT_BYTES,
  MAX_SCREENSHOT_SIDE,
  ScreenshotSaveError,
  checkScreenshotPath,
  fullPageClip,
  pngSize,
  saveScreenshot
} from './screenshots'

export interface CaptureToolDependencies {
  /** The projects with an open browser. */
  readonly openProjectIds: () => ReadonlyArray<string>
  /** The active workspace, or `null` for none. */
  readonly activeWorkspace: () => Promise<McpActiveWorkspace | null>
  /** The automation sessions main keeps for the whole app run. */
  readonly sessions: Pick<AutomationSessions<Page>, 'run'>
  /** The project's folder, or `null` for an unknown project. */
  readonly projectRoot: (projectId: string) => Promise<string | null>
  /** The projects' console logs. */
  readonly consoles: {
    readonly read: (projectId: string, options: ConsoleReadOptions) => ConsoleRead
    readonly clear: (projectId: string, options: ConsoleClearOptions) => number
    readonly newestSeq: (projectId: string) => number
  }
}

/** A screenshot's own bound (full pages take longer than actions). */
const SCREENSHOT_TIMEOUT_MS = 20_000
const RUN_GRACE_MS = 5_000
export const DEFAULT_CONSOLE_LIMIT = 100
/** A read can return the whole log. */
export const MAX_CONSOLE_LIMIT = DEFAULT_CONSOLE_CAPACITY
/** The characters one formatted entry adds besides its text and source. */
const CONSOLE_ENTRY_OVERHEAD = 64

const projectId = z
  .string()
  .min(1)
  .max(MAX_MCP_PROJECT_ID_LENGTH)
  .optional()
  .describe(
    "The active workspace's project id. Omit it to use the active workspace; any other " +
      'project is refused.'
  )

function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

interface Capture {
  readonly bytes: Buffer
  readonly label: string
  /** Set when a full page was cut to the size cap. */
  readonly cut: boolean
}

async function capture(
  page: Page,
  target: Parameters<typeof locate>[1] | null,
  fullPage: boolean
): Promise<Capture> {
  const options = { type: 'png', scale: 'css', timeout: SCREENSHOT_TIMEOUT_MS } as const
  if (target !== null) {
    const bytes = await locate(page, target).screenshot(options)
    return { bytes, label: describeTarget(target), cut: false }
  }
  if (!fullPage) {
    return {
      bytes: await page.screenshot({ ...options, fullPage: false }),
      label: 'the viewport',
      cut: false
    }
  }
  // The size Playwright computes for a full page.
  const size = await page.evaluate(() => {
    const { body, documentElement: root } = document
    const of = (
      key:
        | 'scrollWidth'
        | 'offsetWidth'
        | 'clientWidth'
        | 'scrollHeight'
        | 'offsetHeight'
        | 'clientHeight'
    ): number => Math.max(body?.[key] ?? 0, root[key])
    return {
      width: Math.max(of('scrollWidth'), of('offsetWidth'), of('clientWidth')),
      height: Math.max(of('scrollHeight'), of('offsetHeight'), of('clientHeight'))
    }
  })
  const clip = fullPageClip(size) ?? undefined
  const bytes = await page.screenshot({ ...options, fullPage: true, clip })
  return { bytes, label: 'the full page', cut: clip !== undefined }
}

/** Keeps the first entries whose text fits the tool's text budget. */
export function fitConsoleRead(read: ConsoleRead, budget = MAX_TOOL_TEXT_LENGTH): ConsoleRead {
  let used = 0
  let kept = 0
  for (const entry of read.entries) {
    used += entry.text.length + entry.source.length + CONSOLE_ENTRY_OVERHEAD
    if (used > budget && kept > 0) break
    kept += 1
  }
  if (kept === read.entries.length) return read
  const entries = read.entries.slice(0, kept)
  return { ...read, entries, more: true, cursor: entries.at(-1)?.seq ?? read.cursor }
}

function formatEntry(entry: ConsoleEntry): string {
  const time = new Date(entry.timestamp).toISOString()
  const where = entry.source === '' ? '' : ` (${entry.source}:${entry.line})`
  return `#${entry.seq} ${time} [${entry.level}] ${entry.text}${where}`
}

const consoleLevel = z.enum(CONSOLE_LEVELS)

const consoleEntryOutput = z.object({
  seq: z.number(),
  level: consoleLevel,
  text: z.string(),
  source: z.string(),
  line: z.number(),
  timestamp: z.number().describe('Milliseconds since the epoch.')
})

export function registerCaptureTools(server: McpServer, deps: CaptureToolDependencies): void {
  server.registerTool(
    'preview_screenshot',
    {
      title: 'Take a screenshot',
      description:
        "Takes a PNG of the project's page: the viewport, the full page (fullPage), or one " +
        'element (ref from preview_snapshot, or selector). Returns the image with its size in ' +
        `CSS pixels; a full page is cut to ${MAX_SCREENSHOT_SIDE} px per side, and an image ` +
        `over ${MAX_INLINE_SCREENSHOT_BYTES / (1024 * 1024)} MB is only saved. savePath ` +
        "(a .png path relative to the project's folder) also writes it there; an existing " +
        'file is replaced only with overwrite.',
      inputSchema: {
        projectId,
        fullPage: z.boolean().optional().describe('The whole scrollable page, not the viewport.'),
        ref: z.string().min(1).max(64).optional().describe('An element ref from preview_snapshot.'),
        selector: z.string().min(1).max(2_000).optional().describe('A Playwright selector.'),
        savePath: z
          .string()
          .min(1)
          .max(1_024)
          .optional()
          .describe("A .png path inside the project's folder, such as screenshots/home.png."),
        overwrite: z.boolean().optional().describe('Replace an existing file at savePath.')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async (input) => {
      const target = decodeOptionalTarget(input)
      if (!target.ok) return toolError(target.error)
      const fullPage = input.fullPage === true
      if (fullPage && target.value !== null) {
        return toolError('fullPage takes the whole page; leave it out for an element screenshot.')
      }
      const project = resolveProjectId(
        input.projectId,
        await deps.activeWorkspace(),
        deps.openProjectIds()
      )
      if (!project.ok) return toolError(project.error)

      // A path the save would refuse fails before the capture.
      let root: string | null = null
      if (input.savePath !== undefined) {
        root = await deps.projectRoot(project.value)
        if (root === null)
          return toolError("The project's folder is unknown; savePath cannot be used.")
        try {
          await checkScreenshotPath({
            root,
            savePath: input.savePath,
            overwrite: input.overwrite === true
          })
        } catch (cause) {
          if (cause instanceof ScreenshotSaveError) return toolError(cause.message)
          return toolError(`Could not use savePath: ${automationErrorMessage(cause)}`)
        }
      }

      let shot: Capture
      try {
        shot = await deps.sessions.run(
          project.value,
          (page) => capture(page, target.value, fullPage),
          { timeoutMs: SCREENSHOT_TIMEOUT_MS + RUN_GRACE_MS }
        )
      } catch (cause) {
        return toolError(automationErrorMessage(cause))
      }
      const size = pngSize(shot.bytes)
      const lines = [
        `Screenshot of ${shot.label}: ${size ? `${size.width}×${size.height}` : 'unknown size'} CSS pixels, ${shot.bytes.length} bytes.`
      ]
      if (shot.cut)
        lines.push(`The page is larger; it was cut to ${MAX_SCREENSHOT_SIDE} px per side.`)

      if (input.savePath !== undefined && root !== null) {
        try {
          const saved = await saveScreenshot({
            root,
            savePath: input.savePath,
            bytes: shot.bytes,
            overwrite: input.overwrite === true
          })
          lines.push(`Saved to ${saved}.`)
        } catch (cause) {
          if (cause instanceof ScreenshotSaveError) return toolError(cause.message)
          return toolError(`Could not save the screenshot: ${automationErrorMessage(cause)}`)
        }
      }

      if (shot.bytes.length > MAX_INLINE_SCREENSHOT_BYTES) {
        lines.push(
          'The image is too large to return inline; take the viewport or one element, or pass savePath.'
        )
        return { content: [{ type: 'text', text: lines.join('\n') }] }
      }
      return {
        content: [
          { type: 'text', text: lines.join('\n') },
          { type: 'image', data: shot.bytes.toString('base64'), mimeType: 'image/png' }
        ]
      }
    }
  )

  server.registerTool(
    'preview_console',
    {
      title: 'Read the console',
      description:
        "Reads the console messages of the project's page, oldest first, including uncaught " +
        'errors. Pass the returned cursor as since to read only newer ones. dbrowser keeps the ' +
        `last ${DEFAULT_CONSOLE_CAPACITY} messages per project (since the browser opened, ` +
        'across navigations); dropped reports older ones that did not fit. Reading never ' +
        'changes the log; use preview_console_clear to forget messages you handled.',
      inputSchema: {
        projectId,
        level: consoleLevel
          .optional()
          .describe('Only messages at or above this level (debug < info < warning < error).'),
        since: z.number().int().min(0).optional().describe('A cursor from an earlier call.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_CONSOLE_LIMIT)
          .optional()
          .describe(`At most this many messages (default ${DEFAULT_CONSOLE_LIMIT}).`)
      },
      outputSchema: {
        projectId: z.string(),
        entries: z.array(consoleEntryOutput),
        cursor: z.number().describe('Pass as since to read newer messages.'),
        more: z.boolean().describe('Whether more messages after cursor are waiting.'),
        dropped: z.number().describe('Messages after since that the full buffer dropped.')
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
    },
    async (input) => {
      const project = resolveProjectId(
        input.projectId,
        await deps.activeWorkspace(),
        deps.openProjectIds()
      )
      if (!project.ok) return toolError(project.error)
      const read = fitConsoleRead(
        deps.consoles.read(project.value, {
          since: input.since,
          level: input.level,
          limit: input.limit ?? DEFAULT_CONSOLE_LIMIT
        })
      )
      const lines = read.entries.map(formatEntry)
      if (lines.length === 0) lines.push('No console messages.')
      if (read.dropped > 0) {
        lines.unshift(`${read.dropped} earlier entries were dropped (the buffer was full).`)
      }
      lines.push(
        read.more
          ? `More messages wait: call again with since: ${read.cursor}.`
          : `Cursor: ${read.cursor} (pass as since for newer messages).`
      )
      return {
        content: [{ type: 'text', text: truncateText(lines.join('\n')) }],
        structuredContent: { projectId: project.value, ...read, entries: [...read.entries] }
      }
    }
  )

  server.registerTool(
    'preview_console_clear',
    {
      title: 'Clear console messages',
      description:
        "Forgets console messages of the project's page up to and including the sequence " +
        'number through (the #seq of the last message you handled, or the cursor of your last ' +
        'preview_console call). With level, only messages at or above it are forgotten, so ' +
        'messages a level-filtered read skipped stay. Newer messages always stay.',
      inputSchema: {
        projectId,
        through: z
          .number()
          .int()
          .min(0)
          .describe('Forget messages numbered up to and including this one.'),
        level: consoleLevel
          .optional()
          .describe('Only forget messages at or above this level; pass the level you read with.')
      },
      outputSchema: {
        projectId: z.string(),
        cleared: z.number().describe('How many messages were forgotten.')
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async (input) => {
      const project = resolveProjectId(
        input.projectId,
        await deps.activeWorkspace(),
        deps.openProjectIds()
      )
      if (!project.ok) return toolError(project.error)
      const newest = deps.consoles.newestSeq(project.value)
      if (input.through > newest) {
        return toolError(
          `through ${input.through} is past the newest message (#${newest}); pass a sequence ` +
            'number or cursor that preview_console returned.'
        )
      }
      const cleared = deps.consoles.clear(project.value, {
        through: input.through,
        level: input.level
      })
      return {
        content: [
          {
            type: 'text',
            text: `Forgot ${cleared} console ${cleared === 1 ? 'message' : 'messages'} up to #${input.through}.`
          }
        ],
        structuredContent: { projectId: project.value, cleared }
      }
    }
  )
}
