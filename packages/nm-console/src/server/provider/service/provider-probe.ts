import { performance } from 'node:perf_hooks'
import { ValidationError } from '@comlino/base'
import { asRecord, str } from '../../shared/query.js'
import { assertSafeOutboundUrl, privateOutboundAllowed } from '@nexmux/nm-core'

export const PROTOCOL_LABELS: Record<string, string> = {
  'openai-completions': 'OpenAI 兼容',
  'openai-chat': 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic 兼容',
  'google-generative-ai': 'Gemini 兼容',
  'typesafe-system-one': 'System One'
}

const PROBE_TIMEOUT_MS = 5_000

export interface ProviderModelOption {
  id: string
  name: string
}

export interface ProviderModelsProbeResult {
  ok: boolean
  protocolOk: boolean
  keyOk: boolean
  models: ProviderModelOption[]
  latencyMs: number
  status?: number
  detail: string
}

export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return baseUrl.toLowerCase()
  }
}

export function detectProtocolForUrl(baseUrl: string): string {
  const host = hostOf(baseUrl)
  if (host.includes('anthropic')) return 'anthropic-messages'
  if (host.includes('generativelanguage') || host.includes('gemini') || host.includes('googleapis')) return 'google-generative-ai'
  if (host.includes('openai')) return 'openai-responses'
  if (host.includes('typesafe') || host.includes('systemone')) return 'typesafe-system-one'
  return 'openai-chat'
}

function sanitizeProbeError(error: unknown, apiKey: string): string {
  let message = error instanceof Error ? error.message : String(error)
  if (apiKey !== '') message = message.split(apiKey).join('***')
  message = message.replace(/\s+/g, ' ').trim()
  if (message === '') return '无法连接上游服务'
  return message.length > 180 ? `${message.slice(0, 177)}...` : message
}

