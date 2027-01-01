import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { AppKeySecretHasher, CredentialCipher, type ConfigSnapshot } from '@nexmux/nm-core'
import {
  GatewayService,
  RuntimeTelemetry,
  SnapshotManager,
  type GatewayToolHost,
  type UpstreamRequestOptions,
  type UpstreamTransport,
  type UpstreamTransportResponse
} from '../src/index.js'

const cipher = new CredentialCipher(Buffer.alloc(32, 17))
const hasher = new AppKeySecretHasher('protocol-test-pepper-0123456789')
const appKey = hasher.generate()
const authHeaders = { authorization: `Bearer ${appKey.plaintext}` }

class MockTransport implements UpstreamTransport {
  readonly calls: UpstreamRequestOptions[] = []
  handler: (request: UpstreamRequestOptions) => Promise<{ statusCode?: number; headers?: Record<string, string>; body: string | Readable }>
  constructor(handler: MockTransport['handler']) {
    this.handler = handler
  }
  async send(request: UpstreamRequestOptions): Promise<UpstreamTransportResponse> {
    this.calls.push(request)
    const result = await this.handler(request)
    return {
      statusCode: result.statusCode ?? 200,
      headers: result.headers ?? { 'content-type': 'application/json' },
      body: typeof result.body === 'string' ? Readable.from([Buffer.from(result.body)]) : result.body
    }
  }
}

function stream(chunks: string[]): Readable {
  return Readable.from(chunks.map((chunk) => Buffer.from(chunk)))
}

function makeSnapshot(providerProtocol = 'openai-chat', mutate?: (snapshot: Record<string, unknown>) => void): ConfigSnapshot {
  const snapshot: Record<string, unknown> = {
    snapshotHash: 'protocol-hash',
    generatedAt: new Date().toISOString(),
    providers: {
      prv_1: {
        providerId: 'prv_1',
        code: 'mock',
        name: 'Mock Provider',
        protocol: providerProtocol,
        baseUrl: 'https://mock.local/v1',
        status: 'ENABLED',
        healthStatus: 'HEALTHY',
        available: true,
        advanced: null
      }
    },
    credentials: {
      pcr_1: {
        credentialId: 'pcr_1',
        providerId: 'prv_1',
        status: 'ENABLED',
        hint: null,
        secretEnvelope: cipher.encrypt('sk-upstream-secret').cipher,
        weight: 100,
        priority: null,
        keyVersion: 1
      }
    },
    providerModels: {
      pmd_1: {
        providerModelId: 'pmd_1',
        providerId: 'prv_1',
        upstreamModelId: 'mock-model',
        modelFamily: 'mock:mock-model',
        enabled: true,
        config: null,
        costPriceBookCode: null,
        costRate: null
      }
    },
    routes: {
      rte_1: {
        routeId: 'rte_1',
        code: 'general',
        alias: 'general',
        status: 'ENABLED',
        strategy: 'FIXED',
        path: '/v1/chat/completions',
        protocol: 'openai-chat',
        operation: 'chat.completions',
        config: { members: [{ providerModelId: 'pmd_1', weight: 100, priority: 0, order: 0, status: 'ENABLED' }] }
      }
    },
    modelAliases: { general: 'rte_1' },
    clients: {
      clt_1: {
        clientId: 'clt_1',
        code: 'gw-1',
        name: 'Gateway 1',
        status: 'ENABLED',
        expiresAt: null,
        externalProtocols: ['openai-chat', 'openai-responses', 'anthropic-messages', 'openai-embeddings'],
        externalPath: null,
        allowModelList: true,
        config: {
          routeGrants: [{ routeId: 'rte_1', routeCode: 'general', enabled: true }],
          quotaRules: [],
          rateLimitRules: [],
          toolGrants: ['echo-tools:echo']
        }
      }
    },
    appKeys: {
      cak_1: {
        appKeyId: 'cak_1',
        clientId: 'clt_1',
        status: 'ACTIVE',
        secretHash: appKey.secretHash,
        secretVersion: 1,
        expiresAt: null
      }
    },
    priceBooks: {},
    serviceSettings: { requestTimeoutMs: 2000 }
  }
  mutate?.(snapshot)
  return snapshot as unknown as ConfigSnapshot
}

