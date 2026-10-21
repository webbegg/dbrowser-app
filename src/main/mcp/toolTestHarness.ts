/**
 * Test support for the MCP tool modules: a stand-in `McpServer` that keeps
 * each registered handler, so tests call a tool's handler directly without
 * a transport. Inputs are passed as the handler receives them after zod
 * parsing; schema validation itself is the SDK's and is covered by smokes.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

type Handler = (input: Record<string, unknown>) => Promise<CallToolResult>

export interface ToolHarness {
  readonly server: McpServer
  /** Calls the registered tool `name` with `input`. */
  call(name: string, input?: Record<string, unknown>): Promise<CallToolResult>
  /** The registered tool names, in registration order. */
  names(): string[]
}

export function createToolHarness(): ToolHarness {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      handlers.set(name, handler)
    }
  } as unknown as McpServer
  return {
    server,
    call: (name, input = {}) => {
      const handler = handlers.get(name)
      if (!handler) throw new Error(`No tool ${name} was registered.`)
      return handler(input)
    },
    names: () => [...handlers.keys()]
  }
}

/** The text of a tool result's text items, joined by newlines. */
export function resultText(result: CallToolResult): string {
  return result.content
    .map((item) => (item.type === 'text' ? item.text : ''))
    .filter((text) => text !== '')
    .join('\n')
}
