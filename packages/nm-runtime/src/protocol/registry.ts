import { invalidRequest } from '../gateway/errors.js'
import type { GatewayProtocol } from '../gateway/types.js'
import {
  buildChatUpstream,
  parseChatInbound,
  parseChatResponse,
  parseChatStreamEvent,
  serializeChatResponse,
  serializeChatStreamEvent
} from './openai-chat.adapter.js'
import {
  buildResponsesUpstream,
  parseResponsesInbound,
  parseResponsesJson,
  parseResponsesStreamEvent,
  serializeResponsesResponse,
  serializeResponsesStreamEvent
} from './openai-responses.adapter.js'
import {
  buildAnthropicUpstream,
  parseAnthropicInbound,
  parseAnthropicJson,
  parseAnthropicStreamEvent,
  serializeAnthropicResponse,
  serializeAnthropicStreamEvent
} from './anthropic.adapter.js'
import { buildGeminiUpstream, parseGeminiResponse, parseGeminiStreamEvent } from './gemini.adapter.js'
import type { GatewayRequestIR, GatewayResponseIR, SerializedSseEvent, StreamEventIR } from './ir.js'
import type { UpstreamTarget } from './openai-chat.adapter.js'

export type UpstreamProtocol = 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini'

export function normalizeUpstreamProtocol(protocol: string | null | undefined): UpstreamProtocol {
  const value = (protocol ?? '').toLowerCase()
  if (value === 'openai-responses' || value === 'responses') return 'openai-responses'
  if (value === 'anthropic-messages' || value === 'anthropic') return 'anthropic-messages'
  if (value === 'gemini' || value === 'google-generative-ai' || value === 'google') return 'gemini'
  if (
    value === 'openai-chat' ||
    value === 'openai-completions' ||
    value === 'openai-compatible' ||
    value === 'openai' ||
    value === ''
  ) {
    return 'openai-chat'
  }
  throw invalidRequest(`Unsupported provider protocol: ${protocol}`)
}

export function isBuiltinUpstreamProtocol(protocol: string | null | undefined): boolean {
  try {
    normalizeUpstreamProtocol(protocol)
    return true
  } catch {
    return false
  }
}

export function parseInbound(protocolIn: GatewayProtocol, body: unknown): GatewayRequestIR {
  if (protocolIn === 'anthropic-messages') return parseAnthropicInbound(body)
  if (protocolIn === 'openai-responses') return parseResponsesInbound(body)
  if (protocolIn === 'openai-embeddings') throw invalidRequest('embeddings are handled by the embeddings adapter')
  return parseChatInbound(body, 'openai-chat')
}

export function buildUpstream(upstreamProtocol: UpstreamProtocol, ir: GatewayRequestIR, target: UpstreamTarget) {
  if (upstreamProtocol === 'openai-responses') return buildResponsesUpstream(ir, target)
  if (upstreamProtocol === 'anthropic-messages') return buildAnthropicUpstream(ir, target)
  if (upstreamProtocol === 'gemini') return buildGeminiUpstream(ir, target)
  return buildChatUpstream(ir, target)
}

export function parseUpstreamResponse(
  upstreamProtocol: UpstreamProtocol,
  json: unknown,
  ir: GatewayRequestIR
): GatewayResponseIR {
  if (upstreamProtocol === 'openai-responses') return parseResponsesJson(json, ir.raw)
  if (upstreamProtocol === 'anthropic-messages') return parseAnthropicJson(json, ir.raw)
  if (upstreamProtocol === 'gemini') return parseGeminiResponse(json)
  return parseChatResponse(json, ir.raw)
}

export function parseUpstreamStreamEvent(
  upstreamProtocol: UpstreamProtocol,
  data: string,
  eventName?: string
): StreamEventIR[] {
  if (upstreamProtocol === 'openai-responses') return parseResponsesStreamEvent(data, eventName)
  if (upstreamProtocol === 'anthropic-messages') return parseAnthropicStreamEvent(data, eventName)
  if (upstreamProtocol === 'gemini') return parseGeminiStreamEvent(data)
  return parseChatStreamEvent(data)
}

export function serializeResponse(
  protocolIn: GatewayProtocol,
  response: GatewayResponseIR,
  requestedModel: string,
  responseId: string,
  createdAt: number
): Record<string, unknown> {
  if (protocolIn === 'anthropic-messages') {
    return serializeAnthropicResponse(response, requestedModel, responseId, createdAt)
  }
  if (protocolIn === 'openai-responses') {
    return serializeResponsesResponse(response, requestedModel, responseId, createdAt)
  }
  return serializeChatResponse(response, requestedModel, responseId, createdAt)
}

export function serializeStreamEvent(
  protocolIn: GatewayProtocol,
  event: StreamEventIR,
  state: { id: string; model: string; created: number; sentRole?: boolean; started?: boolean }
): SerializedSseEvent[] {
  if (protocolIn === 'anthropic-messages') {
    return serializeAnthropicStreamEvent(event, {
      id: state.id,
      model: state.model,
      created: state.created,
      started: state.started === true
    })
  }
  if (protocolIn === 'openai-responses') {
    return serializeResponsesStreamEvent(event, {
      id: state.id,
      model: state.model,
      created: state.created,
      started: state.started === true
    })
  }
  return serializeChatStreamEvent(event, {
    id: state.id,
    model: state.model,
    created: state.created,
    sentRole: state.sentRole === true
  })
}