async function setup(
  options: { protocol?: string; handler: MockTransport['handler']; snapshot?: ConfigSnapshot; toolHost?: GatewayToolHost }
) {
  const snapshot = options.snapshot ?? makeSnapshot(options.protocol ?? 'openai-chat')
  const manager = new SnapshotManager({ source: { get: async () => snapshot } })
  await manager.refresh()
  const transport = new MockTransport(options.handler)
  const telemetry = new RuntimeTelemetry()
  const logs: Array<Record<string, unknown>> = []
  const service = new GatewayService({
    snapshotManager: manager,
    transport,
    telemetry,
    cipher,
    appKeyHasher: hasher,
    requestLogWriter: (draft) => {
      logs.push(draft as unknown as Record<string, unknown>)
    },
    ...(options.toolHost !== undefined ? { toolHost: options.toolHost } : {})
  })
  return { service, transport, telemetry, logs }
}

async function collect(body: unknown): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of body as Readable) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array))
  }
  return Buffer.concat(chunks).toString('utf8')
}

describe('Anthropic messages protocol', () => {
  const anthropicResponse = {
    id: 'msg_up',
    type: 'message',
    role: 'assistant',
    model: 'claude',
    content: [
      { type: 'text', text: 'anthropic reply' },
      { type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { q: 'x' } }
    ],
    stop_reason: 'tool_use',
    usage: { input_tokens: 12, output_tokens: 5 }
  }

  it('translates chat inbound to anthropic upstream tools/response and tool calls', async () => {
    const { service, transport, logs } = await setup({
      protocol: 'anthropic-messages',
      handler: async () => ({ body: JSON.stringify(anthropicResponse) })
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: {
        model: 'general',
        messages: [{ role: 'user', content: 'find x' }],
        tools: [{ type: 'function', function: { name: 'lookup', description: 'lookup', parameters: { type: 'object' } } }]
      },
      requestId: 'anthropic-1'
    })
    expect(response.statusCode).toBe(200)
    const request = transport.calls[0]!
    expect(request.url).toBe('https://mock.local/v1/messages')
    expect(request.headers?.['x-api-key']).toBe('sk-upstream-secret')
    expect(request.headers?.['anthropic-version']).toBe('2023-06-01')
    const upstream = JSON.parse(String(request.body)) as Record<string, unknown>
    expect(upstream).toMatchObject({
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'find x' }] }],
      tools: [{ name: 'lookup', input_schema: { type: 'object' } }]
    })
    const body = JSON.parse(String(response.body)) as {
      choices: Array<{ message: { content: string; tool_calls: Array<{ id: string; function: { name: string; arguments: string } }> }; finish_reason: string }>
      usage: Record<string, number>
    }
    expect(body.choices[0]!.message.content).toBe('anthropic reply')
    expect(body.choices[0]!.message.tool_calls[0]).toMatchObject({ id: 'toolu_1', function: { name: 'lookup', arguments: '{"q":"x"}' } })
    expect(body.choices[0]!.finish_reason).toBe('tool_calls')
    expect(body.usage).toMatchObject({ prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 })
    expect(logs[0]).toMatchObject({ protocolIn: 'openai-chat', protocolOut: 'anthropic-messages', status: 'SUCCESS' })
  })

  it('accepts anthropic messages inbound and streams upstream text/usage', async () => {
    const streamed = await setup({
      protocol: 'anthropic-messages',
      handler: async () => ({
        headers: { 'content-type': 'text/event-stream' },
        body: stream([
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":0}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"lo"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        ])
      })
    })
    const response = await streamed.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'anthropic-stream'
    })
    expect(response.statusCode).toBe(200)
    const text = await collect(response.body)
    expect(text).toContain('"content":"Hel"')
    expect(text).toContain('"content":"lo"')
    expect(text.match(/\[DONE\]/g)?.length).toBe(1)
    expect(streamed.logs[0]).toMatchObject({
      status: 'SUCCESS',
      protocolIn: 'openai-chat',
      protocolOut: 'anthropic-messages',
      inputTokens: 10,
      outputTokens: 4,
      totalTokens: 14
    })

    const inbound = await setup({
      protocol: 'openai-chat',
      handler: async () => ({
        body: JSON.stringify({
          id: 'chat-1',
          object: 'chat.completion',
          choices: [{
            index: 0,
            message: {
              role: 'assistant',
              content: 'calling tool',
              tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"q":"x"}' } }]
            },
            finish_reason: 'tool_calls'
          }],
          usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 }
        })
      })
    })
    const anthropic = await inbound.service.handleAnthropic({
      headers: authHeaders,
      body: {
        model: 'general',
        max_tokens: 100,
        system: 'be brief',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        tools: [{ name: 'lookup', description: 'lookup', input_schema: { type: 'object' } }]
      },
      requestId: 'anthropic-in'
    })
    expect(anthropic.statusCode).toBe(200)
    const upstream = JSON.parse(String(inbound.transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstream.messages).toEqual([{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hello' }])
    expect(upstream.tools).toEqual([{ type: 'function', function: { name: 'lookup', description: 'lookup', parameters: { type: 'object' } } }])
    const body = JSON.parse(String(anthropic.body)) as {
      type: string
      content: Array<Record<string, unknown>>
      stop_reason: string
      usage: Record<string, number>
    }
    expect(body.type).toBe('message')
    expect(body.content).toEqual(
      expect.arrayContaining([
        { type: 'text', text: 'calling tool' },
        { type: 'tool_use', id: 'call_1', name: 'lookup', input: { q: 'x' } }
      ])
    )
    expect(body.stop_reason).toBe('tool_use')
    expect(body.usage).toMatchObject({ input_tokens: 8, output_tokens: 4 })
    expect(inbound.logs[0]).toMatchObject({ protocolIn: 'anthropic-messages', operation: 'messages' })
  })
})

