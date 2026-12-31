import type { CallLogListResult, CallLogRecord, CostListResult, CostRecord, RequestLogModelOptionsVo } from '../ops/domain/vo/ops.vo.js'
import type { SelectOption } from '../shared/domain/vo/common.vo.js'
import { paginate } from '../shared/query.js'
import { mockNotFound } from './mock-helpers.js'
import { filterCallLogs, filterCosts, requestLogModelOptions } from '../ops/mapper/ops.mapper.js'
import type { MockStore } from './store.js'

export function listCallLogs(store: MockStore, query: Record<string, unknown>): CallLogListResult & { page: number; pageSize: number } {
  const result = filterCallLogs(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

function parsePromptMessages(raw?: string): Array<{ role: string; content: string }> {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed !== null && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      if (Array.isArray(record.messages)) {
        return record.messages.flatMap((item) => {
          if (item === null || typeof item !== 'object') return []
          const message = item as Record<string, unknown>
          const role = typeof message.role === 'string' ? message.role : 'user'
          const content =
            typeof message.content === 'string'
              ? message.content
              : message.content === undefined
                ? ''
                : JSON.stringify(message.content)
          return [{ role, content }]
        })
      }
      const text =
        typeof record.text === 'string'
          ? record.text
          : typeof record.prompt === 'string'
            ? record.prompt
            : typeof record.input === 'string'
              ? record.input
              : ''
      if (text !== '') return [{ role: 'user', content: text }]
      return []
    }
    return typeof parsed === 'string' ? [{ role: 'user', content: parsed }] : []
  } catch {
    return [{ role: 'user', content: raw }]
  }
}

function parseResponseContent(raw?: string): string {
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed === 'string') return parsed
    if (parsed !== null && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      const choices = record.choices
      if (Array.isArray(choices) && choices.length > 0) {
        const first = choices[0] as Record<string, unknown> | undefined
        const message = first?.message as Record<string, unknown> | undefined
        if (typeof message?.content === 'string') return message.content
      }
      if (typeof record.reply === 'string') return record.reply
      if (typeof record.content === 'string') return record.content
      if (typeof record.output === 'string') return record.output
    }
    return raw
  } catch {
    return raw
  }
}

export function getCallLog(store: MockStore, id: string): CallLogRecord {
  const found = store.state.callLogs.find((item) => item.id === id)
  if (!found) mockNotFound(`CallLog ${id}`)
  const retentionDays = store.state.settings.logRetentionDays
  const sourceDate = (found.requestedAt ?? found.timeUtc).slice(0, 10)
  let retentionUntil = '—'
  const parsedDate = new Date(`${sourceDate}T00:00:00Z`)
  if (!Number.isNaN(parsedDate.getTime())) {
    retentionUntil = new Date(parsedDate.getTime() + retentionDays * 86400000).toISOString().slice(0, 10)
  }
  const promptMessages = parsePromptMessages(found.pr?.prompt)
  const responseContent = parseResponseContent(found.pr?.response)
  const costDetail = store.state.costs.find((item) => item.id === found.id || item.requestId === found.id) ?? null
  const gatewayUsage = store.state.clientUsage.items.find((item) => item.code === found.application) ?? null
  return {
    ...found,
    retentionDays,
    retentionUntil,
    promptMessages,
    responseContent,
    hasPromptMessages: promptMessages.length > 0,
    hasResponseContent: responseContent !== '',
    costDetail,
    gatewayUsage: gatewayUsage as unknown as Record<string, unknown> | null
  }
}

export function readRequestLogModelOptions(store: MockStore): RequestLogModelOptionsVo {
  return requestLogModelOptions(store)
}

export function listCosts(store: MockStore, query: Record<string, unknown>): CostListResult & { page: number; pageSize: number } {
  const result = filterCosts(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getCost(store: MockStore, id: string): CostRecord {
  const found = store.state.costs.find((item) => item.id === id || item.requestId === id)
  if (!found) mockNotFound(`Cost ${id}`)
  return found
}

export type { SelectOption }