function parseModels(payload: unknown): ProviderModelOption[] {
  const record = asRecord(payload)
  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(record.data)
      ? record.data
      : Array.isArray(record.models)
        ? record.models
        : []
  const seen = new Set<string>()
  const result: ProviderModelOption[] = []
  for (const item of rawList) {
    let rawId = ''
    let rawName = ''
    if (typeof item === 'string') {
      rawId = item.trim()
      rawName = rawId
    } else if (item !== null && typeof item === 'object') {
      const row = item as Record<string, unknown>
      rawId = str(row.id) || str(row.model) || str(row.modelId) || str(row.name)
      rawName = str(row.displayName) || str(row.name) || rawId
    }
    const id = rawId.replace(/^models\//i, '').trim()
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    result.push({ id, name: rawName.replace(/^models\//i, '').trim() || id })
  }
  return result
}

function authHeadersOf(protocol: string, apiKey: string): Record<string, string> {
  if (protocol === 'anthropic-messages') {
    return {
      ...(apiKey !== '' ? { 'x-api-key': apiKey } : {}),
      'anthropic-version': '2023-06-01'
    }
  }
  if (protocol === 'google-generative-ai') {
    return apiKey !== '' ? { 'x-goog-api-key': apiKey } : {}
  }
  return apiKey !== '' ? { authorization: `Bearer ${apiKey}` } : {}
}

/**
 * Probe an upstream provider's model catalog through its real HTTP API.
 * Outbound URLs are SSRF-checked, redirects are rejected, and errors never
 * echo the credential.
 */
export async function probeProviderModels(input: {
  baseUrl: string
  protocol: string
  apiKey: string
  timeoutMs?: number
  fetcher?: typeof fetch
}): Promise<ProviderModelsProbeResult> {
  const baseUrl = input.baseUrl.trim()
  const protocol = input.protocol.trim()
  const apiKey = input.apiKey.trim()
  const timeoutMs = Math.max(500, input.timeoutMs ?? PROBE_TIMEOUT_MS)
  if (PROTOCOL_LABELS[protocol] === undefined) {
    return { ok: false, protocolOk: false, keyOk: false, models: [], latencyMs: 0, detail: '不支持的协议类型' }
  }
  let endpoint: URL
  try {
    const safe = assertSafeOutboundUrl(baseUrl, { allowPrivate: privateOutboundAllowed(), purpose: 'provider' })
    endpoint = new URL(`${safe.toString().replace(/\/+$/, '')}/models`)
  } catch (error) {
    const message = error instanceof Error && error.name === 'OutboundUrlError'
      ? `Base URL 被安全策略拒绝：${sanitizeProbeError(error, apiKey)}`
      : sanitizeProbeError(error, apiKey)
    return { ok: false, protocolOk: false, keyOk: false, models: [], latencyMs: 0, detail: message }
  }
  const fetcher = input.fetcher ?? fetch
  const started = performance.now()
  try {
    const response = await fetcher(endpoint, {
      method: 'GET',
      headers: { accept: 'application/json', ...authHeadersOf(protocol, apiKey) },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    })
    const latencyMs = Math.round(performance.now() - started)
    const protocolOk = response.status !== 404
    const keyOk = response.status !== 401 && response.status !== 403
    if (!response.ok) {
      return {
        ok: false,
        protocolOk,
        keyOk,
        models: [],
        latencyMs,
        status: response.status,
        detail: `上游返回 HTTP ${response.status}${keyOk ? '' : '（鉴权失败，请检查 API Key）'}`
      }
    }
    const payload = (await response.json().catch(() => null)) as unknown
    if (payload === null) {
      return { ok: false, protocolOk: true, keyOk: true, models: [], latencyMs, status: response.status, detail: '上游响应不是有效 JSON' }
    }
    const models = parseModels(payload)
    return {
      ok: true,
      protocolOk: true,
      keyOk: true,
      models,
      latencyMs,
      status: response.status,
      detail: models.length > 0 ? `已从上游获取 ${models.length} 个模型` : '上游响应成功，但未返回模型列表'
    }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return {
      ok: false,
      protocolOk: false,
      keyOk: false,
      models: [],
      latencyMs: Math.round(performance.now() - started),
      detail: timedOut ? `请求上游超时（${timeoutMs}ms）` : `无法连接上游：${sanitizeProbeError(error, apiKey)}`
    }
  }
}

export function detectProviderProtocol(rawBody: unknown): {
  protocol: string
  label: string
  host: string
  detail: string
} {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') throw new ValidationError([{ field: 'baseUrl', code: 'REQUIRED', message: 'Base URL is required' }])
  const protocol = detectProtocolForUrl(baseUrl)
  return {
    protocol,
    label: PROTOCOL_LABELS[protocol] ?? protocol,
    host: hostOf(baseUrl),
    detail: `已根据地址特征识别为「${PROTOCOL_LABELS[protocol] ?? protocol}」`
  }
}

export async function quickTestProvider(rawBody: unknown): Promise<{
  ok: boolean
  protocolOk: boolean
  keyOk: boolean
  modelOk: boolean
  protocol: string
  protocolLabel: string
  model: string
  latencyMs: number
  detail: string
}> {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  const protocol = str(body.protocol) || detectProtocolForUrl(baseUrl)
  const apiKey = str(body.apiKey).trim()
  const model = str(body.model).trim()
  const result = await probeProviderModels({ baseUrl, protocol, apiKey })
  const modelOk = result.ok && model !== '' && result.models.some((item) => item.id === model)
  const modelDetail = !result.ok
    ? result.detail
    : model === ''
      ? '未指定模型'
      : modelOk
        ? `模型「${model}」在上游可用`
        : `模型「${model}」不在上游模型列表中`
  const ok = result.ok && modelOk
  return {
    ok,
    protocolOk: result.protocolOk,
    keyOk: result.keyOk,
    modelOk,
    protocol,
    protocolLabel: PROTOCOL_LABELS[protocol] ?? protocol,
    model,
    latencyMs: result.latencyMs,
    detail: modelDetail
  }
}

export async function discoverProviderModels(rawBody: unknown): Promise<{
  items: Array<{ id: string; name: string }>
  protocol: string
  protocolLabel: string
  detail: string
}> {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') throw new ValidationError([{ field: 'baseUrl', code: 'REQUIRED', message: 'Base URL is required' }])
  const protocol = str(body.protocol) || detectProtocolForUrl(baseUrl)
  const apiKey = str(body.apiKey).trim()
  const result = await probeProviderModels({ baseUrl, protocol, apiKey })
  if (!result.ok) {
    throw new ValidationError([{ field: 'baseUrl', code: 'UPSTREAM_ERROR', message: result.detail }])
  }
  if (result.models.length === 0) {
    throw new ValidationError([{ field: 'baseUrl', code: 'UPSTREAM_ERROR', message: '上游未返回任何模型' }])
  }
  return {
    items: result.models,
    protocol,
    protocolLabel: PROTOCOL_LABELS[protocol] ?? protocol,
    detail: result.detail
  }
}

export function fetchProviderIcon(rawBody: unknown): { icon: string; label: string; host: string; detail: string } {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') throw new ValidationError([{ field: 'baseUrl', code: 'REQUIRED', message: 'Base URL is required' }])
  try {
    assertSafeOutboundUrl(baseUrl, { allowPrivate: privateOutboundAllowed() })
  } catch (error) {
    throw new ValidationError([{ field: 'baseUrl', code: 'SSRF_BLOCKED', message: error instanceof Error ? error.message : 'Base URL is blocked' }])
  }
  const host = hostOf(baseUrl)
  const icon =
    host.includes('anthropic')
      ? 'sparkles'
      : host.includes('google') || host.includes('gemini')
        ? 'globe'
        : host.includes('deepseek')
          ? 'brain'
          : host.includes('moonshot') || host.includes('kimi')
            ? 'moon'
            : host.includes('x.ai')
              ? 'rocket'
              : host.includes('openrouter') || host.includes('siliconflow')
                ? 'layers'
                : host.includes('localhost') || host.includes('127.0.0.1')
                  ? 'terminal'
                  : 'sparkles'
  return { icon, label: host, host, detail: `已根据上游域名 ${host} 推荐图标` }
}