describe('Gemini and OpenAI-compatible protocol', () => {
  it('translates chat requests to gemini upstream non-stream and tool calls', async () => {
    const { service, transport, logs } = await setup({
      protocol: 'google-generative-ai',
      handler: async () => ({
        body: JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: 'gemini reply' }, { functionCall: { name: 'lookup', args: { q: 'y' } } }] },
              finishReason: 'STOP'
            }
          ],
          usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 }
        })
      })
    })
    const response = await service.handleChat({
      headers: authHeaders,
      body: {
        model: 'general',
        messages: [{ role: 'user', content: 'hello gemini' }],
        tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }]
      },
      requestId: 'gemini-1'
    })
    expect(response.statusCode).toBe(200)
    expect(transport.calls[0]!.url).toBe('https://mock.local/v1/models/mock-model:generateContent')
    expect(transport.calls[0]!.headers?.['x-goog-api-key']).toBe('sk-upstream-secret')
    const upstream = JSON.parse(String(transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstream).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'hello gemini' }] }],
      tools: [{ functionDeclarations: [{ name: 'lookup', parameters: { type: 'object' } }] }]
    })
    const body = JSON.parse(String(response.body)) as {
      choices: Array<{ message: { content: string; tool_calls: unknown[] }; finish_reason: string }>
      usage: Record<string, number>
    }
    expect(body.choices[0]!.message.content).toBe('gemini reply')
    expect(body.choices[0]!.message.tool_calls).toHaveLength(1)
    expect(body.choices[0]!.finish_reason).toBe('tool_calls')
    expect(body.usage).toMatchObject({ prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 })
    expect(logs[0]).toMatchObject({ protocolOut: 'gemini', status: 'SUCCESS' })
  })

  it('streams gemini SSE chunks into chat completions and normalizes openai-compatible', async () => {
    const gemini = await setup({
      protocol: 'gemini',
      handler: async (request) => ({
        headers: { 'content-type': 'text/event-stream' },
        body: stream([
          'data: {"candidates":[{"content":{"parts":[{"text":"Gem"}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"ini"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2,"totalTokenCount":7}}\n\n'
        ])
      })
    })
    const response = await gemini.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'gemini-stream'
    })
    expect(gemini.transport.calls[0]!.url).toBe('https://mock.local/v1/models/mock-model:streamGenerateContent?alt=sse')
    const text = await collect(response.body)
    expect(text).toContain('"content":"Gem"')
    expect(text).toContain('"content":"ini"')
    expect(gemini.logs[0]).toMatchObject({ status: 'SUCCESS', protocolOut: 'gemini', totalTokens: 7 })

    const compatible = await setup({
      protocol: 'openai-compatible',
      handler: async () => ({
        body: JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: 'compatible' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
        })
      })
    })
    const reply = await compatible.service.handleChat({
      headers: authHeaders,
      body: { model: 'general', messages: [{ role: 'user', content: 'hi' }] },
      requestId: 'compatible-1'
    })
    expect(compatible.transport.calls[0]!.url).toBe('https://mock.local/v1/chat/completions')
    expect(JSON.parse(String(reply.body)).choices[0].message.content).toBe('compatible')
    expect(compatible.logs[0]).toMatchObject({ protocolOut: 'openai-chat', status: 'SUCCESS' })
  })

  it('maps responses upstream function_call output into responses and chat', async () => {
    const responses = await setup({
      protocol: 'openai-responses',
      handler: async () => ({
        body: JSON.stringify({
          id: 'resp_up',
          object: 'response',
          status: 'completed',
          output: [
            {
              id: 'fc_1',
              type: 'function_call',
              call_id: 'call_9',
              name: 'lookup',
              arguments: '{"q":"z"}',
              status: 'completed'
            }
          ],
          usage: { input_tokens: 9, output_tokens: 2, total_tokens: 11 }
        })
      })
    })
    const response = await responses.service.handleResponses({
      headers: authHeaders,
      body: {
        model: 'general',
        input: [{ role: 'user', content: 'run tool' }],
        tools: [{ type: 'function', name: 'lookup', parameters: { type: 'object' } }]
      },
      requestId: 'responses-tool'
    })
    expect(response.statusCode).toBe(200)
    const upstream = JSON.parse(String(responses.transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstream.tools).toEqual([{ type: 'function', name: 'lookup', parameters: { type: 'object' } }])
    const body = JSON.parse(String(response.body)) as { output: Array<Record<string, unknown>> }
    expect(body.output).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'function_call', call_id: 'call_9', name: 'lookup', arguments: '{"q":"z"}' })
      ])
    )
  })
})

