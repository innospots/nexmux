import { BusinessError, ValidationError } from '@comlino/base'
import { RouteCodes } from '@nexmux/nm-core'
import type { ConsoleRuntime, ConsoleServices } from '../../runtime/console-runtime.js'
import { asRecord, str } from '../../shared/query.js'
import type { RouteSmartCreateResult } from '../domain/vo/route.vo.js'
import { RouteCompatService } from './route-compat.service.js'

const STRATEGY_NAMES: Array<{ pattern: RegExp; strategy: string; label: string }> = [
  { pattern: /(轮流|轮询|均衡|round robin)/i, strategy: 'round_robin', label: '轮流' },
  { pattern: /(权重|加权|weighted)/i, strategy: 'weighted', label: '按权重' },
  { pattern: /(最便宜|成本|省钱|cheap|cost)/i, strategy: 'cheapest_first', label: '最便宜优先' },
  { pattern: /(最快|速度|低延迟|fast|latency)/i, strategy: 'speed_first', label: '速度优先' },
  { pattern: /(顺序|主备|降级|容灾|高可用|failover)/i, strategy: 'sequential', label: '按顺序' }
]

function uniqueCode(base: string, used: Set<string>): string {
  let code = base
  let suffix = 2
  while (used.has(code) || code === '') {
    code = `${base}-${suffix}`
    suffix += 1
  }
  return code
}

/** Deterministic draft creation from a natural-language prompt over real provider models. */
export class RouteSmartService {
  private readonly compat: RouteCompatService

  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly services: ConsoleServices
  ) {
    this.compat = new RouteCompatService(runtime, services)
  }

  async smartCreate(rawBody: unknown): Promise<RouteSmartCreateResult> {
    const input = asRecord(rawBody)
    const prompt = str(input.prompt).trim()
    if (prompt === '') throw new ValidationError([{ field: 'prompt', code: 'REQUIRED', message: 'prompt is required' }])
    const index = await this.compat.modelIndex()
    const enabled = [...index.values()].filter((meta) => meta.enabled)
    if (enabled.length === 0) throw new BusinessError(RouteCodes.MEMBER_NOT_FOUND, { reason: 'no enabled provider models' })
    const requestedModel = str(input.modelCode).trim()
    const generator = requestedModel === '' || requestedModel === 'auto'
      ? enabled[0]!
      : enabled.find((meta) => `${meta.providerCode}~${meta.upstreamModelId}` === requestedModel || meta.providerModelId === requestedModel || meta.modelFamily === requestedModel) ?? enabled[0]!
    const strategy = STRATEGY_NAMES.find((entry) => entry.pattern.test(prompt)) ?? { strategy: 'quota_first', label: '额度优先' }
    const lower = prompt.toLowerCase()
    const matched = enabled.filter((meta) => lower.includes(meta.upstreamModelId.toLowerCase()) || lower.includes(meta.providerCode.toLowerCase()))
    const members = (matched.length > 0 ? matched : enabled).slice(0, 3)
    const routeName = nameFromPrompt(prompt) ?? defaultName(lower)
    const existing = await this.services.route.list()
    const used = new Set(existing.flatMap((route) => [route.code, route.alias]))
    const base = lower.includes('代码') ? 'coding-route' : lower.includes('图片') ? 'vision-route' : 'smart-route'
    const code = uniqueCode(base, used)
    const candidates = members.map((meta, position) => ({
      providerModelId: meta.providerModelId,
      modelCode: `${meta.providerCode}~${meta.upstreamModelId}`,
      weight: Math.max(1, Math.round(100 / members.length)),
      priority: `P${position}`,
      status: 'enabled'
    }))
    const groupConfig = {
      remark: prompt,
      strategy: strategy.strategy,
      strategyLabel: strategy.label,
      members: members.map((meta) => ({
        modelCode: `${meta.providerCode}~${meta.upstreamModelId}`,
        modelName: meta.displayName ?? meta.upstreamModelId,
        providerSummary: `${meta.providerName} · ${meta.upstreamModelId}`,
        enabled: true
      }))
    }
    const route = await this.compat.create({
      routeCode: code,
      alias: code,
      name: routeName,
      displayName: routeName,
      remark: prompt,
      description: prompt,
      strategyType: strategy.strategy,
      tags: ['ai-created'],
      candidates,
      groupConfig
    })
    const summary = `已由 ${generator.providerName} · ${generator.displayName ?? generator.upstreamModelId} 生成草稿「${routeName}」：${members.length} 个成员 · ${strategy.label}`
    return {
      route,
      summary,
      generator: {
        modelCode: `${generator.providerCode}~${generator.upstreamModelId}`,
        modelName: generator.displayName ?? generator.upstreamModelId,
        providerName: generator.providerName,
        auto: requestedModel === '' || requestedModel === 'auto'
      },
      interpretation: {
        name: routeName,
        strategyLabel: strategy.label,
        memberCount: members.length,
        ruleCount: 0
      }
    }
  }
}

function nameFromPrompt(prompt: string): string | undefined {
  const explicit = prompt.match(/(?:命名为|名称为|名字叫|路由名称(?:为|是)?|叫做)\s*[“"'「『]?([^\s，。,.；;”"'」』]{2,24})/)
  return explicit?.[1]
}

function defaultName(prompt: string): string {
  if (prompt.includes('代码') || prompt.includes('编程')) return '代码助手路由'
  if (prompt.includes('图片') || prompt.includes('视觉')) return '多模态识别路由'
  if (prompt.includes('客服')) return '智能客服路由'
  return '智能创建路由'
}

