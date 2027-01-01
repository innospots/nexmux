import { GatewayError, invalidRequest } from '../gateway/errors.js'
import { estimateTokens, normalizeUsage, type Usage } from './ir.js'
import type { UpstreamTarget } from './openai-chat.adapter.js'
import type { UpstreamProtocol } from './registry.js'

export interface EmbeddingsRequestIR {
  model: string
  inputs: string[]
  encodingFormat?: string
  dimensions?: number
  raw: Record<string, unknown>
}

export interface EmbeddingsResponseIR {
  vectors: number[][]
  usage: Usage
  raw: unknown
}

export function parseEmbeddingsInbound(body: unknown): EmbeddingsRequestIR {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalidRequest('request body must be a JSON object')
  const raw = body as Record<string, unknown>
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (model === '') throw invalidRequest('model is required', 'model')
  const rawInput = raw.input
  const inputs =
    typeof rawInput === 'string'
      ? [rawInput]
      : Array.isArray(rawInput) && rawInput.every((item) => typeof item === 'string')
        ? (rawInput as string[])
        : []
  if (inputs.length === 0) throw invalidRequest('input must be a non-empty string or string array', 'input')
  const request: EmbeddingsRequestIR = { model, inputs, raw }
  if (typeof raw.encoding_format === 'string') request.encodingFormat = raw.encoding_format
  if (typeof raw.dimensions === 'number') request.dimensions = raw.dimensions
  return request
}

export function buildEmbeddingsUpstream(
  upstreamProtocol: UpstreamProtocol,
  ir: EmbeddingsRequestIR,
  target: UpstreamTarget
): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  if (upstreamProtocol === 'gemini') {
    const baseUrl = target.baseUrl.replace(/\/+$/, '')
    const model = encodeURIComponent(target.upstreamModelId)
    return {
      url: `${baseUrl}/models/${model}:batchEmbedContents`,
      body: {
        requests: ir.inputs.map((text) => ({
          model: `models/${target.upstreamModelId}`,
          content: { parts: [{ text }] }
        }))
      },
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-goog-api-key': target.secret,
        ...(target.headers ?? {})
      }
    }
  }
  if (upstreamProtocol === 'anthropic-messages') {
    throw new GatewayError({
      statusCode: 400,
      code: 'NMX_PROTOCOL_UNSUPPORTED',
      type: 'invalid_request_error',
      message: 'Provider protocol does not support embeddings'
    })
  }
  const body: Record<string, unknown> = {
    model: target.upstreamModelId,
    input: ir.inputs
  }
  if (ir.encodingFormat !== undefined) body.encoding_format = ir.encodingFormat
  if (ir.dimensions !== undefined) body.dimensions = ir.dimensions
  return {
    url: `${target.baseUrl.replace(/\/+$/, '')}/embeddings`,
    body,
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${target.secret}`,
      ...(target.headers ?? {})
    }
  }
}

export function parseEmbeddingsResponse(upstreamProtocol: UpstreamProtocol, json: unknown, ir: EmbeddingsRequestIR): EmbeddingsResponseIR {
  const row = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  if (upstreamProtocol === 'gemini') {
    const rawList = Array.isArray(row.embeddings) ? row.embeddings : []
    const vectors = rawList.map((item) => {
      const values = item && typeof item === 'object' ? (item as Record<string, unknown>).values : undefined
      return Array.isArray(values) ? values.map((value) => Number(value)) : []
    })
    if (vectors.length === 0) {
      throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error', message: 'Gemini embeddings response is invalid' })
    }
    const inputTokens = ir.inputs.reduce((sum, text) => sum + estimateTokens(text), 0)
    return {
      vectors,
      usage: { inputTokens, outputTokens: 0, totalTokens: inputTokens },
      raw: row
    }
  }
  const data = Array.isArray(row.data) ? (row.data as Array<Record<string, unknown>>) : []
  const ordered = [...data].sort((left, right) => Number(left.index ?? 0) - Number(right.index ?? 0))
  const vectors = ordered.map((item) => {
    const embedding = item.embedding
    if (Array.isArray(embedding)) return embedding.map((value) => Number(value))
    if (typeof embedding === 'string') {
      return [...Buffer.from(embedding, 'base64')].flatMap((byte, index, arr) =>
        index % 4 === 0 ? [new DataView(Uint8Array.from(arr).buffer).getFloat32(index, true)] : []
      )
    }
    return []
  })
  if (vectors.length === 0) {
    throw new GatewayError({ statusCode: 502, code: 'NMX_UPSTREAM_ERROR', type: 'upstream_error', message: 'Embeddings response is invalid' })
  }
  const usage = normalizeUsage(row.usage)
  return {
    vectors,
    usage: usage.totalTokens > 0 ? usage : { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    raw: row
  }
}

export function serializeEmbeddingsResponse(
  response: EmbeddingsResponseIR,
  requestedModel: string
): Record<string, unknown> {
  return {
    object: 'list',
    data: response.vectors.map((embedding, index) => ({
      object: 'embedding',
      index,
      embedding
    })),
    model: requestedModel,
    usage: {
      prompt_tokens: response.usage.inputTokens,
      total_tokens: response.usage.totalTokens
    }
  }
}