describe('embeddings and runtime tool endpoint', () => {
  it('serves /v1/embeddings through the policies and records an embeddings log', async () => {
    const { service, transport, logs } = await setup({
      protocol: 'openai-compatible',
      handler: async () => ({
        body: JSON.stringify({
          object: 'list',
          data: [
            { object: 'embedding', index: 0, embedding: [0.1, 0.2] },
            { object: 'embedding', index: 1, embedding: [0.3, 0.4] }
          ],
          usage: { prompt_tokens: 4, total_tokens: 4 }
        })
      })
    })
    const response = await service.handleEmbeddings({
      headers: authHeaders,
      body: { model: 'general', input: ['alpha', 'beta'], encoding_format: 'float' },
      requestId: 'emb-1'
    })
    expect(response.statusCode).toBe(200)
    expect(transport.calls[0]!.url).toBe('https://mock.local/v1/embeddings')
    const upstream = JSON.parse(String(transport.calls[0]!.body)) as Record<string, unknown>
    expect(upstream).toMatchObject({ model: 'mock-model', input: ['alpha', 'beta'], encoding_format: 'float' })
    const body = JSON.parse(String(response.body)) as {
      object: string
      model: string
      data: Array<{ embedding: number[]; index: number }>
      usage: Record<string, number>
    }
    expect(body).toMatchObject({
      object: 'list',
      model: 'general',
      data: [{ index: 0, embedding: [0.1, 0.2] }, { index: 1, embedding: [0.3, 0.4] }],
      usage: { prompt_tokens: 4, total_tokens: 4 }
    })
    expect(logs[0]).toMatchObject({
      status: 'SUCCESS',
      protocolIn: 'openai-embeddings',
      protocolOut: 'openai-chat',
      operation: 'embeddings',
      totalTokens: 4
    })

    const forbidden = await setup({
      protocol: 'openai-compatible',
      snapshot: makeSnapshot('openai-compatible', (snap) => {
        const clients = snap.clients as Record<string, Record<string, unknown>>
        clients.clt_1!.externalProtocols = ['openai-chat']
      }),
      handler: async () => ({ body: '{}' })
    })
    const denied = await forbidden.service.handleEmbeddings({
      headers: authHeaders,
      body: { model: 'general', input: 'alpha' },
      requestId: 'emb-2'
    })
    expect(denied.statusCode).toBe(403)
    expect(JSON.parse(String(denied.body))).toMatchObject({ error: { code: 'NMX_PROTOCOL_FORBIDDEN' } })
  })

  it('invokes runtime tools with AppKey and client tool grants, with sanitized errors', async () => {
    const toolHost: GatewayToolHost = {
      tools: () => [{ name: 'echo', qualifiedName: 'echo-tools:echo', pluginId: 'echo-tools', description: 'Echo' }],
      invokeTool: async (name, args) => {
        if (args.fail === true) throw Object.assign(new Error('PLUGIN_VALIDATION'), { code: 'PLUGIN_VALIDATION' })
        return { tool: name, args }
      }
    }
    const { service, logs } = await setup({
      protocol: 'openai-chat',
      toolHost,
      handler: async () => ({ body: '{}' })
    })
    const ok = await service.handleToolInvoke(
      { headers: authHeaders, body: { args: { text: 'hi' } }, requestId: 'tool-1' },
      'echo-tools:echo'
    )
    expect(ok.statusCode).toBe(200)
    expect(JSON.parse(String(ok.body))).toMatchObject({
      object: 'tool.invocation',
      tool: 'echo-tools:echo',
      result: { tool: 'echo-tools:echo', args: { text: 'hi' } }
    })
    expect(logs[0]).toMatchObject({ source: 'PLUGIN', operation: 'tools.invoke', status: 'SUCCESS' })

    const missing = await service.handleToolInvoke({ headers: authHeaders, body: {}, requestId: 'tool-2' }, 'missing')
    expect(missing.statusCode).toBe(404)
    expect(JSON.parse(String(missing.body))).toMatchObject({ error: { code: 'NMX_TOOL_NOT_FOUND' } })

    const invalid = await service.handleToolInvoke(
      { headers: authHeaders, body: { args: { fail: true } }, requestId: 'tool-3' },
      'echo-tools:echo'
    )
    expect(invalid.statusCode).toBe(400)
    expect(JSON.parse(String(invalid.body))).toMatchObject({ error: { code: 'NMX_INVALID_REQUEST' } })

    const forbidden = await setup({
      protocol: 'openai-chat',
      toolHost,
      snapshot: makeSnapshot('openai-chat', (snap) => {
        const clients = snap.clients as Record<string, Record<string, unknown>>
        const config = clients.clt_1!.config as Record<string, unknown>
        config.toolGrants = []
      }),
      handler: async () => ({ body: '{}' })
    })
    const denied = await forbidden.service.handleToolInvoke(
      { headers: authHeaders, body: {}, requestId: 'tool-4' },
      'echo-tools:echo'
    )
    expect(denied.statusCode).toBe(403)
    expect(JSON.parse(String(denied.body))).toMatchObject({ error: { code: 'NMX_TOOL_FORBIDDEN' } })
  })
})
