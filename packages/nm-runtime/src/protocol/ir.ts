import { GatewayError, invalidRequest } from '../gateway/errors.js'
import type { GatewayProtocol } from '../gateway/types.js'

export interface Usage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export interface ToolDefinitionIR {
  name: string
  description?: string
  parameters?: Record<string, unknown>
}

export interface ToolCallIR {
  id: string
  name: string
  arguments: string
}

export interface MessageIR {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  name?: string
  toolCallId?: string
  toolCalls?: ToolCallIR[]
}

export interface GatewayRequestIR {
  protocolIn: GatewayProtocol
  model: string
  stream: boolean
  system: string[]
  messages: MessageIR[]
  tools?: ToolDefinitionIR[]
  toolChoice?: unknown
  parameters: {
    temperature?: number
    topP?: number
    maxTokens?: number
    reasoningEffort?: string
    tools?: unknown[]
    toolChoice?: unknown
    extra?: Record<string, unknown>
  }
  raw: Record<string, unknown>
}

export interface GatewayResponseIR {
  text: string
  finishReason: string
  usage: Usage
  toolCalls?: ToolCallIR[]
  raw: Record<string, unknown>
}

export type StreamEventIR =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; toolCall: ToolCallIR }
  | { type: 'usage'; usage: Usage }
  | { type: 'finish'; reason?: string }
  | { type: 'error'; error: GatewayError }

export interface SerializedSseEvent {
  event?: string
  data: string
}

export function contentToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          const row = part as Record<string, unknown>
          if (typeof row.text === 'string') return row.text
          if (typeof row.content === 'string') return row.content
          if (typeof row.output_text === 'string') return row.output_text
          if (typeof row.content === 'object') return contentToText(row.content)
        }
        return ''
      })
      .join('')
  }
  return ''
}

export function normalizeToolCalls(raw: unknown): ToolCallIR[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const result: ToolCallIR[] = []
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const fn = (row.function ?? row) as Record<string, unknown>
    const name = typeof fn.name === 'string' ? fn.name : typeof row.name === 'string' ? row.name : ''
    if (name === '') continue
    const argsRaw = fn.arguments ?? row.arguments ?? row.input ?? '{}'
    const args = typeof argsRaw === 'string' ? argsRaw : JSON.stringify(argsRaw ?? {})
    const id =
      typeof row.call_id === 'string' && row.call_id !== ''
        ? row.call_id
        : typeof row.id === 'string' && row.id !== ''
          ? row.id
          : `call_${index}`
    result.push({ id, name, arguments: args })
  }
  return result.length > 0 ? result : undefined
}

export function normalizeToolDefinitions(raw: unknown): ToolDefinitionIR[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const result: ToolDefinitionIR[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const fn = (row.function !== null && typeof row.function === 'object' ? row.function : row) as Record<string, unknown>
    const name = typeof fn.name === 'string' ? fn.name : ''
    if (name === '') continue
    const parametersRaw = fn.parameters ?? fn.input_schema ?? fn.inputSchema ?? row.parameters ?? row.input_schema
    const definition: ToolDefinitionIR = { name }
    if (typeof fn.description === 'string') definition.description = fn.description
    if (parametersRaw && typeof parametersRaw === 'object' && !Array.isArray(parametersRaw)) {
      definition.parameters = parametersRaw as Record<string, unknown>
    }
    result.push(definition)
  }
  return result.length > 0 ? result : undefined
}

export function parseToolArguments(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

export function normalizeMessages(raw: unknown, required = true): MessageIR[] {
  if (!Array.isArray(raw)) {
    if (required) throw invalidRequest('messages must be an array', 'messages')
    return []
  }
  return raw.map((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw invalidRequest(`messages[${index}] must be an object`, `messages[${index}]`)
    }
    const row = entry as Record<string, unknown>
    const roleRaw = typeof row.role === 'string' ? row.role : 'user'
    const role = roleRaw === 'system' || roleRaw === 'assistant' || roleRaw === 'tool' ? roleRaw : 'user'
    const message: MessageIR = { role, content: contentToText(row.content) }
    if (typeof row.name === 'string' && row.name !== '') message.name = row.name
    if (typeof row.tool_call_id === 'string' && row.tool_call_id !== '') message.toolCallId = row.tool_call_id
    const toolCalls = normalizeToolCalls(row.tool_calls)
    if (toolCalls !== undefined) message.toolCalls = toolCalls
    return message
  })
}

export function normalizeUsage(raw: unknown): Usage {
  if (!raw || typeof raw !== 'object') {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  }
  const row = raw as Record<string, unknown>
  const input =
    Number(row.input_tokens ?? row.prompt_tokens ?? row.promptTokenCount ?? row.inputTokens ?? 0) || 0
  const output =
    Number(row.output_tokens ?? row.completion_tokens ?? row.candidatesTokenCount ?? row.outputTokens ?? 0) || 0
  const total =
    Number(row.total_tokens ?? row.totalTokens ?? row.totalTokenCount ?? input + output) || input + output
  const inputDetails = row.input_tokens_details ?? row.prompt_tokens_details
  const details = inputDetails && typeof inputDetails === 'object' ? (inputDetails as Record<string, unknown>) : {}
  const cacheRead =
    Number(row.cache_read_input_tokens ?? row.cacheReadTokens ?? row.cachedContentTokenCount ?? details.cached_tokens ?? 0) || 0
  const cacheWrite = Number(row.cache_creation_input_tokens ?? row.cacheWriteTokens ?? 0) || 0
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: total,
    ...(cacheRead > 0 ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite > 0 ? { cacheWriteTokens: cacheWrite } : {})
  }
}

export function mergeUsage(current: Usage, incoming: Usage): Usage {
  const inputTokens = incoming.inputTokens > 0 ? incoming.inputTokens : current.inputTokens
  const outputTokens = incoming.outputTokens > 0 ? incoming.outputTokens : current.outputTokens
  const totalTokens = Math.max(incoming.totalTokens, inputTokens + outputTokens)
  const cacheReadTokens = incoming.cacheReadTokens ?? current.cacheReadTokens
  const cacheWriteTokens = incoming.cacheWriteTokens ?? current.cacheWriteTokens
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {})
  }
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}

export function finishReasonForToolCalls(finishReason: string, toolCalls: ToolCallIR[] | undefined): string {
  if (toolCalls !== undefined && toolCalls.length > 0 && finishReason === 'stop') return 'tool_calls'
  return finishReason
}
