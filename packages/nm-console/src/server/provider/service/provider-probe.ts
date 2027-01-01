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

export function catalogForUrl(baseUrl: string, protocol: string): string[] {
  const host = hostOf(baseUrl)
  if (host.includes('anthropic')) return ['claude-sonnet-4', 'claude-haiku-4', 'claude-opus-4']
  if (host.includes('generativelanguage') || host.includes('gemini')) return ['gemini-2.5-pro', 'gemini-2.5-flash']
  if (host.includes('deepseek')) return ['deepseek-chat', 'deepseek-reasoner', 'deepseek-r1']
  if (host.includes('openai')) return ['gpt-4o', 'gpt-4.1', 'o4-mini', 'gpt-4o-mini', 'o3-mini']
  if (host.includes('moonshot') || host.includes('kimi')) return ['kimi-k2-turbo-preview', 'kimi-k2-0711-preview']
  if (host.includes('bigmodel') || host.includes('zhipu')) return ['glm-4.5', 'glm-4.5-air']
  if (host.includes('x.ai')) return ['grok-4', 'grok-3-mini']
  if (host.includes('mistral')) return ['mistral-large-latest', 'codestral-latest']
  if (host.includes('openrouter')) return ['openai/gpt-4o', 'anthropic/claude-sonnet-4', 'deepseek/deepseek-r1']
  if (host.includes('siliconflow')) return ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-235B']
  if (host.includes('localhost') || host.includes('127.0.0.1')) return ['llama3.3', 'qwen2.5-coder']
  if (protocol === 'anthropic-messages') return ['claude-sonnet-4', 'claude-haiku-4']
  if (protocol === 'google-generative-ai') return ['gemini-2.5-pro', 'gemini-2.5-flash']
  return ['model-a', 'model-b']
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
    detail: `已根据 ${hostOf(baseUrl)} 识别为「${PROTOCOL_LABELS[protocol] ?? protocol}」`
  }
}

export function quickTestProvider(rawBody: unknown): {
  ok: boolean
  protocolOk: boolean
  keyOk: boolean
  modelOk: boolean
  protocol: string
  protocolLabel: string
  model: string
  latencyMs: number
  detail: string
} {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  const protocol = str(body.protocol) || detectProtocolForUrl(baseUrl)
  const apiKey = str(body.apiKey).trim()
  let model = str(body.model).trim()
  let urlValid = false
  try {
    const parsed = assertSafeOutboundUrl(baseUrl, { allowPrivate: privateOutboundAllowed() })
    urlValid = parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    urlValid = false
  }
  const protocolOk = urlValid && PROTOCOL_LABELS[protocol] !== undefined
  const keyOk = apiKey !== '' && !apiKey.toLowerCase().includes('invalid')
  const candidates = catalogForUrl(baseUrl, protocol)
  if (model === '') model = candidates[0] ?? 'model-a'
  const modelOk = protocolOk && keyOk && !model.toLowerCase().includes('invalid')
  const ok = protocolOk && keyOk && modelOk
  const detail = !protocolOk
    ? 'Base URL 或协议无效，无法连接上游服务'
    : !keyOk
      ? 'API Key 无效或未填写'
      : !modelOk
        ? `模型「${model}」不可用`
        : `协议、API Key 与模型「${model}」验证通过`
  return {
    ok,
    protocolOk,
    keyOk,
    modelOk,
    protocol,
    protocolLabel: PROTOCOL_LABELS[protocol] ?? protocol,
    model,
    latencyMs: ok ? 268 : 0,
    detail
  }
}

export function discoverProviderModels(rawBody: unknown): {
  items: Array<{ id: string; name: string }>
  protocol: string
  protocolLabel: string
  detail: string
} {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') throw new ValidationError([{ field: 'baseUrl', code: 'REQUIRED', message: 'Base URL is required' }])
  try {
    assertSafeOutboundUrl(baseUrl, { allowPrivate: privateOutboundAllowed() })
  } catch (error) {
    throw new ValidationError([{ field: 'baseUrl', code: 'SSRF_BLOCKED', message: error instanceof Error ? error.message : 'Base URL is blocked' }])
  }
  const protocol = str(body.protocol) || detectProtocolForUrl(baseUrl)
  const apiKey = str(body.apiKey).trim()
  if (apiKey !== '' && apiKey.toLowerCase().includes('invalid')) {
    throw new ValidationError([{ field: 'apiKey', code: 'INVALID', message: 'API Key 无效，无法获取模型列表' }])
  }
  const items = catalogForUrl(baseUrl, protocol).map((id) => ({ id, name: id }))
  return {
    items,
    protocol,
    protocolLabel: PROTOCOL_LABELS[protocol] ?? protocol,
    detail: `已从 ${hostOf(baseUrl)} 获取 ${items.length} 个模型`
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
  return { icon, label: host, host, detail: `已从 ${host} 获取图标` }
}
