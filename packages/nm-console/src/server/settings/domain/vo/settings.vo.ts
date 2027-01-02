export interface ServiceSettingsVo {
  timezone: string
  language: string
  displayName: string
  currency: string
  currencyDecimals: number
  tokenDisplay: 'compact' | 'full'
  dateFormat: string
  timeFormat: string
  promptPolicy: 'none' | 'meta' | 'full'
  logContentPolicy: 'METADATA_ONLY' | 'FULL'
  debugInvokeEnabled: boolean
  debugDailyQuota: number
  logRetentionDays: number
  detailLogRetentionDays: number
  liveMonitorMode: 'MEMORY_FIRST' | 'DATABASE_ONLY'
  requestTimeoutMs: number
  upstreamConnectTimeoutMs: number
  publicBaseUrl: string
}

export type ServiceSettingsUpdateRequest = Partial<ServiceSettingsVo>
