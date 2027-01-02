import type { SettingDefinition } from '@comlino/core/runtime'

function serviceSetting(
  key: string,
  type: SettingDefinition['type'],
  defaultValue: unknown,
  validator?: Record<string, unknown>
): SettingDefinition {
  return {
    namespace: 'nexmux.service',
    key,
    type,
    defaultValue,
    scopes: ['application'],
    labelKey: `nexmux.console.setting.service.${key}`,
    ...(validator !== undefined ? { validator } : {})
  }
}

/** Service and appearance settings stored by the framework Settings service. */
export const NEXMUX_SETTINGS: ReadonlyArray<SettingDefinition> = [
  serviceSetting('timezone', 'string', 'Asia/Shanghai', {
    type: 'string',
    enum: ['UTC', 'Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York']
  }),
  serviceSetting('language', 'string', 'zh-CN', { type: 'string', enum: ['zh-CN', 'en-US'] }),
  serviceSetting('displayName', 'string', 'Nexmux Model Console', { type: 'string', minLength: 1, maxLength: 64 }),
  serviceSetting('currency', 'string', 'USD', { type: 'string', pattern: '^[A-Z]{3}$' }),
  serviceSetting('currencyDecimals', 'number', 4, { type: 'integer', enum: [2, 4, 6] }),
  serviceSetting('tokenDisplay', 'string', 'compact', { type: 'string', enum: ['compact', 'full'] }),
  serviceSetting('dateFormat', 'string', 'YYYY-MM-DD', { type: 'string', minLength: 1, maxLength: 32 }),
  serviceSetting('timeFormat', 'string', 'HH:mm:ss', { type: 'string', minLength: 1, maxLength: 32 }),
  serviceSetting('promptPolicy', 'string', 'meta', { type: 'string', enum: ['none', 'meta', 'full'] }),
  serviceSetting('logContentPolicy', 'string', 'METADATA_ONLY', {
    type: 'string',
    enum: ['METADATA_ONLY', 'FULL']
  }),
  serviceSetting('debugInvokeEnabled', 'boolean', true),
  serviceSetting('debugDailyQuota', 'number', 100, { type: 'integer', minimum: -1 }),
  serviceSetting('logRetentionDays', 'number', 30, { type: 'integer', minimum: 1, maximum: 3650 }),
  serviceSetting('detailLogRetentionDays', 'number', 7, { type: 'integer', minimum: 1, maximum: 90 }),
  serviceSetting('liveMonitorMode', 'string', 'MEMORY_FIRST', {
    type: 'string',
    enum: ['MEMORY_FIRST', 'DATABASE_ONLY']
  }),
  serviceSetting('requestTimeoutMs', 'number', 30000, { type: 'integer', minimum: 1000 }),
  serviceSetting('upstreamConnectTimeoutMs', 'number', 10000, { type: 'integer', minimum: 1000 }),
  serviceSetting('publicBaseUrl', 'string', '', { type: 'string' }),
  {
    namespace: 'nexmux',
    key: 'appearance',
    type: 'json',
    defaultValue: {
      schemaVersion: 1,
      appearance: {
        colorMode: 'system',
        theme: null,
        density: 'default',
        font: { family: 'system', scale: 'default' }
      },
      navigation: {}
    },
    scopes: ['application'],
    labelKey: 'nexmux.console.setting.appearance'
  }
]
