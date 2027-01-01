import { GatewayError, invalidRequest } from '../gateway/errors.js'

export interface Usage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export interface MessageIR {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
}

export interface GatewayRequestIR {
  protocolIn: 'openai-chat' | 'openai-responses'
  model: string
  stream: boolean
  system: string[]
  messages: MessageIR[]
  parameters: {
    temperature?: number
    topP?: number
    maxTokens?: number
    reasoningEffort?: string
    extra?: Record<string, unknown>
  }
  raw: Record<string, unknown>
}

export interface GatewayResponseIR {
  text: string
  finishReason: string
  usage: Usage
  raw: Record<string, unknown>
}

export type StreamEventIR =
  | { type: 'text-delta'; text: string }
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
        }
        return ''
      })
      .join('')
  }
  return ''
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
    return { role, content: contentToText(row.content) }
  })
}

export function normalizeUsage(raw: unknown): Usage {
  if (!raw || typeof raw !== 'object') {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  }
  const row = raw as Record<string, unknown>
  const input = Number(row.input_tokens ?? row.prompt_tokens ?? row.inputTokens ?? 0) || 0
  const output = Number(row.output_tokens ?? row.completion_tokens ?? row.outputTokens ?? 0) || 0
  const total = Number(row.total_tokens ?? row.totalTokens ?? input + output) || input + output
  const inputDetails = row.input_tokens_details ?? row.prompt_tokens_details
  const details = inputDetails && typeof inputDetails === 'object' ? (inputDetails as Record<string, unknown>) : {}
  const cacheRead =
    Number(row.cache_read_input_tokens ?? row.cacheReadTokens ?? details.cached_tokens ?? 0) || 0
  const cacheWrite = Number(row.cache_creation_input_tokens ?? row.cacheWriteTokens ?? 0) || 0
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: total,
    ...(cacheRead > 0 ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite > 0 ? { cacheWriteTokens: cacheWrite } : {})
  }
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}
