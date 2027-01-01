import { GatewayError, invalidRequest } from '../gateway/errors.js'
import {
  contentToText,
  estimateTokens,
  finishReasonForToolCalls,
  normalizeMessages,
  normalizeToolCalls,
  normalizeToolDefinitions,
  normalizeUsage,
  type GatewayRequestIR,
  type GatewayResponseIR,
  type MessageIR,
  type SerializedSseEvent,
  type StreamEventIR,
  type ToolCallIR
} from './ir.js'
import type { UpstreamTarget } from './openai-chat.adapter.js'

function parseInput(raw: unknown): MessageIR[] {
  if (typeof raw === 'string') return [{ role: 'user', content: raw }]
  if (!Array.isArray(raw)) throw invalidRequest('input is required', 'input')
  const messages: MessageIR[] = []
  for (const [index, entry] of raw.entries()) {
    if (typeof entry === 'string') {
      messages.push({ role: 'user', content: entry })
      continue
    }
    if (!entry || typeof entry !== 'object') {
      throw invalidRequest(`input[${index}] must be an object or string`, `input[${index}]`)
    }
    const row = entry as Record<string, unknown>
    if (row.type === 'function_call') {
      const toolCall = normalizeToolCalls([row])?.[0]
      if (toolCall !== undefined) {
        messages.push({ role: 'assistant', content: '', toolCalls: [toolCall] })
      }
      continue
    }
    if (row.type === 'function_call_output') {
      messages.push({
        role: 'tool',
        content: contentToText(row.output),
        ...(typeof row.call_id === 'string' ? { toolCallId: row.call_id } : {}),
        ...(typeof row.name === 'string' ? { name: row.name } : {})
      })
      continue
    }
    const roleRaw = typeof row.role === 'string' ? row.role : 'user'
    const role = roleRaw === 'system' || roleRaw === 'assistant' || roleRaw === 'tool' ? roleRaw : 'user'
    const content =
      typeof row.content === 'string'
        ? row.content
        : Array.isArray(row.content)
          ? contentToText(row.content)
          : contentToText(row.text ?? row.input_text ?? row)
    const message: MessageIR = { role, content }
    if (typeof row.name === 'string' && row.name !== '') message.name = row.name
    if (typeof row.call_id === 'string' && row.call_id !== '') message.toolCallId = row.call_id
    const toolCalls = normalizeToolCalls(row.tool_calls)
    if (toolCalls !== undefined) message.toolCalls = toolCalls
    messages.push(message)
  }
  return messages
}

export function parseResponsesInbound(body: unknown): GatewayRequestIR {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalidRequest('request body must be a JSON object')
  const raw = body as Record<string, unknown>
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (model === '') throw invalidRequest('model is required', 'model')
  if (raw.stream !== undefined && typeof raw.stream !== 'boolean') throw invalidRequest('stream must be boolean', 'stream')
  const messages = parseInput(raw.input)
  if (messages.length === 0) throw invalidRequest('input must not be empty', 'input')
  const system: string[] = []
  if (typeof raw.instructions === 'string' && raw.instructions.trim() !== '') system.push(raw.instructions)
  for (const message of messages.filter((item) => item.role === 'system')) system.push(message.content)
  const parameters: GatewayRequestIR['parameters'] = {}
  if (typeof raw.temperature === 'number') parameters.temperature = raw.temperature
  if (typeof raw.top_p === 'number') parameters.topP = raw.top_p
  const maxTokens = raw.max_output_tokens ?? raw.max_tokens
  if (typeof maxTokens === 'number') parameters.maxTokens = maxTokens
  if (typeof raw.reasoning_effort === 'string') parameters.reasoningEffort = raw.reasoning_effort
  else if (raw.reasoning && typeof raw.reasoning === 'object') {
    const effort = (raw.reasoning as Record<string, unknown>).effort
    if (typeof effort === 'string') parameters.reasoningEffort = effort
  }
  const tools = normalizeToolDefinitions(raw.tools)
  const ir: GatewayRequestIR = {
    protocolIn: 'openai-responses',
    model,
    stream: raw.stream === true,
    system,
    messages: messages.filter((item) => item.role !== 'system'),
    parameters,
    raw
  }
  if (tools !== undefined) ir.tools = tools
  if (raw.tool_choice !== undefined) ir.toolChoice = raw.tool_choice
  return ir
}

