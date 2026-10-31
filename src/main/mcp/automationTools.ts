/**
 * The MCP tools that drive a project's embedded browser with Playwright:
 * navigate, snapshot, click, type, press, hover, select, scroll, evaluate
 * and wait_for. Each acts on the active workspace only: an optional
 * `projectId` may name it, and any other project is refused
 * (`resolveProjectId`). Calls run through the project's automation session
 * (`automationSessions.ts`), so calls of one project never interleave and
 * the session outlives the per-request `McpServer` these tools register on.
 *
 * Elements are targeted by a `ref` from the latest `preview_snapshot` or by
 * a Playwright selector (`automationToolInputs.ts` decodes both). Navigation
 * follows the preview's own URL policy. Failures are tool errors
 * (`isError: true`) worded for the agent, e.g. when DevTools hold the page.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Locator, Page } from 'playwright-core'
import * as z from 'zod'

import { MAX_MCP_PROJECT_ID_LENGTH } from '@shared/contracts/mcp'
import type { AutomationSessions } from '../automation/automationSessions'
import {
  DEFAULT_ACTION_TIMEOUT_MS,
  MAX_WAIT_TIMEOUT_MS,
  automationErrorMessage,
  decodeNavigateUrl,
  decodeScroll,
  decodeTarget,
  decodeWaitFor,
  resolveProjectId,
  serializeEvaluateValue,
  truncateText,
  type ElementTarget,
  type McpActiveWorkspace
} from './automationToolInputs'

export interface AutomationToolDependencies {
  /** The projects with an open browser. */
  readonly openProjectIds: () => ReadonlyArray<string>
  /** The active workspace, or `null` for none. */
  readonly activeWorkspace: () => Promise<McpActiveWorkspace | null>
  /** The automation sessions main keeps for the whole app run. */
  readonly sessions: Pick<AutomationSessions<Page>, 'run'>
}

/** Time past a call's own Playwright timeout before the session is reset. */
const RUN_GRACE_MS = 5_000
const MAX_TEXT_INPUT_LENGTH = 10_000
const MAX_EXPRESSION_LENGTH = 100_000

const projectId = z
  .string()
  .min(1)
  .max(MAX_MCP_PROJECT_ID_LENGTH)
  .optional()
  .describe(
    "The active workspace's project id. Omit it to drive the active workspace; any other " +
      'project is refused.'
  )
const ref = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe('An element ref from the latest preview_snapshot, such as e12.')
const selector = z
  .string()
  .min(1)
  .max(2_000)
  .optional()
  .describe('A Playwright selector, such as role=button[name="Save"], text=Sign in or #email.')
const targetShape = { projectId, ref, selector }

function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

/** The Playwright locator of an element target. */
export function locate(page: Page, target: ElementTarget): Locator {
  return target.kind === 'ref' ? page.getByRef(target.ref) : page.locator(target.selector)
}

/** An element target as tool results name it. */
export function describeTarget(target: ElementTarget): string {
  return target.kind === 'ref' ? `ref ${target.ref}` : `selector ${target.selector}`
}

