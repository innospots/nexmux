import type {
  ClientInvokeDebugRequest,
  ClientInvokeDebugResult,
  DebugStreamMeta,
  ModelInvokeDebugRequest,
  ModelInvokeDebugResult
} from '../domain/vo/debug.vo.js'
import type { CallLogRecord } from '../../ops/domain/vo/ops.vo.js'
import type { RouteRecord } from '../../route/domain/vo/route.vo.js'
import type { ClientRecord } from '../../access/domain/vo/access.vo.js'
import type { MockStore } from '../../mock/store.js'

export interface DebugOutcome {
  ok: boolean
  status: number
  message?: string
  result: ModelInvokeDebugResult
  clientResult?: ClientInvokeDebugResult
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}

function mockReply(modelName: string, userText: string): string {
  return `收到你的消息：「${userText.slice(0, 60)}」。这是 Nexmux 调试台模拟响应（模型 ${modelName}），用于验证对话、报文与流式渲染链路。`
}

export function invokeModel(store: MockStore, rawBody: unknown): DebugOutcome {
  const body = (rawBody ?? {}) as ModelInvokeDebugRequest
  const modelCode = typeof body.modelCode === 'string' ? body.modelCode.replace(/\//g, '~') : ''
  const model = store.state.models.find((item) => item.code === modelCode || item.code === body.modelCode)
  const text = typeof body.text === 'string' && body.text.trim() !== '' ? body.text : 'ping'
  const requestId = store.nextId('dbg')
  if (!store.state.settings.debugInvokeEnabled) {
    const result: ModelInvokeDebugResult = {
      reply: '【调用失败 403】调试调用已在服务设置中关闭',
      tokensIn: 0,
      tokensOut: 0,
      ttftMs: 0,
      latencyMs: 0,
      status: 403,
      requestId
    }
    return { ok: false, status: 403, message: '调试调用已关闭', result }
  }
  if (!model) {
    const result: ModelInvokeDebugResult = {
      reply: `【调用失败 404】模型 ${modelCode || '(missing)'} 不存在`,
      tokensIn: 0,
      tokensOut: 0,
      ttftMs: 0,
      latencyMs: 0,
      status: 404,
      requestId
    }
    return { ok: false, status: 404, message: '模型不存在', result }
  }
  if (model.status !== 'enabled') {
    const result: ModelInvokeDebugResult = {
      reply: `【调用失败 422】模型 ${model.name} 当前未启用`,
      tokensIn: 0,
      tokensOut: 0,
      ttftMs: 0,
      latencyMs: 0,
      status: 422,
      requestId
    }
    recordDebugCall(store, model.name, model.providerName, model.code, model.providerCode, text, result, 'error', '统一调试：模型未启用')
    return { ok: false, status: 422, message: '模型未启用', result }
  }
  const reply = mockReply(model.name, text)
  const result: ModelInvokeDebugResult = {
    reply,
    tokensIn: estimateTokens(text) + 8,
    tokensOut: estimateTokens(reply),
    ttftMs: 128,
    latencyMs: 286,
    status: 200,
    requestId
  }
  recordDebugCall(store, model.name, model.providerName, model.code, model.providerCode, text, result, 'success', `模型调试：${model.name}`)
  return { ok: true, status: 200, result }
}

export function validateClientInvoke(
  store: MockStore,
  rawBody: unknown
): { outcome: DebugOutcome; client?: ClientRecord; route?: RouteRecord; model?: { name: string; code: string; providerName: string; providerCode: string; upstreamId: string } } {
  const body = (rawBody ?? {}) as ClientInvokeDebugRequest
  const clientCode = typeof body.clientCode === 'string' ? body.clientCode : ''
  const routeCode = typeof body.routeCode === 'string' ? body.routeCode : ''
  const text = typeof body.text === 'string' && body.text.trim() !== '' ? body.text : 'ping'
  const routeTag = typeof body.routeTag === 'string' ? body.routeTag : ''
  const requestId = store.nextId('dbg')
  const client = store.state.clients.find((item) => item.code === clientCode || item.id === clientCode)
  const route = store.state.routes.find((item) => item.code === routeCode || item.id === routeCode)
  const fail = (status: number, message: string): DebugOutcome => {
    const result: ModelInvokeDebugResult = {
      reply: `【调用失败 ${status}】${message}`,
      tokensIn: 0,
      tokensOut: 0,
      ttftMs: 0,
      latencyMs: 0,
      status,
      requestId
    }
    return { ok: false, status, message, result }
  }
  if (!client) return { outcome: fail(404, `网关 ${clientCode || '(missing)'} 不存在`) }
  if (client.status !== 'enabled') return { outcome: fail(403, `网关 ${client.name} 当前不可用（${client.status}）`) }
  if (!route) return { outcome: fail(404, `路由 ${routeCode || '(missing)'} 不存在`) }
  if (!client.authRoutes.some((item) => item.code === route.code)) {
    return { outcome: fail(403, `路由 ${route.name} 未授权给网关 ${client.name}`) }
  }
  if (route.status !== 'enabled') return { outcome: fail(503, `路由 ${route.name} 未发布或已停用`) }
  const candidate = route.models.find((item) => item.status === 'enabled') ?? route.models[0]
  if (!candidate) return { outcome: fail(422, `路由 ${route.name} 没有可用候选模型`) }
  const model = store.state.models.find((item) => item.code === candidate.modelCode)
  if (!model) return { outcome: fail(404, `候选模型 ${candidate.modelCode} 不存在`) }
  if (model.status !== 'enabled') return { outcome: fail(422, `候选模型 ${model.name} 未启用`) }

  const reply = mockReply(model.name, text)
  const base: ModelInvokeDebugResult = {
    reply,
    tokensIn: estimateTokens(text) + 12,
    tokensOut: estimateTokens(reply),
    ttftMs: 132,
    latencyMs: 274,
    status: 200,
    requestId
  }
  const requestJson = JSON.stringify({
    model: route.alias || route.code,
    messages: [{ role: 'user', content: text }],
    ...(routeTag !== '' ? { routeTag } : {})
  })
  const responseJson = JSON.stringify({
    id: requestId,
    model: route.alias || route.code,
    choices: [{ index: 0, message: { role: 'assistant', content: reply } }],
    usage: { prompt_tokens: base.tokensIn, completion_tokens: base.tokensOut, total_tokens: base.tokensIn + base.tokensOut }
  })
  const clientResult: ClientInvokeDebugResult = {
    ...base,
    requestJson,
    requestCompact: requestJson,
    responseJson,
    responseCompact: responseJson,
    target: `${model.name} · ${model.providerName}`,
    routeGroup: routeTag || route.tags[0] || 'default',
    quotaPreview: '剩余配额充足（mock）',
    rateLimitResult: `通过（${client.rateLimits[0]?.limitText ?? '无'} ${client.rateLimits[0]?.limitType ?? '限制'}）`,
    routeTag
  }
  recordDebugCall(store, model.name, model.providerName, route.code, model.providerCode, text, base, 'success', `网关调用调试：${client.name} → ${route.name}`)
  return {
    outcome: { ok: true, status: 200, result: base, clientResult },
    client,
    route,
    model: { name: model.name, code: model.code, providerName: model.providerName, providerCode: model.providerCode, upstreamId: model.primaryUpstreamId }
  }
}

export function invokeClient(store: MockStore, rawBody: unknown): DebugOutcome {
  const validated = validateClientInvoke(store, rawBody)
  return validated.outcome
}

export function recordDebugCall(
  store: MockStore,
  modelName: string,
  providerName: string,
  routeCode: string,
  providerCode: string,
  userText: string,
  result: ModelInvokeDebugResult,
  status: 'success' | 'error',
  note: string
): CallLogRecord {
  const now = store.now()
  const timeUtc = `${now} UTC`
  const timeShort = `${now.slice(5, 10)} ${now.slice(11, 19)} UTC`
  const record: CallLogRecord = {
    id: result.requestId,
    status,
    statusLabel: status === 'success' ? '成功' : '错误',
    timeUtc,
    timeShort,
    latencyMs: result.latencyMs,
    latencyText: `${result.latencyMs}ms`,
    userEmail: 'debug@local',
    clientName: '调试台',
    appKeyId: 'debug',
    application: 'debug',
    tagsText: 'debug',
    routeCode,
    routeName: '调试调用',
    routeGroup: 'default',
    protocol: 'OpenAI / Chat Completions',
    modelCode: '',
    modelName,
    providerCode,
    providerName,
    usageText: `${result.tokensIn}/${result.tokensOut}`,
    totalTokensText: String(result.tokensIn + result.tokensOut),
    costText: '0.0000',
    billingText: '0.0000',
    httpStatusText: String(result.status),
    authResult: '调试通道',
    strategyText: '固定',
    upstreamLatencyText: `${result.latencyMs}ms`,
    ttftText: `${result.ttftMs}ms`,
    retries: 0,
    traceId: result.requestId,
    error: status === 'error' ? { code: `DEBUG_${result.status}`, type: 'debug', message: result.reply } : null,
    trace: [],
    pr: {
      policy: 'meta',
      policyNote: note,
      prompt: JSON.stringify({ text: userText }),
      response: JSON.stringify({ reply: result.reply })
    },
    pricingSnapshot: 'debug · mock',
    requestedAt: now.replace(' ', 'T'),
    contextSummary: `调试调用 · ${modelName} · ${providerName}`,
    clientCode: 'debug',
    clientIp: '127.0.0.1',
    ingressMethod: 'POST',
    ingressPath: '/v1/chat/completions',
    upstreamModel: modelName,
    upstreamEndpoint: `debug://${providerName}`,
    upstreamStatusText: String(result.status),
    inputTokensText: String(result.tokensIn),
    outputTokensText: String(result.tokensOut),
    cacheReadTokensText: '0',
    cacheWriteText: '0',
    retriesText: '0'
  }
  store.state.callLogs.unshift(record)
  return record
}

export function buildModelStreamMeta(store: MockStore, outcome: DebugOutcome, rawBody: unknown): DebugStreamMeta {
  const body = (rawBody ?? {}) as ModelInvokeDebugRequest
  const text = typeof body.text === 'string' && body.text !== '' ? body.text : 'ping'
  const requestJson = JSON.stringify({
    model: body.modelCode ?? '',
    messages: [
      ...(body.systemPrompt ? [{ role: 'system', content: body.systemPrompt }] : []),
      { role: 'user', content: text }
    ],
    ...(body.chatParams ? { ...body.chatParams, stream: true } : { stream: true })
  })
  const responseJson = JSON.stringify({
    id: outcome.result.requestId,
    model: body.modelCode ?? '',
    choices: [{ index: 0, message: { role: 'assistant', content: outcome.result.reply } }],
    usage: {
      prompt_tokens: outcome.result.tokensIn,
      completion_tokens: outcome.result.tokensOut,
      total_tokens: outcome.result.tokensIn + outcome.result.tokensOut
    }
  })
  return {
    requestId: outcome.result.requestId,
    status: outcome.result.status,
    latencyMs: outcome.result.latencyMs,
    ttftMs: outcome.result.ttftMs,
    tokensIn: outcome.result.tokensIn,
    tokensOut: outcome.result.tokensOut,
    requestJson,
    responseJson
  }
}

export function buildClientStreamMeta(outcome: DebugOutcome, rawBody: unknown): DebugStreamMeta {
  const body = (rawBody ?? {}) as ClientInvokeDebugRequest
  const clientResult = outcome.clientResult
  const requestJson =
    clientResult?.requestJson ??
    JSON.stringify({
      model: body.routeCode ?? '',
      messages: [{ role: 'user', content: body.text ?? 'ping' }]
    })
  const responseJson =
    clientResult?.responseJson ??
    JSON.stringify({
      id: outcome.result.requestId,
      error: { message: outcome.result.reply }
    })
  return {
    requestId: outcome.result.requestId,
    status: outcome.result.status,
    latencyMs: outcome.result.latencyMs,
    ttftMs: outcome.result.ttftMs,
    tokensIn: outcome.result.tokensIn,
    tokensOut: outcome.result.tokensOut,
    routeGroup: clientResult?.routeGroup ?? 'default',
    target: clientResult?.target ?? '',
    quotaPreview: clientResult?.quotaPreview ?? '',
    rateLimitResult: clientResult?.rateLimitResult ?? '',
    requestJson,
    responseJson
  }
}
