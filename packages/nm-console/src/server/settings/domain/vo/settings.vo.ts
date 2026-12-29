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
  debugInvokeEnabled: boolean
  debugDailyQuota: number
  logRetentionDays: number
  requestTimeoutMs: number
  upstreamConnectTimeoutMs: number
}

export type ServiceSettingsUpdateRequest = Partial<ServiceSettingsVo>
