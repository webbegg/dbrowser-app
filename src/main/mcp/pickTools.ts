/**
 * `preview_picked_element`: the element the user last picked in a project's
 * browser (the toolbar's "Pick element"), so the user can point an agent at
 * something on the page. Read-only: it answers what main stored when the
 * pick arrived and never touches the page or the debugger. `projectId`
 * defaults to the project dbrowser shows; a project without a pick gets a
 * plain "nothing picked yet" answer, not an error.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import * as z from 'zod'

import { MAX_MCP_PROJECT_ID_LENGTH } from '@shared/contracts/mcp'
import type { PickedElement } from '@shared/contracts/pick'
import { formatPickedElement } from '../preview/elementPick'

export interface PickToolDependencies {
  /** The project's latest pick, or null. */
  readonly latest: (projectId: string) => PickedElement | null
  /** The project the window shows, or `null`. */
  readonly activeProjectId: () => string | null
}

const source = z
  .object({ file: z.string(), line: z.number(), column: z.number().nullable() })
  .nullable()

const pickedElement = z.object({
  projectId: z.string(),
  url: z.string(),
  pickedAt: z.string().describe('When the user picked it (ISO 8601).'),
  selector: z.string().describe('A CSS selector that matched only this element when picked.'),
  tag: z.string(),
  role: z.string().nullable(),
  name: z.string().nullable().describe('The accessible name, when known.'),
  text: z.string().describe('Visible text, whitespace collapsed and cut.'),
  box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  components: z
    .array(z.object({ name: z.string(), source }))
    .describe('React components rendering it, nearest first (empty without React).'),
  source: source.describe("The element's JSX location from React's development build.")
})

export function registerPickTools(server: McpServer, deps: PickToolDependencies): void {
  server.registerTool(
    'preview_picked_element',
    {
      title: 'Picked element',
      description:
        "Returns the element the user last picked in the project's browser with dbrowser's " +
        '"Pick element" toolbar button: a unique CSS selector (usable as selector in the other ' +
        'preview tools), tag, role, accessible name, text, box, URL and, on React pages, the ' +
        'component chain with source locations when available. Data comes from the page.',
      inputSchema: {
        projectId: z
          .string()
          .min(1)
          .max(MAX_MCP_PROJECT_ID_LENGTH)
          .optional()
          .describe('A dbrowser project id. Defaults to the project dbrowser shows.')
      },
      outputSchema: { projectId: z.string(), picked: pickedElement.nullable() },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
    },
    ({ projectId: requested }): CallToolResult => {
      const projectId = requested ?? deps.activeProjectId()
      if (projectId === null) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'dbrowser is not showing a project. Pass projectId; preview_status lists them.'
            }
          ]
        }
      }
      const picked = deps.latest(projectId)
      const text =
        picked === null
          ? `Nothing picked yet in project "${projectId}". Ask the user to click "Pick element" ` +
            "in dbrowser's browser toolbar, then click the element on the page."
          : formatPickedElement(picked)
      return {
        content: [{ type: 'text', text }],
        structuredContent: { projectId, picked }
      }
    }
  )
}
