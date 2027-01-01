import { GatewayError, invalidRequest } from '../gateway/errors.js'
import {
  contentToText,
  estimateTokens,
  finishReasonForToolCalls,
  normalizeToolCalls,
  normalizeToolDefinitions,
  normalizeUsage,
  parseToolArguments,
  type GatewayRequestIR,
  type GatewayResponseIR,
  type MessageIR,
  type SerializedSseEvent,
  type StreamEventIR,
  type ToolCallIR
} from './ir.js'
import type { UpstreamTarget } from './openai-chat.adapter.js'

const ANTHROPIC_VERSION = '2023-06-01'

function normalizeStopReason(reason: string | undefined): string {
  if (reason === 'tool_use') return 'tool_calls'
  if (reason === 'max_tokens') return 'length'
  if (reason === 'end_turn' || reason === 'stop_sequence' || reason === undefined) return 'stop'
  return reason
}

function mapAnthropicStopReason(reason: string | undefined): string {
  if (reason === 'tool_calls' || reason === 'tool_use') return 'tool_use'
  if (reason === 'length' || reason === 'max_tokens') return 'max_tokens'
  return 'end_turn'
}

function parseAnthropicMessages(raw: unknown): MessageIR[] {
  if (!Array.isArray(raw)) throw invalidRequest('messages must be an array', 'messages')
  const messages: MessageIR[] = []
  for (const [index, entry] of raw.entries()) {
    if (!entry || typeof entry !== 'object') {
      throw invalidRequest(`messages[${index}] must be an object`, `messages[${index}]`)
    }
    const row = entry as Record<string, unknown>
    const roleRaw = typeof row.role === 'string' ? row.role : 'user'
    const role = roleRaw === 'assistant' ? 'assistant' : roleRaw === 'system' ? 'system' : 'user'
    if (typeof row.content === 'string') {
      messages.push({ role, content: row.content })
      continue
    }
    if (!Array.isArray(row.content)) {
      messages.push({ role, content: contentToText(row.content) })
      continue
    }
    const textParts: string[] = []
    const toolCalls: ToolCallIR[] = []
    for (const block of row.content) {
      if (typeof block === 'string') {
        textParts.push(block)
        continue
      }
      if (!block || typeof block !== 'object') continue
      const b = block as Record<string, unknown>
      const type = typeof b.type === 'string' ? b.type : 'text'
      if (type === 'text') {
        if (typeof b.text === 'string') textParts.push(b.text)
      } else if (type === 'tool_use') {
        const id = typeof b.id === 'string' && b.id !== '' ? b.id : `toolu_${index}`
        const name = typeof b.name === 'string' ? b.name : ''
        if (name !== '') {
          toolCalls.push({ id, name, arguments: JSON.stringify(b.input ?? {}) })
        }
      } else if (type === 'tool_result') {
        const toolCallId = typeof b.tool_use_id === 'string' ? b.tool_use_id : ''
        const resultContent = typeof b.content === 'string' ? b.content : contentToText(b.content)
        messages.push({ role: 'tool', content: resultContent, ...(toolCallId !== '' ? { toolCallId } : {}) })
      }
    }
    if (textParts.length > 0 || toolCalls.length > 0) {
      const message: MessageIR = { role, content: textParts.join('') }
      if (toolCalls.length > 0) message.toolCalls = toolCalls
      messages.push(message)
    }
  }
  return messages
}

function parseAnthropicSystem(raw: unknown): string[] {
  if (typeof raw === 'string' && raw !== '') return [raw]
  if (Array.isArray(raw)) {
    const parts: string[] = []
    for (const item of raw) {
      if (typeof item === 'string') parts.push(item)
      else if (item && typeof item === 'object') {
        const text = (item as Record<string, unknown>).text
        if (typeof text === 'string') parts.push(text)
      }
    }
    if (parts.length > 0) return [parts.join('\n')]
  }
  return []
}

export function parseAnthropicInbound(body: unknown): GatewayRequestIR {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalidRequest('request body must be a JSON object')
  const raw = body as Record<string, unknown>
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (model === '') throw invalidRequest('model is required', 'model')
  if (raw.stream !== undefined && typeof raw.stream !== 'boolean') throw invalidRequest('stream must be boolean', 'stream')
  const system = parseAnthropicSystem(raw.system)
  const parsedMessages = parseAnthropicMessages(raw.messages)
  if (parsedMessages.length === 0) throw invalidRequest('messages must not be empty', 'messages')
  for (const message of parsedMessages) {
    if (message.role === 'system') system.push(message.content)
  }
  const parameters: GatewayRequestIR['parameters'] = {}
  if (typeof raw.temperature === 'number') parameters.temperature = raw.temperature
  if (typeof raw.top_p === 'number') parameters.topP = raw.top_p
  const maxTokens = raw.max_tokens ?? raw.max_output_tokens
  if (typeof maxTokens === 'number') parameters.maxTokens = maxTokens
  const tools = normalizeToolDefinitions(raw.tools)
  const ir: GatewayRequestIR = {
    protocolIn: 'anthropic-messages',
    model,
    stream: raw.stream === true,
    system,
    messages: parsedMessages.filter((message) => message.role !== 'system'),
    parameters,
    raw
  }
  if (tools !== undefined) ir.tools = tools
  if (raw.tool_choice !== undefined) ir.toolChoice = raw.tool_choice
  return ir
}

