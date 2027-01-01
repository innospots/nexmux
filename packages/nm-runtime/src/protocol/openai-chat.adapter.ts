import { invalidRequest } from '../gateway/errors.js'
import type { GatewayProtocol } from '../gateway/types.js'
import {
  contentToText,
  estimateTokens,
  finishReasonForToolCalls,
  normalizeMessages,
  normalizeToolCalls,
  normalizeToolDefinitions,
  normalizeUsage,
  parseToolArguments,
  type GatewayRequestIR,
  type GatewayResponseIR,
  type MessageIR,
  type SerializedSseEvent,
  type StreamEventIR,
  type ToolCallIR,
  type ToolDefinitionIR
} from './ir.js'

export interface UpstreamTarget {
  baseUrl: string
  upstreamModelId: string
  secret: string
  headers?: Record<string, string>
}

export function parseChatInbound(body: unknown, protocolIn: GatewayProtocol = 'openai-chat'): GatewayRequestIR {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalidRequest('request body must be a JSON object')
  const raw = body as Record<string, unknown>
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (model === '') throw invalidRequest('model is required', 'model')
  if (raw.stream !== undefined && typeof raw.stream !== 'boolean') throw invalidRequest('stream must be boolean', 'stream')
  const messages = normalizeMessages(raw.messages)
  if (messages.length === 0) throw invalidRequest('messages must not be empty', 'messages')
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content)
  const rest = messages.filter((message) => message.role !== 'system')
  const parameters: GatewayRequestIR['parameters'] = {}
  if (typeof raw.temperature === 'number') parameters.temperature = raw.temperature
  if (typeof raw.top_p === 'number') parameters.topP = raw.top_p
  const maxTokens = raw.max_tokens ?? raw.max_completion_tokens
  if (typeof maxTokens === 'number') parameters.maxTokens = maxTokens
  if (typeof raw.reasoning_effort === 'string') parameters.reasoningEffort = raw.reasoning_effort
  const tools = normalizeToolDefinitions(raw.tools)
  const ir: GatewayRequestIR = {
    protocolIn,
    model,
    stream: raw.stream === true,
    system,
    messages: rest,
    parameters,
    raw
  }
  if (tools !== undefined) ir.tools = tools
  if (raw.tool_choice !== undefined) ir.toolChoice = raw.tool_choice
  return ir
}

function mapChatMessages(messages: MessageIR[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    if (message.role === 'tool') {
      return {
        role: 'tool',
        content: message.content,
        ...(message.toolCallId !== undefined ? { tool_call_id: message.toolCallId } : {}),
        ...(message.name !== undefined ? { name: message.name } : {})
      }
    }
    if (message.role === 'assistant' && message.toolCalls !== undefined && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: message.content === '' ? null : message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments }
        }))
      }
    }
    return {
      role: message.role,
      content: message.content,
      ...(message.name !== undefined ? { name: message.name } : {})
    }
  })
}

function mapToolDefinitions(tools: ToolDefinitionIR[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      parameters: tool.parameters ?? { type: 'object', properties: {} }
    }
  }))
}

export function buildChatUpstream(ir: GatewayRequestIR, target: UpstreamTarget): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  const messages = [
    ...ir.system.map((content) => ({ role: 'system', content })),
    ...mapChatMessages(ir.messages)
  ]
  const body: Record<string, unknown> = { model: target.upstreamModelId, messages }
  if (ir.stream) {
    body.stream = true
    body.stream_options = { include_usage: true }
  }
  if (ir.parameters.temperature !== undefined) body.temperature = ir.parameters.temperature
  if (ir.parameters.topP !== undefined) body.top_p = ir.parameters.topP
  if (ir.parameters.maxTokens !== undefined) body.max_tokens = ir.parameters.maxTokens
  if (ir.parameters.reasoningEffort !== undefined) body.reasoning_effort = ir.parameters.reasoningEffort
  if (ir.tools !== undefined && ir.tools.length > 0) body.tools = mapToolDefinitions(ir.tools)
  if (ir.toolChoice !== undefined) body.tool_choice = ir.toolChoice
  return {
    url: `${target.baseUrl.replace(/\/+$/, '')}/chat/completions`,
    body,
    headers: {
      'content-type': 'application/json',
      accept: ir.stream ? 'text/event-stream' : 'application/json',
      authorization: `Bearer ${target.secret}`,
      ...(target.headers ?? {})
    }
  }
}

