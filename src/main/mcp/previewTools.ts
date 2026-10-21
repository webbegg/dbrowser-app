/**
 * The MCP tools over the projects' embedded browsers. Tools are scoped by
 * `projectId`; a project is reachable only while the user has its browser
 * open (a registered guest).
 *
 * `preview_status` lists those browsers with their URL and title and which
 * project the window shows. It reads the guests' `webContents` only and never
 * attaches the debugger. The tools that drive a browser are in
 * `automationTools.ts` and resolve `projectId` the same way.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import * as z from 'zod'

import { MAX_MCP_PROJECT_ID_LENGTH } from '@shared/contracts/mcp'

/** A project's open browser, as main reads it from the guest. */
export interface McpGuestStatus {
  readonly projectId: string
  readonly url: string
  readonly title: string
}

export interface PreviewToolDependencies {
  /** The projects with a registered, live guest. */
  readonly guests: () => ReadonlyArray<McpGuestStatus>
  /** The project the window shows, or `null`. */
  readonly activeProjectId: () => string | null
}

const projectIdInput = z
  .string()
  .min(1)
  .max(MAX_MCP_PROJECT_ID_LENGTH)
  .describe('A dbrowser project id. Omit it to list every open browser.')

const projectStatus = z.object({
  projectId: z.string(),
  url: z.string(),
  title: z.string(),
  active: z.boolean().describe('Whether dbrowser currently shows this project.')
})

const previewStatusOutput = {
  activeProjectId: z
    .string()
    .nullable()
    .describe('The project dbrowser currently shows, or null outside a project.'),
  projects: z.array(projectStatus)
}

type PreviewStatus = {
  activeProjectId: string | null
  projects: Array<z.infer<typeof projectStatus>>
}

function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

function toolResult(value: PreviewStatus): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value
  }
}

export function registerPreviewTools(server: McpServer, deps: PreviewToolDependencies): void {
  server.registerTool(
    'preview_status',
    {
      title: 'Browser status',
      description:
        "Lists the projects whose embedded browser is open in dbrowser, with each page's URL " +
        'and title, and which project dbrowser currently shows. Pass projectId to read one project.',
      inputSchema: { projectId: projectIdInput.optional() },
      outputSchema: previewStatusOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
    },
    ({ projectId }) => {
      const activeProjectId = deps.activeProjectId()
      const projects = deps
        .guests()
        .filter((guest) => projectId === undefined || guest.projectId === projectId)
        .map((guest) => ({
          projectId: guest.projectId,
          url: guest.url,
          title: guest.title,
          active: guest.projectId === activeProjectId
        }))
      if (projectId !== undefined && projects.length === 0) {
        return toolError(
          `No open browser for project "${projectId}". ` +
            'Call preview_status without projectId to list the open ones.'
        )
      }
      return toolResult({ activeProjectId, projects })
    }
  )
}
