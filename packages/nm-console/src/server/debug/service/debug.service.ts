import { randomUUID } from 'node:crypto'
import type { ProviderModel, ProviderModelView } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, str } from '../../shared/query.js'
import { RouterCompat } from './debug-router.js'
import type {
  ClientInvokeDebugRequest,
  DebugStreamMeta,
  ModelInvokeDebugRequest,
  ModelInvokeDebugResult
} from '../domain/vo/debug.vo.js'

export interface DebugSseChunk {
  id?: string
  event?: string
  data: unknown
}

export interface RuntimeDebugRequest {
  kind: 'model' | 'client'
  requestId: string
  modelCode: string
  modelName: string
  providerCode: string
  providerName: string
  protocol: string
  baseUrl: string
  upstreamModelId: string
  apiKey: string
  systemPrompt?: string
  text: string
  chatParams?: Record<string, unknown>
  routeAlias?: string
  routeCode?: string
  routeTag?: string
  stream: boolean
  signal?: AbortSignal
}

export interface RuntimeDebugResponse {
  reply: string
  tokensIn: number
  tokensOut: number
  ttftMs: number
  latencyMs: number
  status: number
  requestId?: string
  requestJson?: string
  responseJson?: string
  target?: string
  routeGroup?: string
  quotaPreview?: string
  rateLimitResult?: string
}

/** Optional in-process Runtime debug channel (provided by nm-runtime plugin). */
export interface RuntimeDebugStreamChunk {
  delta?: string
  meta?: RuntimeDebugResponse
}

export interface RuntimeDebugChannel {
  invoke(request: RuntimeDebugRequest): Promise<RuntimeDebugResponse>
  stream?(request: RuntimeDebugRequest): AsyncIterable<RuntimeDebugStreamChunk>
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}

function sanitizeMessage(message: string, apiKey?: string): string {
  let out = message
  if (apiKey !== undefined && apiKey !== '') out = out.split(apiKey).join('***')
  out = out.replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
  return out
}

function failed(status: number, message: string, requestId: string): ModelInvokeDebugResult {
  return {
    reply: `【调用失败 ${status}】${message}`,
    tokensIn: 0,
    tokensOut: 0,
    ttftMs: 0,
    latencyMs: 0,
    status,
    requestId
  }
}