function mapResponsesInput(messages: MessageIR[]): Array<Record<string, unknown>> {
  const items: Array<Record<string, unknown>> = []
  for (const message of messages) {
    if (message.role === 'tool') {
      items.push({
        type: 'function_call_output',
        call_id: message.toolCallId ?? '',
        output: message.content,
        ...(message.name !== undefined ? { name: message.name } : {})
      })
      continue
    }
    if (message.role === 'assistant' && message.toolCalls !== undefined && message.toolCalls.length > 0) {
      if (message.content !== '') items.push({ role: 'assistant', content: message.content })
      for (const call of message.toolCalls) {
        items.push({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments: call.arguments
        })
      }
      continue
    }
    items.push({
      role: message.role,
      content: message.content,
      ...(message.name !== undefined ? { name: message.name } : {})
    })
  }
  return items
}

export function buildResponsesUpstream(ir: GatewayRequestIR, target: UpstreamTarget): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  const body: Record<string, unknown> = {
    model: target.upstreamModelId,
    input: mapResponsesInput(ir.messages)
  }
  if (ir.system.length > 0) body.instructions = ir.system.join('\n')
  if (ir.stream) body.stream = true
  if (ir.parameters.temperature !== undefined) body.temperature = ir.parameters.temperature
  if (ir.parameters.topP !== undefined) body.top_p = ir.parameters.topP
  if (ir.parameters.maxTokens !== undefined) body.max_output_tokens = ir.parameters.maxTokens
  if (ir.parameters.reasoningEffort !== undefined) {
    body.reasoning = { effort: ir.parameters.reasoningEffort }
  }
  if (ir.tools !== undefined && ir.tools.length > 0) {
    body.tools = ir.tools.map((tool) => ({
      type: 'function',
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      parameters: tool.parameters ?? { type: 'object', properties: {} }
    }))
  }
  if (ir.toolChoice !== undefined) body.tool_choice = ir.toolChoice
  return {
    url: `${target.baseUrl.replace(/\/+$/, '')}/responses`,
    body,
    headers: {
      'content-type': 'application/json',
      accept: ir.stream ? 'text/event-stream' : 'application/json',
      authorization: `Bearer ${target.secret}`,
      ...(target.headers ?? {})
    }
  }
}

export function parseResponsesJson(json: unknown, raw: Record<string, unknown>): GatewayResponseIR {
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  let text = typeof row.output_text === 'string' ? row.output_text : ''
  const toolCalls: ToolCallIR[] = []
  if (Array.isArray(row.output)) {
    const parts: string[] = []
    for (const item of row.output) {
      if (!item || typeof item !== 'object') continue
      const rowItem = item as Record<string, unknown>
      if (rowItem.type === 'function_call') {
        const call = normalizeToolCalls([rowItem])?.[0]
        if (call !== undefined) toolCalls.push(call)
        continue
      }
      if (Array.isArray(rowItem.content)) {
        for (const content of rowItem.content) {
          if (content && typeof content === 'object') {
            const c = content as Record<string, unknown>
            if (typeof c.text === 'string') parts.push(c.text)
            else if (typeof c.output_text === 'string') parts.push(c.output_text)
          } else if (typeof content === 'string') parts.push(content)
        }
      }
    }
    if (text === '') text = parts.join('')
  }
  if (text === '' && Array.isArray(row.choices)) {
    const first = row.choices[0] as Record<string, unknown> | undefined
    const message = (first?.message ?? {}) as Record<string, unknown>
    text = contentToText(message.content)
    const messageToolCalls = normalizeToolCalls(message.tool_calls)
    if (messageToolCalls !== undefined) toolCalls.push(...messageToolCalls)
  }
  const usage = normalizeUsage(row.usage)
  const finalUsage = usage.totalTokens > 0
    ? usage
    : {
        inputTokens: estimateTokens(JSON.stringify(raw.input ?? '')),
        outputTokens: estimateTokens(text),
        totalTokens: estimateTokens(JSON.stringify(raw.input ?? '')) + estimateTokens(text)
      }
  const baseReason = typeof row.status === 'string' && row.status !== 'completed' ? row.status : 'stop'
  return {
    text,
    finishReason: finishReasonForToolCalls(baseReason, toolCalls.length > 0 ? toolCalls : undefined),
    usage: finalUsage,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    raw: row
  }
}

