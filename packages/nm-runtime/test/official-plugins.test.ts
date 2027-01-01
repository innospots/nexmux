import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { PluginHost, PluginHostError } from '../src/index.js'

const officialPluginsDir = fileURLToPath(new URL('../../../plugins', import.meta.url))
const originalFetch = globalThis.fetch
const tempDirs: string[] = []

afterEach(() => {
  globalThis.fetch = originalFetch
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function jsonResponse(value: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json', ...headers } })
}

describe('Official tool/skill plugins', () => {
  it('loads the locked official catalog, configures/authorizes web-search, invokes it and unregisters on disable', async () => {
    const host = new PluginHost({ pluginsDir: officialPluginsDir, verifyLock: true })
    await host.load()
    const list = host.list()
    expect(list.map((item) => item.id).sort()).toEqual([
      'default-providers',
      'mcp-connector',
      'privacy-search',
      'prompt-skills',
      'tools',
      'web-search'
    ])
    expect(list.every((item) => item.status === 'LOADED' && item.error === null)).toBe(true)
    expect(host.tools().map((tool) => tool.qualifiedName).sort()).toEqual([
      'privacy-search:privacy_search',
      'tools:current_time',
      'tools:json_format',
      'tools:text_stats',
      'web-search:web_search'
    ])
    expect(host.promptSkills().map((skill) => skill.qualifiedName).sort()).toEqual([
      'prompt-skills:code-review',
      'prompt-skills:summarize',
      'prompt-skills:support-reply'
    ])

    const configured = await host.setup('web-search', {
      config: { provider: 'tavily', maxResults: 3 },
      secrets: { apiKey: 'tvly-setup-secret' }
    })
    expect(configured).toMatchObject({ status: 'CONFIGURED', secretKeys: ['apiKey'], tools: 1, promptSkills: 0 })
    expect(JSON.stringify(configured)).not.toContain('tvly-setup-secret')
    const authorized = await host.authorize('web-search', { method: 'apiKey', apiKey: 'tvly-auth-secret' })
    expect(authorized.auth).toMatchObject({ method: 'apiKey', authorized: true })

    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), ...(init !== undefined ? { init } : {}) })
      return jsonResponse({ results: [{ title: 'Nexmux', url: 'https://nexmux.local/docs', content: 'Gateway docs' }] })
    }) as typeof fetch
    const result = await host.invokeTool('web-search:web_search', { query: 'nexmux gateway' })
    expect(result).toEqual({
      query: 'nexmux gateway',
      provider: 'tavily',
      results: [{ title: 'Nexmux', url: 'https://nexmux.local/docs', snippet: 'Gateway docs' }]
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.tavily.com/search')
    expect(JSON.parse(String(calls[0]!.init?.body))).toMatchObject({
      api_key: 'tvly-auth-secret',
      query: 'nexmux gateway',
      max_results: 3
    })
    await expect(host.invokeTool('web-search:web_search', { query: '' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_VALIDATION'
    )

    await host.setStatus('web-search', 'DISABLED')
    expect(host.tools().some((tool) => tool.pluginId === 'web-search')).toBe(false)
    await expect(host.invokeTool('web-search:web_search', { query: 'x' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_TOOL_NOT_FOUND'
    )
  })

  it('supports privacy-search providers, validation and API key authorization', async () => {
    const host = new PluginHost({ pluginsDir: officialPluginsDir, verifyLock: true })
    await host.load()
    await expect(
      host.setup('privacy-search', { config: { provider: 'tracking-search-engine' } })
    ).rejects.toSatisfy((error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_VALIDATION')
    await host.setup('privacy-search', {
      config: { provider: 'searxng', endpoint: 'https://searx.local', maxResults: 2 },
      secrets: { apiKey: 'searx-key' }
    })
    await host.authorize('privacy-search', { method: 'apiKey', apiKey: 'searx-key' })

    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string> })
      return jsonResponse({ results: [{ title: 'Private', url: 'https://private.local', content: 'no tracking' }] })
    }) as typeof fetch
    const result = await host.invokeTool('privacy-search:privacy_search', { query: 'privacy tools' })
    expect(result).toEqual({
      query: 'privacy tools',
      provider: 'searxng',
      results: [{ title: 'Private', url: 'https://private.local', snippet: 'no tracking' }]
    })
    expect(calls[0]!.url).toBe('https://searx.local/search?q=privacy+tools&format=json')
    expect(calls[0]!.headers).toMatchObject({ 'x-api-key': 'searx-key', authorization: 'Bearer searx-key' })

    await host.setStatus('privacy-search', 'DISABLED')
    await expect(host.invokeTool('privacy-search:privacy_search', { query: 'x' })).rejects.toBeTruthy()
  })

  it('renders prompt-skills templates, filters enabledSkills and unregisters on disable', async () => {
    const host = new PluginHost({ pluginsDir: officialPluginsDir, verifyLock: true })
    await host.load()
    await host.setup('prompt-skills', { config: { enabledSkills: ['code-review', 'summarize'] } })
    expect(host.promptSkills().map((skill) => skill.name).sort()).toEqual(['code-review', 'summarize'])
    const rendered = await host.renderPromptSkill('prompt-skills:code-review', {
      language: 'typescript',
      code: 'const value = 1'
    })
    expect(rendered).toMatchObject({ name: 'code-review', qualifiedName: 'prompt-skills:code-review', pluginId: 'prompt-skills' })
    expect(rendered.text).toContain('typescript')
    expect(rendered.text).toContain('const value = 1')
    expect(rendered.text).not.toContain('{{')
    await expect(host.renderPromptSkill('prompt-skills:code-review', { language: 'typescript' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_VALIDATION'
    )
    await host.setStatus('prompt-skills', 'DISABLED')
    expect(host.promptSkills()).toHaveLength(0)
    await expect(host.renderPromptSkill('prompt-skills:code-review', { language: 'ts', code: 'x' })).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_PROMPT_SKILL_NOT_FOUND'
    )
  })

  it('maps MCP tools and prompt skills dynamically, invokes them and cleans up on disable', async () => {
    const host = new PluginHost({ pluginsDir: officialPluginsDir, verifyLock: true })
    await host.load()
    const rpcCalls: Array<{ method: string; params: Record<string, unknown>; headers: Record<string, string> }> = []
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: Record<string, unknown> }
      const headers = (init?.headers ?? {}) as Record<string, string>
      rpcCalls.push({ method: payload.method, params: payload.params ?? {}, headers })
      const base = { jsonrpc: '2.0', ...(payload.id !== undefined ? { id: payload.id } : {}) }
      if (payload.method === 'initialize') {
        return jsonResponse({ ...base, result: { protocolVersion: '2025-03-26', capabilities: {} } }, { 'mcp-session-id': 'sess-1' })
      }
      if (payload.method === 'notifications/initialized') return new Response('', { status: 202 })
      if (payload.method === 'tools/list') {
        return jsonResponse({
          ...base,
          result: {
            tools: [
              {
                name: 'echo',
                description: 'Echo text',
                inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } }
              }
            ]
          }
        })
      }
      if (payload.method === 'prompts/list') {
        return jsonResponse({
          ...base,
          result: {
            prompts: [
              {
                name: 'greet',
                title: 'Greet User',
                description: 'Greeting prompt',
                arguments: [{ name: 'name', required: true }]
              }
            ]
          }
        })
      }
      if (payload.method === 'tools/call') {
        return jsonResponse({
          ...base,
          result: { structuredContent: { echoed: (payload.params?.arguments as { text?: string } | undefined)?.text ?? '' } }
        })
      }
      if (payload.method === 'prompts/get') {
        return jsonResponse({
          ...base,
          result: {
            messages: [
              {
                role: 'user',
                content: { type: 'text', text: `Hello ${String((payload.params?.arguments as { name?: string } | undefined)?.name ?? '')}` }
              }
            ]
          }
        })
      }
      return jsonResponse({ ...base, error: { code: -32601, message: `unknown method ${payload.method}` } })
    }) as typeof fetch

    await host.setup('mcp-connector', {
      config: {
        servers: [{ name: 'Mock Server', url: 'https://mcp.local/rpc', transport: 'streamable-http' }],
        timeoutMs: 2000
      },
      secrets: { apiKey: 'sk-mcp-token' }
    })
    await host.authorize('mcp-connector', { method: 'apiKey', apiKey: 'sk-mcp-token' })

    const tools = host.tools().filter((tool) => tool.pluginId === 'mcp-connector')
    expect(tools).toMatchObject([
      { name: 'mcp_mock_server_echo', qualifiedName: 'mcp-connector:mcp_mock_server_echo', description: 'Echo text' }
    ])
    const skills = host.promptSkills().filter((skill) => skill.pluginId === 'mcp-connector')
    expect(skills).toMatchObject([
      { name: 'mcp_mock_server_greet', qualifiedName: 'mcp-connector:mcp_mock_server_greet', title: 'Greet User' }
    ])

    const echoed = await host.invokeTool('mcp-connector:mcp_mock_server_echo', { text: 'from mcp' })
    expect(echoed).toEqual({ echoed: 'from mcp' })
    const rendered = await host.renderPromptSkill('mcp-connector:mcp_mock_server_greet', { name: 'Nex' })
    expect(rendered.text).toBe('Hello Nex')
    await expect(host.renderPromptSkill('mcp-connector:mcp_mock_server_greet', {})).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_VALIDATION'
    )
    const call = rpcCalls.find((item) => item.method === 'tools/call')
    expect(call?.params).toMatchObject({ name: 'echo', arguments: { text: 'from mcp' } })
    expect(rpcCalls.some((item) => item.headers.authorization === 'Bearer sk-mcp-token')).toBe(true)
    expect(rpcCalls.some((item) => item.headers['mcp-session-id'] === 'sess-1')).toBe(true)

    await host.setStatus('mcp-connector', 'DISABLED')
    expect(host.tools().some((tool) => tool.pluginId === 'mcp-connector')).toBe(false)
    expect(host.promptSkills().some((skill) => skill.pluginId === 'mcp-connector')).toBe(false)
  })

  it('works with an empty plugins directory (core tools/skills registry stays empty)', async () => {
    const emptyRoot = tempDir('nexmux-empty-plugins-')
    // A non-plugin data directory without manifest is ignored.
    mkdirSync(join(emptyRoot, 'notes'))
    writeFileSync(join(emptyRoot, 'notes', 'README.md'), 'no plugin here')
    const host = new PluginHost({ pluginsDir: emptyRoot, verifyLock: true })
    await host.load()
    expect(host.list()).toEqual([])
    expect(host.tools()).toEqual([])
    expect(host.promptSkills()).toEqual([])
    expect(host.providerTemplates()).toEqual([])
    await expect(host.invokeTool('anything', {})).rejects.toSatisfy(
      (error: unknown) => error instanceof PluginHostError && error.code === 'PLUGIN_TOOL_NOT_FOUND'
    )
    // Nested discovery still finds a plugin under a container directory.
    const pluginsRoot = tempDir('nexmux-nested-plugins-')
    const nested = join(pluginsRoot, 'nutrition', 'nested-plugin')
    mkdirSync(nested, { recursive: true })
    writeFileSync(
      join(nested, 'manifest.yaml'),
      stringify({ schemaVersion: '1.0', id: 'nested-plugin', name: 'Nested', version: '1.0.0', kind: 'tools', entry: './plugin.mjs' })
    )
    writeFileSync(join(nested, 'plugin.mjs'), "export function tools() { return [{ name: 'nested_tool', handler: () => ({ ok: true }) }] }\n")
    const nestedHost = new PluginHost({ pluginsDir: pluginsRoot, verifyLock: false })
    await nestedHost.load()
    expect(nestedHost.tools()).toMatchObject([{ name: 'nested_tool', qualifiedName: 'nested-plugin:nested_tool' }])
    expect(await nestedHost.invokeTool('nested_tool', {})).toEqual({ ok: true })
  })
})