/** Resolve debug requests against real provider/client/route data and invoke the runtime channel. */
export class DebugService {
  private readonly router: RouterCompat

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.router = new RouterCompat(runtime, services)
  }

  private channel(): RuntimeDebugChannel | undefined {
    return this.runtime.debugChannel()
  }

  private async enabled(): Promise<boolean> {
    const value = await this.runtime.settings.get('nexmux.service.debugInvokeEnabled')
    return value !== false
  }

  private async resolveModel(
    body: ModelInvokeDebugRequest
  ): Promise<{ provider: ProviderModel; model: ProviderModelView; apiKey: string } | { status: number; message: string }> {
    const rawCode = str(body.modelCode).trim()
    const providerCode = str(body.providerCode).trim()
    if (rawCode === '' && providerCode === '') return { status: 400, message: 'modelCode is required' }
    const normalized = rawCode.replace(/\//g, '~')
    const providers = providerCode !== ''
      ? [await this.services.providerQuery.getByCode(providerCode).catch(() => null)]
      : (await this.services.providerQuery.list({ page: 1, pageSize: 200 })).items
    for (const provider of providers) {
      if (!provider) continue
      const models = await this.services.providerModel.listByProvider(provider.code)
      const model = models.find((item) =>
        item.upstreamModelId === rawCode ||
        item.upstreamModelId === normalized ||
        `${provider.code}~${item.upstreamModelId}` === normalized ||
        `${provider.code}:${item.upstreamModelId}` === rawCode ||
        `${provider.providerId}:${item.upstreamModelId}` === rawCode ||
        item.modelFamily === rawCode ||
        item.modelFamily === normalized ||
        item.providerModelId === rawCode
      )
      if (!model) continue
      if (provider.status !== 'ENABLED') return { status: 422, message: `供应商 ${provider.name} 当前未启用` }
      if (!model.enabled) return { status: 422, message: `模型 ${model.displayName ?? model.upstreamModelId} 未启用` }
      const credentials = await this.services.providerCredential.list(provider.code)
      const credential = credentials.find((item) => item.status === 'ENABLED')
      if (!credential) return { status: 422, message: `供应商 ${provider.name} 未配置可用密钥` }
      const apiKey = await this.services.providerCredential.resolveSecret(credential.credentialId)
      return { provider, model, apiKey }
    }
    return { status: 404, message: `模型 ${rawCode || providerCode} 不存在` }
  }

  private async invokeChannel(
    request: RuntimeDebugRequest
  ): Promise<{ ok: boolean; result: ModelInvokeDebugResult; response?: RuntimeDebugResponse; message?: string }> {
    const channel = this.channel()
    if (!channel) {
      const result = failed(503, '运行时调试通道未挂载', request.requestId)
      await this.recordDebugCall(request, result, 'error')
      return { ok: false, result, message: '运行时调试通道未挂载' }
    }
    try {
      const response = await channel.invoke(request)
      const result: ModelInvokeDebugResult = {
        reply: response.reply,
        tokensIn: response.tokensIn,
        tokensOut: response.tokensOut,
        ttftMs: response.ttftMs,
        latencyMs: response.latencyMs,
        status: response.status,
        requestId: response.requestId ?? request.requestId
      }
      await this.recordDebugCall(request, result, response.status >= 200 && response.status < 300 ? 'success' : 'error')
      return { ok: result.status >= 200 && result.status < 300, result, response }
    } catch (error) {
      const status = typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 502
      const message = sanitizeMessage(error instanceof Error ? error.message : '上游调用失败', request.apiKey)
      const result = failed(status >= 400 && status < 600 ? status : 502, message, request.requestId)
      await this.recordDebugCall(request, result, 'error')
      return { ok: false, result, message }
    }
  }

  async modelInvoke(rawBody: unknown): Promise<ModelInvokeDebugResult> {
    const body = asRecord(rawBody) as unknown as ModelInvokeDebugRequest
    const requestId = `dbg_${randomUUID().replace(/-/g, '').slice(0, 20)}`
    if (!(await this.enabled())) return failed(403, '调试调用已在服务设置中关闭', requestId)
    const resolved = await this.resolveModel(body)
    if ('status' in resolved) {
      const result = failed(resolved.status, resolved.message, requestId)
      await this.recordFailure(requestId, result, body)
      return result
    }
    const text = str(body.text).trim() !== '' ? str(body.text) : 'ping'
    const request: RuntimeDebugRequest = {
      kind: 'model',
      requestId,
      modelCode: `${resolved.provider.code}~${resolved.model.upstreamModelId}`,
      modelName: resolved.model.displayName ?? resolved.model.upstreamModelId,
      providerCode: resolved.provider.code,
      providerName: resolved.provider.name,
      protocol: resolved.provider.protocol,
      baseUrl: resolved.provider.baseUrl,
      upstreamModelId: resolved.model.upstreamModelId,
      apiKey: resolved.apiKey,
      systemPrompt: str(body.systemPrompt),
      text,
      chatParams: asRecord(body.chatParams),
      stream: false
    }
    return (await this.invokeChannel(request)).result
  }

  async clientInvoke(rawBody: unknown): Promise<ModelInvokeDebugResult> {
    const body = asRecord(rawBody) as unknown as ClientInvokeDebugRequest
    const requestId = `dbg_${randomUUID().replace(/-/g, '').slice(0, 20)}`
    if (!(await this.enabled())) return failed(403, '调试调用已在服务设置中关闭', requestId)
    const resolution = await this.router.resolveClient(body)
    if ('status' in resolution) {
      const result = failed(resolution.status, resolution.message, requestId)
      await this.recordFailure(requestId, result, body)
      return result
    }
    const { client, route, provider, model, apiKey } = resolution
    const text = str(body.text).trim() !== '' ? str(body.text) : 'ping'
    const request: RuntimeDebugRequest = {
      kind: 'client',
      requestId,
      modelCode: `${provider.code}~${model.upstreamModelId}`,
      modelName: model.displayName ?? model.upstreamModelId,
      providerCode: provider.code,
      providerName: provider.name,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
      upstreamModelId: model.upstreamModelId,
      apiKey,
      text,
      routeAlias: route.alias || route.code,
      routeCode: route.code,
      routeTag: str(body.routeTag),
      stream: false
    }
    const outcome = await this.invokeChannel(request)
    const channelResponse = outcome.response
    const requestJson = JSON.stringify({
      model: route.alias || route.code,
      messages: [{ role: 'user', content: text }],
      ...(str(body.routeTag) !== '' ? { routeTag: str(body.routeTag) } : {})
    })
    const responseJson = JSON.stringify({
      id: outcome.result.requestId,
      model: route.alias || route.code,
      choices: [{ index: 0, message: { role: 'assistant', content: outcome.result.reply } }],
      usage: {
        prompt_tokens: outcome.result.tokensIn,
        completion_tokens: outcome.result.tokensOut,
        total_tokens: outcome.result.tokensIn + outcome.result.tokensOut
      }
    })
    return {
      ...outcome.result,
      requestJson: channelResponse?.requestJson ?? requestJson,
      requestCompact: channelResponse?.requestJson ?? requestJson,
      responseJson: channelResponse?.responseJson ?? responseJson,
      responseCompact: channelResponse?.responseJson ?? responseJson,
      target: channelResponse?.target ?? `${model.displayName ?? model.upstreamModelId} · ${provider.name}`,
      routeGroup: channelResponse?.routeGroup ?? (str(body.routeTag) || 'default'),
      quotaPreview: channelResponse?.quotaPreview ?? '—',
      rateLimitResult: channelResponse?.rateLimitResult ?? '—',
      routeTag: str(body.routeTag),
      clientCode: client.code
    } as ModelInvokeDebugResult
  }

  async *streamModel(rawBody: unknown, signal?: AbortSignal): AsyncGenerator<DebugSseChunk> {
    const body = asRecord(rawBody) as unknown as ModelInvokeDebugRequest
    const requestId = `dbg_${randomUUID().replace(/-/g, '').slice(0, 20)}`
    if (!(await this.enabled())) {
      yield* this.errorStream(failed(403, '调试调用已在服务设置中关闭', requestId))
      return
    }
    const resolved = await this.resolveModel(body)
    if ('status' in resolved) {
      const result = failed(resolved.status, resolved.message, requestId)
      await this.recordFailure(requestId, result, body)
      yield* this.errorStream(result)
      return
    }
    const text = str(body.text).trim() !== '' ? str(body.text) : 'ping'
    const request: RuntimeDebugRequest = {
      kind: 'model',
      requestId,
      modelCode: `${resolved.provider.code}~${resolved.model.upstreamModelId}`,
      modelName: resolved.model.displayName ?? resolved.model.upstreamModelId,
      providerCode: resolved.provider.code,
      providerName: resolved.provider.name,
      protocol: resolved.provider.protocol,
      baseUrl: resolved.provider.baseUrl,
      upstreamModelId: resolved.model.upstreamModelId,
      apiKey: resolved.apiKey,
      systemPrompt: str(body.systemPrompt),
      text,
      chatParams: asRecord(body.chatParams),
      stream: true,
      ...(signal !== undefined ? { signal } : {})
    }
    yield* this.streamRequest(request, rawBody, 'model')
  }

  async *streamClient(rawBody: unknown, signal?: AbortSignal): AsyncGenerator<DebugSseChunk> {
    const body = asRecord(rawBody) as unknown as ClientInvokeDebugRequest
    const requestId = `dbg_${randomUUID().replace(/-/g, '').slice(0, 20)}`
    if (!(await this.enabled())) {
      yield* this.errorStream(failed(403, '调试调用已在服务设置中关闭', requestId))
      return
    }
    const resolution = await this.router.resolveClient(body)
    if ('status' in resolution) {
      const result = failed(resolution.status, resolution.message, requestId)
      await this.recordFailure(requestId, result, body)
      yield* this.errorStream(result)
      return
    }
    const { client, route, provider, model, apiKey } = resolution
    const text = str(body.text).trim() !== '' ? str(body.text) : 'ping'
    const request: RuntimeDebugRequest = {
      kind: 'client',
      requestId,
      modelCode: `${provider.code}~${model.upstreamModelId}`,
      modelName: model.displayName ?? model.upstreamModelId,
      providerCode: provider.code,
      providerName: provider.name,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
      upstreamModelId: model.upstreamModelId,
      apiKey,
      text,
      routeAlias: route.alias || route.code,
      routeCode: route.code,
      routeTag: str(body.routeTag),
      stream: true,
      ...(signal !== undefined ? { signal } : {})
    }
    yield* this.streamRequest(request, rawBody, 'client', client.code)
  }

  private async *errorStream(result: ModelInvokeDebugResult): AsyncGenerator<DebugSseChunk> {
    yield {
      event: 'debug-error',
      data: JSON.stringify({
        requestId: result.requestId,
        status: result.status,
        message: result.reply
      })
    }
    yield { data: '[DONE]' }
  }

  private async *streamRequest(
    request: RuntimeDebugRequest,
    rawBody: unknown,
    kind: 'model' | 'client',
    clientCode = ''
  ): AsyncGenerator<DebugSseChunk> {
    const channel = this.channel()
    if (channel === undefined || typeof channel.stream !== 'function') {
      const result = failed(503, '运行时调试通道不支持流式调用', request.requestId)
      await this.recordDebugCall(request, result, 'error')
      yield* this.errorStream(result)
      return
    }
    let response: RuntimeDebugResponse | undefined
    let streamed = ''
    try {
      for await (const chunk of channel.stream(request)) {
        if (typeof chunk.delta === 'string' && chunk.delta !== '') {
          streamed += chunk.delta
          yield { data: JSON.stringify({ choices: [{ index: 0, delta: { content: chunk.delta } }] }) }
        }
        if (chunk.meta !== undefined) response = chunk.meta
      }
    } catch (error) {
      const rawStatus = (error as { statusCode?: unknown }).statusCode
      const status = typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 502
      const message = sanitizeMessage(error instanceof Error ? error.message : '上游流式调用失败', request.apiKey)
      const result = failed(status, message, request.requestId)
      await this.recordDebugCall(request, result, 'error')
      yield* this.errorStream(result)
      return
    }
    if (response === undefined) {
      const result = failed(502, '上游流式响应未返回完成元数据', request.requestId)
      await this.recordDebugCall(request, result, 'error')
      yield* this.errorStream(result)
      return
    }
    const result: ModelInvokeDebugResult & Record<string, unknown> = {
      reply: response.reply !== '' ? response.reply : streamed,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      ttftMs: response.ttftMs,
      latencyMs: response.latencyMs,
      status: response.status,
      requestId: response.requestId ?? request.requestId,
      ...(response.requestJson !== undefined ? { requestJson: response.requestJson } : {}),
      ...(response.responseJson !== undefined ? { responseJson: response.responseJson } : {}),
      ...(response.target !== undefined ? { target: response.target } : {}),
      ...(response.routeGroup !== undefined ? { routeGroup: response.routeGroup } : {}),
      ...(response.quotaPreview !== undefined ? { quotaPreview: response.quotaPreview } : {}),
      ...(response.rateLimitResult !== undefined ? { rateLimitResult: response.rateLimitResult } : {}),
      ...(kind === 'client' ? { clientCode } : {})
    }
    await this.recordDebugCall(
      request,
      result,
      result.status >= 200 && result.status < 300 ? 'success' : 'error'
    )
    yield { event: 'debug-meta', data: JSON.stringify(this.buildStreamMeta(result, rawBody, kind)) }
    yield { data: '[DONE]' }
  }

  private buildStreamMeta(result: ModelInvokeDebugResult, rawBody: unknown, kind: 'model' | 'client'): DebugStreamMeta {
    const body = asRecord(rawBody)
    const resultRecord = result as ModelInvokeDebugResult & Record<string, unknown>
    const requestJson = typeof resultRecord.requestJson === 'string'
      ? resultRecord.requestJson
      : JSON.stringify({
          model: str(body.modelCode) || str(body.routeCode),
          messages: [
            ...(str(body.systemPrompt) !== '' ? [{ role: 'system', content: str(body.systemPrompt) }] : []),
            { role: 'user', content: str(body.text) || 'ping' }
          ],
          ...(kind === 'client' ? { stream: true } : {})
        })
    const responseJson = typeof resultRecord.responseJson === 'string'
      ? resultRecord.responseJson
      : JSON.stringify({
          id: result.requestId,
          model: str(body.modelCode) || str(body.routeCode),
          choices: [{ index: 0, message: { role: 'assistant', content: result.reply } }],
          usage: {
            prompt_tokens: result.tokensIn,
            completion_tokens: result.tokensOut,
            total_tokens: result.tokensIn + result.tokensOut
          }
        })
    return {
      requestId: result.requestId,
      status: result.status,
      latencyMs: result.latencyMs,
      ttftMs: result.ttftMs,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      ...(kind === 'client'
        ? {
            routeGroup: typeof resultRecord.routeGroup === 'string' ? resultRecord.routeGroup : 'default',
            target: typeof resultRecord.target === 'string' ? resultRecord.target : '',
            quotaPreview: typeof resultRecord.quotaPreview === 'string' ? resultRecord.quotaPreview : '',
            rateLimitResult: typeof resultRecord.rateLimitResult === 'string' ? resultRecord.rateLimitResult : ''
          }
        : {}),
      requestJson,
      responseJson
    }
  }

  private async recordFailure(
    requestId: string,
    result: ModelInvokeDebugResult,
    rawBody: unknown
  ): Promise<void> {
    const body = asRecord(rawBody)
    await this.services.requestLog
      .record({
        requestId,
        source: 'DEBUG',
        status: 'ERROR',
        protocolIn: 'openai-chat',
        operation: 'debug',
        stream: false,
        httpStatus: result.status,
        errorCode: `DEBUG_${result.status}`,
        errorType: 'debug',
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        requestedAt: new Date(),
        completedAt: new Date(),
        subjectJson: {
          modelCode: str(body.modelCode),
          providerCode: str(body.providerCode),
          clientCode: str(body.clientCode),
          routeCode: str(body.routeCode)
        },
        metaJson: { note: 'debug', error: result.reply }
      })
      .catch(() => undefined)
  }

  private async recordDebugCall(
    request: RuntimeDebugRequest,
    result: ModelInvokeDebugResult,
    status: 'success' | 'error'
  ): Promise<void> {
    const now = new Date()
    await this.services.requestLog
      .record({
        requestId: result.requestId,
        source: 'DEBUG',
        status: status === 'success' ? 'SUCCESS' : 'ERROR',
        protocolIn: 'openai-chat',
        protocolOut: request.protocol,
        operation: 'debug',
        stream: false,
        httpStatus: result.status,
        errorCode: status === 'error' ? `DEBUG_${result.status}` : null,
        errorType: status === 'error' ? 'debug' : null,
        latencyMs: result.latencyMs,
        ttftMs: result.ttftMs,
        attempts: 1,
        failover: false,
        inputTokens: result.tokensIn,
        outputTokens: result.tokensOut,
        totalTokens: result.tokensIn + result.tokensOut,
        cost: null,
        billed: null,
        currency: null,
        priced: false,
        requestedAt: now,
        completedAt: now,
        subjectJson: {
          modelCode: request.modelCode,
          providerCode: request.providerCode,
          routeCode: request.routeCode,
          clientCode: request.kind === 'client' ? 'debug-client' : 'debug-model'
        },
        metaJson: {
          note: request.kind === 'model' ? 'model debug' : 'client debug',
          prompt: request.text.slice(0, 200),
          reply: result.reply.slice(0, 200)
        }
      })
      .catch(() => undefined)
  }
}

void estimateTokens
