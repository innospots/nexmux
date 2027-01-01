import type { RequestLogModel } from '@nexmux/nm-core'
import { asRecord, str } from '../../shared/query.js'
import type {
  SessionTrendPoint,
  SessionUsageResult,
  SessionUsageRowVo
} from '../domain/vo/stats.vo.js'
import {
  compactText,
  countText,
  datesOf,
  dayKeyOf,
  logClientKey,
  logClientName,
  logModelKey,
  logModelName,
  logProviderKey,
  logProviderName,
  moneyText,
  type StatsRange
} from './stats-helpers.js'

interface SessionAggregate {
  id: string
  logs: RequestLogModel[]
  first: RequestLogModel
  requests: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cost: number
  messages: number
  firstAt: number
  lastAt: number
}

function toolCallsOf(log: RequestLogModel): Array<{ label: string; calls: number }> {
  const toolCalls = asRecord(asRecord(log.meta).toolCalls)
  return Object.entries(toolCalls).map(([label, calls]) => ({ label, calls: Number(calls) || 0 }))
}

function durationTextOf(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes))
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours === 0) return `${mins} 分钟`
  return mins === 0 ? `${hours} 小时` : `${hours} 小时 ${mins} 分`
}

function sessionMatches(log: RequestLogModel, query: Record<string, unknown>): boolean {
  const agent = str(query.agent)
  if (agent !== '' && agent !== 'all' && str(log.agent) !== agent) return false
  const model = str(query.model)
  if (model !== '' && model !== 'all' && logModelKey(log) !== model) return false
  const gateway = str(query.gateway)
  if (gateway !== '' && gateway !== 'all' && logClientKey(log) !== gateway) return false
  const provider = str(query.provider)
  if (provider !== '' && provider !== 'all' && logProviderKey(log) !== provider) return false
  const route = str(query.route)
  if (route !== '' && route !== 'all' && log.routeCode !== route) return false
  return true
}

