import type { ServiceSettingsVo } from '../../settings/domain/vo/settings.vo.js'

/** Deterministic default service settings. */
export function createSettingsFixture(): ServiceSettingsVo {
  return {
    timezone: 'Asia/Shanghai',
    language: 'zh-CN',
    displayName: 'Nexmux Model Console',
    currency: 'USD',
    currencyDecimals: 4,
    tokenDisplay: 'compact',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: 'HH:mm:ss',
    promptPolicy: 'meta',
    debugInvokeEnabled: true,
    debugDailyQuota: 100,
    logRetentionDays: 30,
    requestTimeoutMs: 30000,
    upstreamConnectTimeoutMs: 10000
  }
}