export function registerAutomationTools(server: McpServer, deps: AutomationToolDependencies): void {
  /** Runs `action` on the resolved project's page; any failure becomes a tool error. */
  const drive = async (
    requested: string | undefined,
    action: (page: Page) => Promise<string>,
    timeoutMs = DEFAULT_ACTION_TIMEOUT_MS
  ): Promise<CallToolResult> => {
    const project = resolveProjectId(requested, await deps.activeWorkspace(), deps.openProjectIds())
    if (!project.ok) return toolError(project.error)
    try {
      const text = await deps.sessions.run(project.value, action, {
        timeoutMs: timeoutMs + RUN_GRACE_MS
      })
      return textResult(text)
    } catch (cause) {
      return toolError(automationErrorMessage(cause))
    }
  }

  server.registerTool(
    'preview_navigate',
    {
      title: 'Navigate the browser',
      description:
        "Loads an absolute http(s) URL in the project's embedded browser and waits for the load " +
        'event. Other schemes are refused, as in the browser itself.',
      inputSchema: {
        projectId,
        url: z.string().min(1).max(8_192).describe('An absolute http:// or https:// URL.')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async (input) => {
      const url = decodeNavigateUrl(input.url)
      if (!url.ok) return toolError(url.error)
      return drive(input.projectId, async (page) => {
        const response = await page.goto(url.value, { waitUntil: 'load' })
        const status = response ? ` (HTTP ${response.status()})` : ''
        return `Loaded ${page.url()}${status}\nTitle: ${await page.title()}`
      })
    }
  )

  server.registerTool(
    'preview_snapshot',
    {
      title: 'Read the page',
      description:
        "Returns the page's accessibility snapshot (Playwright aria snapshot, AI mode) with " +
        'element refs like [ref=e12]. Pass a ref as `ref` to the other tools; refs only resolve ' +
        'against the latest snapshot, so take a new one after the page changes.',
      inputSchema: { projectId },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async (input) =>
      drive(input.projectId, async (page) => {
        const snapshot = await page.ariaSnapshot({ mode: 'ai' })
        return truncateText(`URL: ${page.url()}\nTitle: ${await page.title()}\n\n${snapshot}`)
      })
  )

  server.registerTool(
    'preview_click',
    {
      title: 'Click an element',
      description:
        'Clicks exactly one element, given by ref (from preview_snapshot) or selector. ' +
        'Set doubleClick for a double click.',
      inputSchema: {
        ...targetShape,
        doubleClick: z.boolean().optional().describe('Double-click instead of a single click.')
      },
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) => {
      const target = decodeTarget(input)
      if (!target.ok) return toolError(target.error)
      return drive(input.projectId, async (page) => {
        const locator = locate(page, target.value)
        if (input.doubleClick) await locator.dblclick()
        else await locator.click()
        return `Clicked ${describeTarget(target.value)}.`
      })
    }
  )

  server.registerTool(
    'preview_type',
    {
      title: 'Type into an element',
      description:
        'Replaces the text of one input, textarea or contenteditable element, given by ref or ' +
        'selector. Set submit to press Enter afterwards.',
      inputSchema: {
        ...targetShape,
        text: z.string().max(MAX_TEXT_INPUT_LENGTH).describe('The text to enter.'),
        submit: z.boolean().optional().describe('Press Enter after typing.')
      },
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) => {
      const target = decodeTarget(input)
      if (!target.ok) return toolError(target.error)
      return drive(input.projectId, async (page) => {
        const locator = locate(page, target.value)
        await locator.fill(input.text)
        if (input.submit) await locator.press('Enter')
        return `Typed ${input.text.length} characters into ${describeTarget(target.value)}${input.submit ? ' and pressed Enter' : ''}.`
      })
    }
  )

  server.registerTool(
    'preview_press',
    {
      title: 'Press a key',
      description:
        'Presses a key or chord, such as Enter, Escape, ArrowDown or Control+A, on the element ' +
        'given by ref or selector, or on the focused element when neither is given.',
      inputSchema: {
        ...targetShape,
        key: z.string().min(1).max(100).describe('A Playwright key, such as Enter or Shift+Tab.')
      },
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) => {
      const hasTarget = input.ref !== undefined || input.selector !== undefined
      const target = hasTarget ? decodeTarget(input) : null
      if (target && !target.ok) return toolError(target.error)
      return drive(input.projectId, async (page) => {
        if (target?.ok) {
          await locate(page, target.value).press(input.key)
          return `Pressed ${input.key} on ${describeTarget(target.value)}.`
        }
        await page.keyboard.press(input.key)
        return `Pressed ${input.key}.`
      })
    }
  )

  server.registerTool(
    'preview_hover',
    {
      title: 'Hover an element',
      description:
        'Moves the mouse over one element, given by ref or selector, to reveal menus and tooltips.',
      inputSchema: targetShape,
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) => {
      const target = decodeTarget(input)
      if (!target.ok) return toolError(target.error)
      return drive(input.projectId, async (page) => {
        await locate(page, target.value).hover()
        return `Hovered ${describeTarget(target.value)}.`
      })
    }
  )

  server.registerTool(
    'preview_select',
    {
      title: 'Choose select options',
      description:
        'Chooses options in one native <select>, given by ref or selector, by option value or ' +
        'label. Custom dropdowns are not <select>: click them open and click the option.',
      inputSchema: {
        ...targetShape,
        values: z
          .array(z.string().max(1_000))
          .min(1)
          .max(100)
          .describe('Option values or labels; several for a multiple select.')
      },
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) => {
      const target = decodeTarget(input)
      if (!target.ok) return toolError(target.error)
      return drive(input.projectId, async (page) => {
        const selected = await locate(page, target.value).selectOption(input.values)
        return `Selected ${JSON.stringify(selected)} in ${describeTarget(target.value)}.`
      })
    }
  )

  server.registerTool(
    'preview_scroll',
    {
      title: 'Scroll',
      description:
        'Scrolls the page by deltaX/deltaY CSS pixels (positive is right/down). With ref or ' +
        'selector, scrolls that element into view, or scrolls inside it by the delta.',
      inputSchema: {
        ...targetShape,
        deltaX: z.number().optional().describe('Horizontal CSS pixels; positive scrolls right.'),
        deltaY: z.number().optional().describe('Vertical CSS pixels; positive scrolls down.')
      },
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) => {
      const scroll = decodeScroll(input)
      if (!scroll.ok) return toolError(scroll.error)
      const { target, deltaX, deltaY } = scroll.value
      return drive(input.projectId, async (page) => {
        if (target === null) {
          const [x, y] = await page.evaluate(
            ([left, top]) => {
              window.scrollBy({ left, top, behavior: 'instant' })
              return [window.scrollX, window.scrollY]
            },
            [deltaX, deltaY]
          )
          return `Scrolled the page to x=${x}, y=${y}.`
        }
        const locator = locate(page, target)
        if (deltaX === 0 && deltaY === 0) {
          await locator.scrollIntoViewIfNeeded()
          return `Scrolled ${describeTarget(target)} into view.`
        }
        const [x, y] = await locator.evaluate(
          (element, [left, top]) => {
            element.scrollBy({ left, top, behavior: 'instant' })
            return [element.scrollLeft, element.scrollTop]
          },
          [deltaX, deltaY]
        )
        return `Scrolled inside ${describeTarget(target)} to x=${x}, y=${y}.`
      })
    }
  )

  server.registerTool(
    'preview_evaluate',
    {
      title: 'Evaluate JavaScript',
      description:
        'Evaluates a JavaScript expression or function source in the page, such as ' +
        'document.title or () => [...document.querySelectorAll("li")].length, and returns its ' +
        'value as JSON text. Promises are awaited. The code may change the page.',
      inputSchema: {
        projectId,
        expression: z
          .string()
          .min(1)
          .max(MAX_EXPRESSION_LENGTH)
          .describe('A JavaScript expression or function source.')
      },
      annotations: { readOnlyHint: false, openWorldHint: false }
    },
    async (input) =>
      drive(input.projectId, async (page) => {
        // Playwright evaluates a string as an expression and returns a
        // function value as is; evaluating it here calls function sources too.
        // This page function runs through CDP (`Runtime.callFunctionOn`), and
        // the `eval` it makes synchronously is exempt from the page's CSP
        // (`script-src` without 'unsafe-eval', Trusted Types), as Playwright's
        // own string evaluation is; the automation smoke checks a strict page.
        const value: unknown = await page.evaluate((source) => {
          const result: unknown = globalThis.eval(source)
          return typeof result === 'function' ? (result as () => unknown)() : result
        }, input.expression)
        return truncateText(serializeEvaluateValue(value))
      })
  )

  server.registerTool(
    'preview_wait_for',
    {
      title: 'Wait for the page',
      description:
        'Waits until every given condition holds: an element (ref or selector) reaches `state` ' +
        '(visible by default), `text` is visible, and the URL matches `url` (a glob such as ' +
        `**/done). Times out after timeoutMs (default ${DEFAULT_ACTION_TIMEOUT_MS}, ` +
        `at most ${MAX_WAIT_TIMEOUT_MS}).`,
      inputSchema: {
        ...targetShape,
        state: z
          .enum(['visible', 'hidden', 'attached', 'detached'])
          .optional()
          .describe('The element state to wait for; visible by default.'),
        text: z.string().min(1).max(1_000).optional().describe('Text that must become visible.'),
        url: z.string().min(1).max(8_192).optional().describe('A URL or glob the page must reach.'),
        timeoutMs: z.number().positive().optional().describe('How long to wait, in milliseconds.')
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async (input) => {
      const wait = decodeWaitFor(input)
      if (!wait.ok) return toolError(wait.error)
      const { target, state, text, url, timeoutMs } = wait.value
      return drive(
        input.projectId,
        async (page) => {
          const deadline = Date.now() + timeoutMs
          const remaining = (): number => Math.max(1, deadline - Date.now())
          const met: string[] = []
          if (target !== null) {
            await locate(page, target).waitFor({ state, timeout: remaining() })
            met.push(`${describeTarget(target)} is ${state}`)
          }
          if (text !== null) {
            await page.getByText(text).first().waitFor({ state: 'visible', timeout: remaining() })
            met.push(`"${text}" is visible`)
          }
          if (url !== null) {
            await page.waitForURL(url, { timeout: remaining() })
            met.push(`the URL is ${page.url()}`)
          }
          return `Done: ${met.join('; ')}.`
        },
        timeoutMs
      )
    }
  )
}