function mapAnthropicContent(message: MessageIR): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = []
  if (message.content !== '') blocks.push({ type: 'text', text: message.content })
  for (const call of message.toolCalls ?? []) {
    blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: parseToolArguments(call.arguments) })
  }
  return blocks
}

function mapAnthropicMessages(messages: MessageIR[]): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = []
  for (const message of messages) {
    if (message.role === 'tool') {
      const block: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: message.toolCallId ?? '',
        content: message.content
      }
      const last = result.at(-1)
      if (last !== undefined && last.role === 'user' && Array.isArray(last.content) && (last.content as Array<Record<string, unknown>>).every((item) => item.type === 'tool_result')) {
        ;(last.content as Array<Record<string, unknown>>).push(block)
      } else {
        result.push({ role: 'user', content: [block] })
      }
      continue
    }
    if (message.role === 'assistant') {
      const content = mapAnthropicContent(message)
      result.push({ role: 'assistant', content: content.length > 0 ? content : [{ type: 'text', text: '' }] })
      continue
    }
    result.push({ role: 'user', content: [{ type: 'text', text: message.content }] })
  }
  return result
}

export function buildAnthropicUpstream(ir: GatewayRequestIR, target: UpstreamTarget): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  const body: Record<string, unknown> = {
    model: target.upstreamModelId,
    max_tokens: ir.parameters.maxTokens ?? 4096,
    messages: mapAnthropicMessages(ir.messages)
  }
  if (ir.system.length > 0) body.system = ir.system.join('\n')
  if (ir.stream) body.stream = true
  if (ir.parameters.temperature !== undefined) body.temperature = ir.parameters.temperature
  if (ir.parameters.topP !== undefined) body.top_p = ir.parameters.topP
  if (ir.tools !== undefined && ir.tools.length > 0) {
    body.tools = ir.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      input_schema: tool.parameters ?? { type: 'object', properties: {} }
    }))
  }
  if (ir.toolChoice !== undefined) body.tool_choice = ir.toolChoice
  return {
    url: `${target.baseUrl.replace(/\/+$/, '')}/messages`,
    body,
    headers: {
      'content-type': 'application/json',
      accept: ir.stream ? 'text/event-stream' : 'application/json',
      'x-api-key': target.secret,
      'anthropic-version': ANTHROPIC_VERSION,
      ...(target.headers ?? {})
    }
  }
}

export function parseAnthropicJson(json: unknown, raw: Record<string, unknown>): GatewayResponseIR {
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const blocks = Array.isArray(row.content) ? (row.content as Array<Record<string, unknown>>) : []
  const textParts: string[] = []
  const toolCalls: ToolCallIR[] = []
  for (const [index, block] of blocks.entries()) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') textParts.push(block.text)
    if (block.type === 'tool_use') {
      toolCalls.push({
        id: typeof block.id === 'string' && block.id !== '' ? block.id : `toolu_${index}`,
        name: typeof block.name === 'string' ? block.name : '',
        arguments: JSON.stringify(block.input ?? {})
      })
    }
  }
  const text = textParts.join('')
  const usage = normalizeUsage(row.usage)
  const finalUsage = usage.totalTokens > 0
    ? usage
    : {
        inputTokens: estimateTokens(JSON.stringify(raw.messages ?? '')),
        outputTokens: estimateTokens(text),
        totalTokens: estimateTokens(JSON.stringify(raw.messages ?? '')) + estimateTokens(text)
      }
  const reason = normalizeStopReason(typeof row.stop_reason === 'string' ? row.stop_reason : undefined)
  return {
    text,
    finishReason: finishReasonForToolCalls(reason, toolCalls.length > 0 ? toolCalls : undefined),
    usage: finalUsage,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    raw: row
  }
}

