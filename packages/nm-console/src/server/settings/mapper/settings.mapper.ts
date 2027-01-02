import { ValidationError } from '@comlino/base'
import type { ServiceSettingsVo } from '../domain/vo/settings.vo.js'
import { asRecord } from '../../shared/query.js'

export interface ResolvedSettingEntry {
  key: string
  value: unknown
}

const SERVICE_PREFIX = 'nexmux.service.'
const FIELDS: ReadonlyArray<keyof ServiceSettingsVo> = [
  'timezone',
  'language',
  'displayName',
  'currency',
  'currencyDecimals',
  'tokenDisplay',
  'dateFormat',
  'timeFormat',
  'promptPolicy',
  'logContentPolicy',
  'debugInvokeEnabled',
  'debugDailyQuota',
  'logRetentionDays',
  'detailLogRetentionDays',
  'liveMonitorMode',
  'requestTimeoutMs',
  'upstreamConnectTimeoutMs',
  'publicBaseUrl'
]

const DEFAULTS: ServiceSettingsVo = {
  timezone: 'Asia/Shanghai',
  language: 'zh-CN',
  displayName: 'Nexmux Model Console',
  currency: 'USD',
  currencyDecimals: 4,
  tokenDisplay: 'compact',
  dateFormat: 'YYYY-MM-DD',
  timeFormat: 'HH:mm:ss',
  promptPolicy: 'meta',
  logContentPolicy: 'METADATA_ONLY',
  debugInvokeEnabled: true,
  debugDailyQuota: 100,
  logRetentionDays: 30,
  detailLogRetentionDays: 7,
  liveMonitorMode: 'MEMORY_FIRST',
  requestTimeoutMs: 30000,
  upstreamConnectTimeoutMs: 10000,
  publicBaseUrl: ''
}

/** Map resolved framework Settings entries to the service-settings VO. */
export function toServiceSettingsVo(entries: ReadonlyArray<ResolvedSettingEntry>): ServiceSettingsVo {
  const byKey = new Map(entries.map((entry) => [entry.key, entry.value]))
  const valueOf = (field: keyof ServiceSettingsVo): unknown => {
    const value = byKey.get(`${SERVICE_PREFIX}${field}`)
    return value === undefined || value === null ? DEFAULTS[field] : value
  }
  return {
    timezone: String(valueOf('timezone')),
    language: String(valueOf('language')),
    displayName: String(valueOf('displayName')),
    currency: String(valueOf('currency')),
    currencyDecimals: Number(valueOf('currencyDecimals')),
    tokenDisplay: valueOf('tokenDisplay') === 'full' ? 'full' : 'compact',
    dateFormat: String(valueOf('dateFormat')),
    timeFormat: String(valueOf('timeFormat')),
    promptPolicy: valueOf('promptPolicy') === 'none' || valueOf('promptPolicy') === 'full' ? valueOf('promptPolicy') as 'none' | 'full' : 'meta',
    logContentPolicy: valueOf('logContentPolicy') === 'FULL' ? 'FULL' : 'METADATA_ONLY',
    debugInvokeEnabled: valueOf('debugInvokeEnabled') === true,
    debugDailyQuota: Number(valueOf('debugDailyQuota')),
    logRetentionDays: Number(valueOf('logRetentionDays')),
    detailLogRetentionDays: Number(valueOf('detailLogRetentionDays')),
    liveMonitorMode: valueOf('liveMonitorMode') === 'DATABASE_ONLY' ? 'DATABASE_ONLY' : 'MEMORY_FIRST',
    requestTimeoutMs: Number(valueOf('requestTimeoutMs')),
    upstreamConnectTimeoutMs: Number(valueOf('upstreamConnectTimeoutMs')),
    publicBaseUrl: String(valueOf('publicBaseUrl') ?? '')
  }
}

export interface ServiceSettingPatch {
  key: string
  value: unknown
}

/** Extract only recognized setting keys from a partial update body. */
export function toServiceSettingPatch(rawBody: unknown): ServiceSettingPatch[] {
  if (rawBody === null || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new ValidationError([{ field: 'body', code: 'INVALID', message: 'settings body must be an object' }])
  }
  const raw = asRecord(rawBody)
  const patch: ServiceSettingPatch[] = []
  for (const field of FIELDS) {
    if (raw[field] === undefined) continue
    patch.push({ key: `${SERVICE_PREFIX}${field}`, value: raw[field] })
  }
  return patch
}
