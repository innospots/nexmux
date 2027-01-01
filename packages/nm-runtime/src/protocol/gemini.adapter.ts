import { GatewayError, invalidRequest } from '../gateway/errors.js'
import {
  finishReasonForToolCalls,
  normalizeUsage,
  type GatewayRequestIR,
  type GatewayResponseIR,
  type StreamEventIR,
  type ToolCallIR
} from './ir.js'
import type { UpstreamTarget } from './openai-chat.adapter.js'

function mapFinishReason(reason: unknown): string {
  if (reason === 'STOP') return 'stop'
  if (reason === 'MAX_TOKENS') return 'length'
  if (typeof reason === 'string' && reason !== '') return reason.toLowerCase()
  return 'stop'
}

function textFromCandidates(candidates: unknown): string {
  if (!Array.isArray(candidates)) return ''
  const first = candidates[0] as Record<string, unknown> | undefined
  const content = (first?.content ?? {}) as Record<string, unknown>
  const parts = Array.isArray(content.parts) ? content.parts : []
  return parts
    .map((part) => (part && typeof part === 'object' ? (part as Record<string, unknown>).text : ''))
    .filter((text): text is string => typeof text === 'string')
    .join('')
}

function toolCallsFromCandidates(candidates: unknown): ToolCallIR[] | undefined {
  if (!Array.isArray(candidates)) return undefined
  const calls: ToolCallIR[] = []
  const first = candidates[0] as Record<string, unknown> | undefined
  const content = (first?.content ?? {}) as Record<string, unknown>
  const parts = Array.isArray(content.parts) ? content.parts : []
  for (const [index, part] of parts.entries()) {
    if (!part || typeof part !== 'object') continue
    const fn = (part as Record<string, unknown>).functionCall
    if (!fn || typeof fn !== 'object') continue
    const row = fn as Record<string, unknown>
    const name = typeof row.name === 'string' ? row.name : ''
    if (name === '') continue
    const id = typeof row.id === 'string' && row.id !== '' ? row.id : `call_${index}`
    calls.push({
      id,
      name,
      arguments: JSON.stringify(row.args ?? {})
    })
  }
  return calls.length > 0 ? calls : undefined
}

export function buildGeminiUpstream(
  ir: GatewayRequestIR,
  target: UpstreamTarget
): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  const contents = ir.messages.map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: message.content }]
  }))
  if (contents.length === 0) throw invalidRequest('messages must not be empty', 'messages')
  const body: Record<string, unknown> = { contents }
  if (ir.system.length > 0) body.systemInstruction = { parts: [{ text: ir.system.join('\n') }] }
  const generationConfig: Record<string, unknown> = {}
  if (ir.parameters.temperature !== undefined) generationConfig.temperature = ir.parameters.temperature
  if (ir.parameters.topP !== undefined) generationConfig.topP = ir.parameters.topP
  if (ir.parameters.maxTokens !== undefined) generationConfig.maxOutputTokens = ir.parameters.maxTokens
  if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig
  if (ir.tools !== undefined && ir.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: ir.tools.map((tool) => ({
          name: tool.name,
          ...(tool.description !== undefined ? { description: tool.description } : {}),
          parameters: tool.parameters ?? { type: 'object', properties: {} }
        }))
      }
    ]
  }
  const model = encodeURIComponent(target.upstreamModelId)
  const base = target.baseUrl.replace(/\/+$/, '')
  return {
    url: ir.stream
      ? `${base}/models/${model}:streamGenerateContent?alt=sse`
      : `${base}/models/${model}:generateContent`,
    body,
    headers: {
      'content-type': 'application/json',
      accept: ir.stream ? 'text/event-stream' : 'application/json',
      'x-goog-api-key': target.secret,
      ...(target.headers ?? {})
    }
  }
}

export function parseGeminiResponse(json: unknown): GatewayResponseIR {
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const candidates = row.candidates
  const first = Array.isArray(candidates) ? (candidates[0] as Record<string, unknown> | undefined) : undefined
  const usage = normalizeUsage(row.usageMetadata)
  const toolCalls = toolCallsFromCandidates(candidates)
  const baseReason = mapFinishReason(first?.finishReason)
  return {
    text: textFromCandidates(candidates),
    finishReason: finishReasonForToolCalls(baseReason, toolCalls),
    usage,
    raw: row,
    ...(toolCalls !== undefined ? { toolCalls } : {})
  }
}

export function parseGeminiStreamEvent(data: string): StreamEventIR[] {
  if (data.trim() === '[DONE]') return [{ type: 'finish', reason: 'stop' }]
  let json: unknown
  try {
    json = JSON.parse(data)
  } catch {
    return []
  }
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const events: StreamEventIR[] = []
  const text = textFromCandidates(row.candidates)
  if (text !== '') events.push({ type: 'text-delta', text })
  const toolCalls = toolCallsFromCandidates(row.candidates)
  if (toolCalls !== undefined) {
    for (const toolCall of toolCalls) events.push({ type: 'tool-call', toolCall })
  }
  const usage = normalizeUsage(row.usageMetadata)
  if (usage.totalTokens > 0 || usage.inputTokens > 0 || usage.outputTokens > 0) {
    events.push({ type: 'usage', usage })
  }
  const first = Array.isArray(row.candidates)
    ? (row.candidates[0] as Record<string, unknown> | undefined)
    : undefined
  if (first?.finishReason !== undefined) events.push({ type: 'finish', reason: mapFinishReason(first.finishReason) })
  if (row.error && typeof row.error === 'object') {
    const error = row.error as Record<string, unknown>
    events.push({
      type: 'error',
      error: new GatewayError({
        statusCode: 502,
        code: 'NMX_UPSTREAM_ERROR',
        type: 'upstream_error',
        message: typeof error.message === 'string' ? error.message : 'Gemini upstream error'
      })
    })
  }
  return events
}