export function parseResponsesStreamEvent(data: string, eventName?: string): StreamEventIR[] {
  if (data.trim() === '[DONE]') return [{ type: 'finish', reason: 'stop' }]
  let json: unknown
  try {
    json = JSON.parse(data)
  } catch {
    return []
  }
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const type = typeof row.type === 'string' ? row.type : eventName ?? ''
  if (type === 'response.output_text.delta' || type === 'response.content_part.delta') {
    const delta = typeof row.delta === 'string' ? row.delta : typeof row.text === 'string' ? row.text : ''
    return delta === '' ? [] : [{ type: 'text-delta', text: delta }]
  }
  if (type === 'response.completed' || type === 'response.done') {
    const response = (row.response ?? row) as Record<string, unknown>
    const usage = normalizeUsage(response.usage ?? row.usage)
    const events: StreamEventIR[] = []
    if (usage.totalTokens > 0) events.push({ type: 'usage', usage })
    events.push({ type: 'finish', reason: 'stop' })
    return events
  }
  if (type === 'response.failed' || type === 'error' || type === 'response.error') {
    const response = (row.response ?? row) as Record<string, unknown>
    const error = (response.error ?? row.error ?? {}) as Record<string, unknown>
    return [
      {
        type: 'error',
        error: new GatewayError({
          statusCode: 502,
          code: typeof error.code === 'string' ? error.code : 'NMX_UPSTREAM_ERROR',
          type: 'upstream_error',
          message: typeof error.message === 'string' ? error.message : 'Upstream response failed'
        })
      }
    ]
  }
  if (type === 'response.output_item.done' && row.item && typeof row.item === 'object') {
    const item = row.item as Record<string, unknown>
    if (item.type === 'function_call') {
      const call = normalizeToolCalls([item])?.[0]
      return call !== undefined ? [{ type: 'tool-call', toolCall: call }] : []
    }
    const text = contentToText(item.content)
    return text === '' ? [] : [{ type: 'text-delta', text }]
  }
  if (typeof row.delta === 'string' && row.delta !== '') return [{ type: 'text-delta', text: row.delta }]
  return []
}

export function serializeResponsesResponse(response: GatewayResponseIR, requestedModel: string, responseId: string, createdAt: number): Record<string, unknown> {
  const usage = {
    input_tokens: response.usage.inputTokens,
    output_tokens: response.usage.outputTokens,
    total_tokens: response.usage.totalTokens,
    ...(response.usage.cacheReadTokens ? { input_tokens_details: { cached_tokens: response.usage.cacheReadTokens } } : {})
  }
  const output: Array<Record<string, unknown>> = []
  if (response.text !== '' || (response.toolCalls ?? []).length === 0) {
    output.push({
      id: `msg_${responseId}`,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: response.text, annotations: [] }]
    })
  }
  for (const [index, call] of (response.toolCalls ?? []).entries()) {
    output.push({
      id: `fc_${responseId}_${index}`,
      type: 'function_call',
      call_id: call.id,
      name: call.name,
      arguments: call.arguments,
      status: 'completed'
    })
  }
  return {
    id: responseId,
    object: 'response',
    created_at: Math.floor(createdAt / 1000),
    model: requestedModel,
    status: 'completed',
    output_text: response.text,
    output,
    usage
  }
}

function serializeFunctionCallItem(call: ToolCallIR, index: number, responseId: string): Record<string, unknown> {
  return {
    id: `fc_${responseId}_${index}`,
    type: 'function_call',
    call_id: call.id,
    name: call.name,
    arguments: call.arguments,
    status: 'completed'
  }
}

export function serializeResponsesStreamEvent(
  event: StreamEventIR,
  state: { id: string; model: string; created: number; started: boolean }
): SerializedSseEvent[] {
  if (event.type === 'text-delta') {
    const events: SerializedSseEvent[] = []
    if (!state.started) {
      state.started = true
      events.push({
        event: 'response.created',
        data: JSON.stringify({
          type: 'response.created',
          response: { id: state.id, object: 'response', created_at: Math.floor(state.created / 1000), model: state.model, status: 'in_progress' }
        })
      })
    }
    events.push({
      event: 'response.output_text.delta',
      data: JSON.stringify({ type: 'response.output_text.delta', delta: event.text, output_index: 0, content_index: 0 })
    })
    return events
  }
  if (event.type === 'tool-call') {
    const item = serializeFunctionCallItem(event.toolCall, 0, state.id)
    return [
      {
        event: 'response.output_item.done',
        data: JSON.stringify({ type: 'response.output_item.done', output_index: 0, item })
      }
    ]
  }
  if (event.type === 'usage') {
    return [
      {
        event: 'response.usage',
        data: JSON.stringify({
          type: 'response.usage',
          usage: {
            input_tokens: event.usage.inputTokens,
            output_tokens: event.usage.outputTokens,
            total_tokens: event.usage.totalTokens
          }
        })
      }
    ]
  }
  if (event.type === 'finish') {
    return [
      {
        event: 'response.completed',
        data: JSON.stringify({
          type: 'response.completed',
          response: { id: state.id, object: 'response', status: 'completed', model: state.model }
        })
      }
    ]
  }
  if (event.type === 'error') {
    return [{ event: 'error', data: JSON.stringify({ type: 'error', error: event.error.toBody().error }) }]
  }
  return []
}

export { normalizeMessages }