export function parseAnthropicStreamEvent(data: string, eventName?: string): StreamEventIR[] {
  if (data.trim() === '[DONE]') return [{ type: 'finish', reason: 'stop' }]
  let json: unknown
  try {
    json = JSON.parse(data)
  } catch {
    return []
  }
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const type = typeof row.type === 'string' ? row.type : eventName ?? ''
  if (type === 'message_start') {
    const message = (row.message ?? {}) as Record<string, unknown>
    const usage = normalizeUsage(message.usage)
    return usage.totalTokens > 0 || usage.inputTokens > 0 ? [{ type: 'usage', usage }] : []
  }
  if (type === 'content_block_start') {
    const block = (row.content_block ?? {}) as Record<string, unknown>
    if (block.type === 'tool_use') {
      return [
        {
          type: 'tool-call',
          toolCall: {
            id: typeof block.id === 'string' ? block.id : `toolu_${String(row.index ?? 0)}`,
            name: typeof block.name === 'string' ? block.name : '',
            arguments: JSON.stringify(block.input ?? {})
          }
        }
      ]
    }
    if (block.type === 'text' && typeof block.text === 'string' && block.text !== '') {
      return [{ type: 'text-delta', text: block.text }]
    }
    return []
  }
  if (type === 'content_block_delta') {
    const delta = (row.delta ?? {}) as Record<string, unknown>
    if (delta.type === 'text_delta' && typeof delta.text === 'string') {
      return delta.text === '' ? [] : [{ type: 'text-delta', text: delta.text }]
    }
    return []
  }
  if (type === 'message_delta') {
    const events: StreamEventIR[] = []
    const usage = normalizeUsage(row.usage)
    if (usage.outputTokens > 0 || usage.totalTokens > 0) events.push({ type: 'usage', usage })
    const delta = (row.delta ?? {}) as Record<string, unknown>
    if (typeof delta.stop_reason === 'string') {
      events.push({ type: 'finish', reason: normalizeStopReason(delta.stop_reason) })
    }
    return events
  }
  if (type === 'message_stop') return [{ type: 'finish', reason: 'stop' }]
  if (type === 'error') {
    const error = (row.error ?? {}) as Record<string, unknown>
    return [
      {
        type: 'error',
        error: new GatewayError({
          statusCode: 502,
          code: 'NMX_UPSTREAM_ERROR',
          type: 'upstream_error',
          message: typeof error.message === 'string' ? error.message : 'Anthropic upstream error'
        })
      }
    ]
  }
  return []
}

function toAnthropicUsage(usage: GatewayResponseIR['usage']): Record<string, unknown> {
  return {
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    ...(usage.cacheReadTokens !== undefined ? { cache_read_input_tokens: usage.cacheReadTokens } : {}),
    ...(usage.cacheWriteTokens !== undefined ? { cache_creation_input_tokens: usage.cacheWriteTokens } : {})
  }
}

export function serializeAnthropicResponse(
  response: GatewayResponseIR,
  requestedModel: string,
  responseId: string,
  _createdAt: number
): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = []
  if (response.text !== '' || (response.toolCalls ?? []).length === 0) {
    content.push({ type: 'text', text: response.text })
  }
  for (const call of response.toolCalls ?? []) {
    content.push({
      type: 'tool_use',
      id: call.id,
      name: call.name,
      input: parseToolArguments(call.arguments)
    })
  }
  return {
    id: responseId.startsWith('msg_') ? responseId : `msg_${responseId}`,
    type: 'message',
    role: 'assistant',
    model: requestedModel,
    content,
    stop_reason: mapAnthropicStopReason(response.finishReason),
    stop_sequence: null,
    usage: toAnthropicUsage(response.usage)
  }
}

export function serializeAnthropicStreamEvent(
  event: StreamEventIR,
  state: { id: string; model: string; created: number; started: boolean }
): SerializedSseEvent[] {
  const messageId = state.id.startsWith('msg_') ? state.id : `msg_${state.id}`
  const ensureStart = (): SerializedSseEvent[] => {
    if (state.started) return []
    state.started = true
    return [
      {
        event: 'message_start',
        data: JSON.stringify({
          type: 'message_start',
          message: {
            id: messageId,
            type: 'message',
            role: 'assistant',
            model: state.model,
            content: [],
            stop_reason: null,
            usage: { input_tokens: 0, output_tokens: 0 }
          }
        })
      },
      {
        event: 'content_block_start',
        data: JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
      }
    ]
  }
  if (event.type === 'text-delta') {
    return [
      ...ensureStart(),
      {
        event: 'content_block_delta',
        data: JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: event.text } })
      }
    ]
  }
  if (event.type === 'tool-call') {
    return [
      ...ensureStart(),
      {
        event: 'content_block_start',
        data: JSON.stringify({
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id: event.toolCall.id, name: event.toolCall.name, input: {} }
        })
      },
      {
        event: 'content_block_delta',
        data: JSON.stringify({
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'input_json_delta', partial_json: event.toolCall.arguments }
        })
      },
      { event: 'content_block_stop', data: JSON.stringify({ type: 'content_block_stop', index: 1 }) }
    ]
  }
  if (event.type === 'usage') {
    return [
      {
        event: 'message_delta',
        data: JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: null },
          usage: { output_tokens: event.usage.outputTokens }
        })
      }
    ]
  }
  if (event.type === 'finish') {
    return [
      ...ensureStart(),
      { event: 'content_block_stop', data: JSON.stringify({ type: 'content_block_stop', index: 0 }) },
      {
        event: 'message_delta',
        data: JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: mapAnthropicStopReason(event.reason) },
          usage: { output_tokens: 0 }
        })
      },
      { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) }
    ]
  }
  if (event.type === 'error') {
    return [
      {
        event: 'error',
        data: JSON.stringify({ type: 'error', error: { type: 'api_error', message: event.error.message } })
      }
    ]
  }
  return []
}

export { normalizeToolCalls }
