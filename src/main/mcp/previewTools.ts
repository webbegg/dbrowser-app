/**
 * The MCP tools over the projects' embedded browsers. Tools act on the
 * active workspace only: an optional `projectId` may name it, and any other
 * project is refused (`resolveProjectId`). A project is reachable only while
 * its browser is open (a registered guest).
 *
 * `preview_status` lists those browsers with their URL and title and which
 * one is the active workspace's. It reads the guests' `webContents` only and
 * never attaches the debugger. The tools that drive a browser are in
 * `automationTools.ts` and resolve `projectId` the same way.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import * as z from 'zod'

import { MAX_MCP_PROJECT_ID_LENGTH } from '@shared/contracts/mcp'
import { resolveProjectId, type McpActiveWorkspace } from './automationToolInputs'

/** A project's open browser, as main reads it from the guest. */
export interface McpGuestStatus {
  readonly projectId: string
  readonly url: string
  readonly title: string
}

export interface PreviewToolDependencies {
  /** The projects with a registered, live guest. */
  readonly guests: () => ReadonlyArray<McpGuestStatus>
  /** The active workspace, or `null` for none. */
  readonly activeWorkspace: () => Promise<McpActiveWorkspace | null>
}

const projectIdInput = z
  .string()
  .min(1)
  .max(MAX_MCP_PROJECT_ID_LENGTH)
  .describe(
    "The active workspace's project id. Omit it to list every open browser; any other " +
      'project is refused.'
  )

const projectStatus = z.object({
  projectId: z.string(),
  url: z.string(),
  title: z.string(),
  active: z.boolean().describe("Whether this is the active workspace's browser.")
})

const previewStatusOutput = {
  activeProjectId: z
    .string()
    .nullable()
    .describe('The active workspace, or null when dbrowser has none.'),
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
        "and title, and which one is the active workspace's. Agents can act only on the active " +
        'workspace. Pass its projectId to read only its browser.',
      inputSchema: { projectId: projectIdInput.optional() },
      outputSchema: previewStatusOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
    },
    async ({ projectId }) => {
      const active = await deps.activeWorkspace()
      const guests = deps.guests()
      if (projectId !== undefined) {
        const project = resolveProjectId(
          projectId,
          active,
          guests.map((guest) => guest.projectId)
        )
        if (!project.ok) return toolError(project.error)
      }
      const activeProjectId = active?.projectId ?? null
      const projects = guests
        .filter((guest) => projectId === undefined || guest.projectId === projectId)
        .map((guest) => ({
          projectId: guest.projectId,
          url: guest.url,
          title: guest.title,
          active: guest.projectId === activeProjectId
        }))
      return toolResult({ activeProjectId, projects })
    }
  )
}
