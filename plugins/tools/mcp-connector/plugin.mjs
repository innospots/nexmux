import { createMcpConnector } from './lib/mcp-client.mjs'

/** Dynamic MCP tools mapped from configured servers into the plugin tool registry. */
export function tools(context) {
  return createMcpConnector(context).listTools()
}

/** Dynamic MCP prompts mapped from configured servers into the prompt skill registry. */
export function promptSkills(context) {
  return createMcpConnector(context).listPromptSkills()
}

export function diagnostics(context) {
  const servers = Array.isArray(context?.config?.servers) ? context.config.servers : []
  return {
    servers: servers.map((server) => ({ name: server?.name ?? '', url: server?.url ?? '', transport: server?.transport ?? 'streamable-http' })),
    timeoutMs: context?.config?.timeoutMs ?? 5000,
    hasApiKey: typeof context?.secrets?.apiKey === 'string' && context.secrets.apiKey.length > 0
  }
}
