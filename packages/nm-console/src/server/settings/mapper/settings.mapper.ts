import { ValidationError } from '@comlino/base'
import type { ServiceSettingsVo, ServiceSettingsUpdateRequest } from '../domain/vo/settings.vo.js'
import { asRecord, num, str } from '../../shared/query.js'
import type { MockStore } from '../../mock/store.js'

const NUMBER_FIELDS: Array<keyof ServiceSettingsVo> = [
  'currencyDecimals',
  'debugDailyQuota',
  'logRetentionDays',
  'requestTimeoutMs',
  'upstreamConnectTimeoutMs'
]
const STRING_FIELDS: Array<keyof ServiceSettingsVo> = [
  'timezone',
  'language',
  'displayName',
  'currency',
  'tokenDisplay',
  'dateFormat',
  'timeFormat',
  'promptPolicy'
]

export function applySettingsUpdate(store: MockStore, rawBody: unknown): ServiceSettingsVo {
  store.assertOpen()
  const raw = asRecord(rawBody)
  const body = raw as ServiceSettingsUpdateRequest & Record<string, unknown>
  const previous = store.state.settings
  const next: ServiceSettingsVo = { ...previous }
  for (const field of STRING_FIELDS) {
    if (body[field] !== undefined) {
      const value = str(body[field])
      if (value.trim() === '') {
        throw new ValidationError([{ field, code: 'REQUIRED', message: `${field} must not be empty` }])
      }
      ;(next as unknown as Record<string, unknown>)[field] = value
    }
  }
  for (const field of NUMBER_FIELDS) {
    if (body[field] !== undefined) {
      const value = num(body[field])
      if (value === undefined || value < 0) {
        throw new ValidationError([{ field, code: 'INVALID', message: `${field} must be a non-negative number` }])
      }
      ;(next as unknown as Record<string, unknown>)[field] = value
    }
  }
  if (raw.debugInvokeEnabled !== undefined) next.debugInvokeEnabled = raw.debugInvokeEnabled === true || raw.debugInvokeEnabled === 'true'
  if (next.tokenDisplay !== 'compact' && next.tokenDisplay !== 'full') next.tokenDisplay = 'compact'
  if (next.promptPolicy !== 'none' && next.promptPolicy !== 'meta' && next.promptPolicy !== 'full') next.promptPolicy = 'meta'
  store.state.settings = next
  store.state.audits.unshift({
    id: store.nextId('au'),
    date: '2026-12-28',
    timeUtc: `${store.now()} (UTC+8)`,
    timeShort: store.now().slice(5, 16),
    operator: 'admin',
    operation: '更新',
    operationType: 'update',
    resourceType: 'ServiceSettings',
    resourceTypeKey: 'settings',
    resourceId: 'service-settings',
    ip: '127.0.0.1',
    requestId: store.nextId('req'),
    userAgent: 'Nexmux-Console/mock',
    beforeJson: JSON.stringify(previous),
    afterJson: JSON.stringify(next),
    diffLines: [{ type: 'add', text: '+ settings updated (mock)' }],
    context: [
      { label: '操作 IP', value: '127.0.0.1' },
      { label: '变更摘要', value: '更新服务设置（mock）' }
    ]
  })
  return next
}