export function buildSessionUsage(logs: RequestLogModel[], range: StatsRange, query: Record<string, unknown>): SessionUsageResult {
  const sessionLogs = logs.filter((log) => log.sessionId !== null && log.sessionId !== '')
  const filteredLogs = sessionLogs.filter((log) => sessionMatches(log, query))
  const grouped = new Map<string, SessionAggregate>()
  for (const log of filteredLogs) {
    const id = log.sessionId ?? ''
    const at = Date.parse(log.requestedAt)
    const existing = grouped.get(id)
    const usage = asRecord(log.usage)
    const target =
      existing ??
      {
        id,
        logs: [],
        first: log,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cost: 0,
        messages: 0,
        firstAt: at,
        lastAt: at
      }
    target.logs.push(log)
    target.requests += 1
    target.inputTokens += log.inputTokens
    target.outputTokens += log.outputTokens
    target.cacheReadTokens += Number(usage.cacheReadTokens ?? 0)
    target.cost += Number(log.cost ?? 0)
    target.messages += 1 + (Array.isArray(asRecord(log.meta).messages) ? (asRecord(log.meta).messages as unknown[]).length : 0)
    target.firstAt = Math.min(target.firstAt, at)
    target.lastAt = Math.max(target.lastAt, at)
    grouped.set(id, target)
  }
  const items: SessionUsageRowVo[] = [...grouped.values()]
    .sort((left, right) => right.lastAt - left.lastAt)
    .map((entry) => {
      const first = entry.first
      const tokens = entry.inputTokens + entry.outputTokens
      const cacheDenom = entry.inputTokens + entry.cacheReadTokens
      const minutes = Math.max(1, Math.round((entry.lastAt - entry.firstAt) / 60_000))
      return {
        id: entry.id,
        title: str(asRecord(first.meta).title) || `会话 ${entry.id}`,
        agent: first.agent ?? '—',
        model: logModelName(first),
        modelKey: logModelKey(first),
        project: first.project ?? '—',
        gatewayCode: logClientKey(first),
        gatewayName: logClientName(first),
        providerCode: logProviderKey(first),
        providerName: logProviderName(first),
        routeCode: first.routeCode ?? '—',
        routeName: str(first.subject?.routeName) || first.routeCode || '—',
        requestsText: countText(entry.requests),
        messagesText: countText(entry.messages),
        inputTokensText: compactText(entry.inputTokens),
        outputTokensText: compactText(entry.outputTokens),
        totalTokensText: compactText(tokens),
        cacheHitRate: cacheDenom === 0 ? '—' : `${((entry.cacheReadTokens / cacheDenom) * 100).toFixed(1)}%`,
        costText: moneyText(entry.cost),
        durationText: durationTextOf(minutes),
        status: entry.logs.some((log) => log.status === 'SUCCESS') ? 'success' : 'error',
        updatedAt: first.requestedAt.slice(5, 16).replace('T', ' ')
      }
    })
  const dates = datesOf(range)
  const trend: SessionTrendPoint[] = dates.map((date) => {
    const dayLogs = filteredLogs.filter((log) => dayKeyOf(log.requestedAt).slice(5) === date)
    const sessionIds = new Set(dayLogs.map((log) => log.sessionId))
    return {
      date,
      tokens: dayLogs.reduce((sum, log) => sum + log.totalTokens, 0),
      requests: dayLogs.length,
      cost: Math.round(dayLogs.reduce((sum, log) => sum + Number(log.cost ?? 0), 0) * 100) / 100,
      sessions: sessionIds.size
    }
  })
  const totalTokens = filteredLogs.reduce((sum, log) => sum + log.totalTokens, 0)
  const totalCost = filteredLogs.reduce((sum, log) => sum + Number(log.cost ?? 0), 0)
  const cacheRead = filteredLogs.reduce((sum, log) => sum + Number(asRecord(log.usage).cacheReadTokens ?? 0), 0)
  const inputTotal = filteredLogs.reduce((sum, log) => sum + log.inputTokens, 0)
  const totalDuration = [...grouped.values()].reduce((sum, entry) => sum + (entry.lastAt - entry.firstAt), 0)
  const avgDurationMinutes = grouped.size === 0 ? 0 : totalDuration / grouped.size / 60_000
  const distOf = (keyOf: (log: RequestLogModel) => string, labelOf: (log: RequestLogModel) => string, weight: 'tokens' | 'sessions') => {
    const map = new Map<string, { label: string; tokens: number; requests: number; cost: number; sessions: Set<string> }>()
    for (const log of filteredLogs) {
      const key = keyOf(log)
      const entry = map.get(key) ?? { label: labelOf(log), tokens: 0, requests: 0, cost: 0, sessions: new Set<string>() }
      entry.tokens += log.totalTokens
      entry.requests += 1
      entry.cost += Number(log.cost ?? 0)
      if (log.sessionId) entry.sessions.add(log.sessionId)
      map.set(key, entry)
    }
    const total = weight === 'tokens' ? totalTokens : grouped.size
    return [...map.values()].map((entry) => ({
      label: entry.label,
      tokens: entry.tokens,
      requests: entry.requests,
      cost: Math.round(entry.cost * 100) / 100,
      sessions: entry.sessions.size,
      percent: total === 0 ? 0 : Math.round(((weight === 'tokens' ? entry.tokens : entry.sessions.size) / total) * 1000) / 10
    }))
  }
  const modelGroups = distOf(logModelName, logModelName, 'tokens').sort((a, b) => b.tokens - a.tokens)
  const agentGroups = distOf((log) => log.agent ?? '—', (log) => log.agent ?? '—', 'sessions').sort((a, b) => b.sessions - a.sessions)
  const projectGroups = distOf((log) => log.project ?? '—', (log) => log.project ?? '—', 'tokens').sort((a, b) => b.tokens - a.tokens)
  const toolCounts = new Map<string, number>()
  for (const log of filteredLogs) {
    for (const tool of toolCallsOf(log)) toolCounts.set(tool.label, (toolCounts.get(tool.label) ?? 0) + tool.calls)
  }
  const totalToolCalls = [...toolCounts.values()].reduce((sum, value) => sum + value, 0) || 1
  const sessionIds = new Set(filteredLogs.map((log) => log.sessionId))
  const optionMap = <T extends string>(pick: (log: RequestLogModel) => T | null | undefined, allLabel: string) => {
    const map = new Map<string, string>()
    map.set('all', allLabel)
    for (const log of sessionLogs) {
      const value = pick(log)
      if (value) map.set(value, value)
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }))
  }
  return {
    items,
    total: items.length,
    summary: {
      sessionsText: countText(sessionIds.size),
      tokensText: compactText(totalTokens),
      costText: moneyText(totalCost),
      cacheHitRateText: inputTotal + cacheRead === 0 ? '—' : `${((cacheRead / (inputTotal + cacheRead)) * 100).toFixed(1)}%`,
      avgDurationText: durationTextOf(avgDurationMinutes),
      projectCountText: countText(new Set(filteredLogs.map((log) => log.project).filter(Boolean)).size)
    },
    trend,
    trendKeys: { tokens: ['tokens'], requests: ['requests'], cost: ['cost'], sessions: ['sessions'] },
    modelDistribution: modelGroups.map((group) => ({
      label: group.label,
      tokens: group.tokens,
      requests: group.requests,
      cost: group.cost,
      percent: group.percent
    })),
    agentDistribution: agentGroups.map((group) => ({
      label: group.label,
      sessions: group.sessions,
      tokens: group.tokens,
      cost: group.cost,
      percent: group.percent
    })),
    projectDistribution: projectGroups.map((group) => ({
      label: group.label,
      tokens: group.tokens,
      cost: group.cost,
      sessions: group.sessions,
      percent: group.percent
    })),
    toolUsage: [...toolCounts.entries()].map(([label, calls]) => ({
      label,
      calls,
      percent: Math.round((calls / totalToolCalls) * 1000) / 10
    })),
    agentOptions: optionMap((log) => log.agent, '全部 Agent'),
    modelOptions: optionMap((log) => logModelKey(log), '全部模型'),
    gateways: optionMap((log) => logClientKey(log), '全部网关'),
    providers: optionMap((log) => logProviderKey(log), '全部供应商'),
    routes: optionMap((log) => log.routeCode, '全部路由')
  }
}
