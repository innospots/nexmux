import { invalidRequest } from '../gateway/errors.js'
import type { GatewayProtocol } from '../gateway/types.js'
import { buildChatUpstream, parseChatInbound, parseChatResponse, parseChatStreamEvent, serializeChatResponse, serializeChatStreamEvent } from './openai-chat.adapter.js'
import { buildResponsesUpstream, parseResponsesInbound, parseResponsesJson, parseResponsesStreamEvent, serializeResponsesResponse, serializeResponsesStreamEvent } from './openai-responses.adapter.js'
import type { GatewayRequestIR, GatewayResponseIR, SerializedSseEvent, StreamEventIR } from './ir.js'
import type { UpstreamTarget } from './openai-chat.adapter.js'

export type UpstreamProtocol = 'openai-chat' | 'openai-responses'

export function normalizeUpstreamProtocol(protocol: string | null | undefined): UpstreamProtocol {
  const value = (protocol ?? '').toLowerCase()
  if (value === 'openai-responses' || value === 'responses') return 'openai-responses'
  if (value === 'openai-chat' || value === 'openai-completions' || value === 'openai' || value === 'openai-compatible' || value === '') return 'openai-chat'
  throw invalidRequest(`Unsupported provider protocol: ${protocol}`)
}

export function parseInbound(protocolIn: GatewayProtocol, body: unknown): GatewayRequestIR {
  if (protocolIn === 'openai-responses') return parseResponsesInbound(body)
  return parseChatInbound(body, protocolIn)
}

export function buildUpstream(upstreamProtocol: UpstreamProtocol, ir: GatewayRequestIR, target: UpstreamTarget) {
  return upstreamProtocol === 'openai-responses' ? buildResponsesUpstream(ir, target) : buildChatUpstream(ir, target)
}

export function parseUpstreamResponse(upstreamProtocol: UpstreamProtocol, json: unknown, ir: GatewayRequestIR): GatewayResponseIR {
  return upstreamProtocol === 'openai-responses' ? parseResponsesJson(json, ir.raw) : parseChatResponse(json, ir.raw)
}

export function parseUpstreamStreamEvent(upstreamProtocol: UpstreamProtocol, data: string, eventName?: string): StreamEventIR[] {
  return upstreamProtocol === 'openai-responses' ? parseResponsesStreamEvent(data, eventName) : parseChatStreamEvent(data)
}

export function serializeResponse(
  protocolIn: GatewayProtocol,
  response: GatewayResponseIR,
  requestedModel: string,
  responseId: string,
  createdAt: number
): Record<string, unknown> {
  return protocolIn === 'openai-responses'
    ? serializeResponsesResponse(response, requestedModel, responseId, createdAt)
    : serializeChatResponse(response, requestedModel, responseId, createdAt)
}

export function serializeStreamEvent(
  protocolIn: GatewayProtocol,
  event: StreamEventIR,
  state: { id: string; model: string; created: number; sentRole?: boolean; started?: boolean }
): SerializedSseEvent[] {
  if (protocolIn === 'openai-responses') {
    return serializeResponsesStreamEvent(event, { id: state.id, model: state.model, created: state.created, started: state.started === true })
  }
  return serializeChatStreamEvent(event, { id: state.id, model: state.model, created: state.created, sentRole: state.sentRole === true })
}
