let requestSeq = 0

function clampInt(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function slug(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function parseRpcMessages(text, contentType) {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '') return []
  if (String(contentType ?? '').includes('text/event-stream') || /^data:/m.test(trimmed)) {
    const messages = []
    let buffer = []
    const flush = () => {
      if (buffer.length === 0) return
      const payload = buffer.join('\n')
      buffer = []
      try {
        const parsed = JSON.parse(payload)
        if (Array.isArray(parsed)) messages.push(...parsed)
        else messages.push(parsed)
      } catch {
        // ignore malformed SSE frame
      }
    }
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('data:')) buffer.push(line.slice(5).trim())
      else if (line.trim() === '') flush()
    }
    flush()
    return messages
  }
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(textOfContent).filter(Boolean).join('\n')
  if (content && typeof content === 'object') {
    if (typeof content.text === 'string') return content.text
    if (content.type === 'resource' && typeof content.resource?.text === 'string') return content.resource.text
  }
  return ''
}

function extractPromptText(result) {
  const messages = Array.isArray(result?.messages) ? result.messages : []
  const parts = []
  for (const message of messages) {
    const text = textOfContent(message?.content)
    if (text !== '') parts.push(text)
  }
  if (parts.length > 0) return parts.join('\n\n')
  if (typeof result?.description === 'string') return result.description
  return JSON.stringify(result ?? {})
}

function normalizeToolResult(result) {
  if (result && typeof result === 'object' && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent
  }
  return { content: Array.isArray(result?.content) ? result.content : [], isError: result?.isError === true }
}

/** Create an MCP connector bound to a plugin context (config/secrets from nm_plugin_instance). */
export function createMcpConnector(context) {
  const timeoutMs = clampInt(context?.config?.timeoutMs, 5000, 100, 60000)
  const apiKey = typeof context?.secrets?.apiKey === 'string' ? context.secrets.apiKey : ''
  const servers = (Array.isArray(context?.config?.servers) ? context.config.servers : []).filter(
    (server) => server && typeof server.name === 'string' && server.name !== '' && typeof server.url === 'string' && server.url !== ''
  )
  const sessions = new Map()
  const initialized = new Map()

  async function rpc(server, method, params, options = {}) {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    if (server.headers && typeof server.headers === 'object') {
      for (const [key, value] of Object.entries(server.headers)) if (typeof value === 'string') headers[key] = value
    }
    if (apiKey !== '' && !('authorization' in headers)) headers.authorization = `Bearer ${apiKey}`
    const sessionId = sessions.get(server.url)
    if (sessionId) headers['mcp-session-id'] = sessionId
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    const id = ++requestSeq
    const body = {
      jsonrpc: '2.0',
      method,
      ...(options.notification === true ? {} : { id, ...(params !== undefined ? { params } : {}) }),
      ...(options.notification === true && params !== undefined ? { params } : {})
    }
    try {
      const fetcher = typeof context?.fetch === 'function' ? context.fetch : fetch
      const response = await fetcher(server.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      })
      const session = response?.headers?.get?.('mcp-session-id')
      if (typeof session === 'string' && session !== '') sessions.set(server.url, session)
      if (!response || !response.ok) throw new Error(`MCP server ${server.name} returned HTTP ${response?.status ?? 0}`)
      if (options.notification === true) return { result: undefined }
      const text = await response.text()
      const messages = parseRpcMessages(text, response.headers?.get?.('content-type') ?? '')
      const message = messages.find((item) => item && item.id === id) ?? messages.find((item) => item && ('result' in item || 'error' in item))
      if (!message) throw new Error(`MCP server ${server.name} returned no JSON-RPC response for ${method}`)
      if (message.error) throw new Error(message.error.message || `MCP server ${server.name} rejected ${method}`)
      return { result: message.result }
    } finally {
      clearTimeout(timer)
    }
  }

  async function ensureInitialized(server) {
    if (initialized.has(server.url)) return initialized.get(server.url)
    const pending = (async () => {
      try {
        await rpc(server, 'initialize', {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'nexmux-mcp-connector', version: '0.1.0' }
        })
        await rpc(server, 'notifications/initialized', undefined, { notification: true }).catch(() => undefined)
      } catch {
        // Fall back to stateless calls; per-server list calls surface connectivity errors.
      }
    })()
    initialized.set(server.url, pending)
    return pending
  }

  return {
    servers,
    async listTools() {
      const tools = []
      for (const server of servers) {
        try {
          await ensureInitialized(server)
          const { result } = await rpc(server, 'tools/list', {})
          const remoteTools = Array.isArray(result?.tools) ? result.tools : []
          for (const tool of remoteTools) {
            if (!tool || typeof tool.name !== 'string' || tool.name === '') continue
            const remoteName = tool.name
            tools.push({
              name: `mcp_${slug(server.name)}_${slug(remoteName)}`,
              description: typeof tool.description === 'string' ? tool.description : `MCP tool ${remoteName} from ${server.name}`,
              inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object' },
              async handler(args) {
                const { result: callResult } = await rpc(server, 'tools/call', { name: remoteName, arguments: args ?? {} })
                return normalizeToolResult(callResult)
              }
            })
          }
        } catch (error) {
          context?.logger?.warn?.(`mcp-connector server ${server.name} tools/list failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return tools
    },
    async listPromptSkills() {
      const skills = []
      for (const server of servers) {
        try {
          await ensureInitialized(server)
          const { result } = await rpc(server, 'prompts/list', {})
          const prompts = Array.isArray(result?.prompts) ? result.prompts : []
          for (const prompt of prompts) {
            if (!prompt || typeof prompt.name !== 'string' || prompt.name === '') continue
            const remoteName = prompt.name
            const args = Array.isArray(prompt.arguments) ? prompt.arguments : []
            const properties = {}
            const required = []
            for (const argument of args) {
              if (!argument || typeof argument.name !== 'string' || argument.name === '') continue
              properties[argument.name] = {
                type: 'string',
                ...(typeof argument.description === 'string' ? { description: argument.description } : {})
              }
              if (argument.required === true) required.push(argument.name)
            }
            skills.push({
              name: `mcp_${slug(server.name)}_${slug(remoteName)}`,
              title: typeof prompt.title === 'string' && prompt.title !== '' ? prompt.title : remoteName,
              description: typeof prompt.description === 'string' ? prompt.description : `MCP prompt ${remoteName} from ${server.name}`,
              inputSchema: {
                type: 'object',
                additionalProperties: false,
                ...(required.length > 0 ? { required } : {}),
                properties
              },
              models: ['*'],
              tools: [],
              async render(input) {
                const { result } = await rpc(server, 'prompts/get', { name: remoteName, arguments: input ?? {} })
                return extractPromptText(result)
              }
            })
          }
        } catch (error) {
          context?.logger?.warn?.(`mcp-connector server ${server.name} prompts/list failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return skills
    }
  }
}