export function parseChatResponse(json: unknown, raw: Record<string, unknown>): GatewayResponseIR {
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const choices = Array.isArray(row.choices) ? row.choices : []
  const first = choices[0] as Record<string, unknown> | undefined
  const message = (first?.message ?? {}) as Record<string, unknown>
  const text = contentToText(message.content) || contentToText(row.output_text)
  const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : 'stop'
  const toolCalls = normalizeToolCalls(message.tool_calls)
  const usage = normalizeUsage(row.usage)
  const completedUsage = usage.totalTokens > 0
    ? usage
    : {
        inputTokens: estimateTokens(JSON.stringify(raw.messages ?? '')),
        outputTokens: estimateTokens(text),
        totalTokens: estimateTokens(JSON.stringify(raw.messages ?? '')) + estimateTokens(text)
      }
  return {
    text,
    finishReason: finishReasonForToolCalls(finishReason, toolCalls),
    usage: completedUsage,
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    raw: row
  }
}

export function parseChatStreamEvent(data: string): StreamEventIR[] {
  if (data.trim() === '[DONE]') return [{ type: 'finish', reason: 'stop' }]
  let json: unknown
  try {
    json = JSON.parse(data)
  } catch {
    return []
  }
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const events: StreamEventIR[] = []
  const choices = Array.isArray(row.choices) ? row.choices : []
  const first = choices[0] as Record<string, unknown> | undefined
  const delta = (first?.delta ?? {}) as Record<string, unknown>
  const text = contentToText(delta.content)
  if (text !== '') events.push({ type: 'text-delta', text })
  const toolCalls = normalizeToolCalls(delta.tool_calls)
  if (toolCalls !== undefined) {
    for (const toolCall of toolCalls) events.push({ type: 'tool-call', toolCall })
  }
  if (row.usage) events.push({ type: 'usage', usage: normalizeUsage(row.usage) })
  if (typeof first?.finish_reason === 'string' && first.finish_reason !== '') {
    events.push({ type: 'finish', reason: first.finish_reason })
  }
  return events
}

function serializeToolCalls(toolCalls: ToolCallIR[]): Array<Record<string, unknown>> {
  return toolCalls.map((call) => ({
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: call.arguments }
  }))
}

export function serializeChatResponse(response: GatewayResponseIR, requestedModel: string, responseId: string, createdAt: number): Record<string, unknown> {
  const toolCalls = response.toolCalls ?? []
  const message: Record<string, unknown> = {
    role: 'assistant',
    content: toolCalls.length > 0 && response.text === '' ? null : response.text
  }
  if (toolCalls.length > 0) message.tool_calls = serializeToolCalls(toolCalls)
  return {
    id: responseId,
    object: 'chat.completion',
    created: createdAt,
    model: requestedModel,
    choices: [
      {
        index: 0,
        message,
        finish_reason: response.finishReason
      }
    ],
    usage: {
      prompt_tokens: response.usage.inputTokens,
      completion_tokens: response.usage.outputTokens,
      total_tokens: response.usage.totalTokens,
      ...(response.usage.cacheReadTokens ? { prompt_tokens_details: { cached_tokens: response.usage.cacheReadTokens } } : {})
    }
  }
}

export function serializeChatStreamEvent(
  event: StreamEventIR,
  state: { id: string; model: string; created: number; sentRole: boolean }
): SerializedSseEvent[] {
  if (event.type === 'text-delta') {
    return [
      {
        data: JSON.stringify({
          id: state.id,
          object: 'chat.completion.chunk',
          created: state.created,
          model: state.model,
          choices: [{ index: 0, delta: { content: event.text }, finish_reason: null }]
        })
      }
    ]
  }
  if (event.type === 'tool-call') {
    return [
      {
        data: JSON.stringify({
          id: state.id,
          object: 'chat.completion.chunk',
          created: state.created,
          model: state.model,
          choices: [
            {
              index: 0,
              delta: { tool_calls: serializeToolCalls([event.toolCall]) },
              finish_reason: null
            }
          ]
        })
      }
    ]
  }
  if (event.type === 'finish') {
    return [
      {
        data: JSON.stringify({
          id: state.id,
          object: 'chat.completion.chunk',
          created: state.created,
          model: state.model,
          choices: [{ index: 0, delta: {}, finish_reason: event.reason ?? 'stop' }]
        })
      },
      { data: '[DONE]' }
    ]
  }
  if (event.type === 'usage') {
    return [
      {
        data: JSON.stringify({
          id: state.id,
          object: 'chat.completion.chunk',
          created: state.created,
          model: state.model,
          choices: [],
          usage: {
            prompt_tokens: event.usage.inputTokens,
            completion_tokens: event.usage.outputTokens,
            total_tokens: event.usage.totalTokens
          }
        })
      }
    ]
  }
  if (event.type === 'error') {
    return [{ data: JSON.stringify(event.error.toBody()) }, { data: '[DONE]' }]
  }
  return []
}

export { parseToolArguments }
