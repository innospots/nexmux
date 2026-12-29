import type { AuditRecord } from '../../audit/domain/vo/audit.vo.js'

function audit(input: {
  id: string
  timeUtc: string
  operator: string
  operation: string
  operationType: string
  resourceType: string
  resourceTypeKey: string
  resourceId: string
  before: string | null
  after: string | null
  summary: string
}): AuditRecord {
  const [datePart = '2026-12-28', timePart = '09:00:00'] = input.timeUtc.split(' ')
  return {
    id: input.id,
    date: datePart,
    timeUtc: `${input.timeUtc} (UTC+8)`,
    timeShort: `${datePart.slice(5)} ${timePart.slice(0, 5)}`,
    operator: input.operator,
    operation: input.operation,
    operationType: input.operationType,
    resourceType: input.resourceType,
    resourceTypeKey: input.resourceTypeKey,
    resourceId: input.resourceId,
    ip: '10.0.12.8',
    requestId: `req-audit-${input.id}`,
    userAgent: 'Nexmux-Console/0.1',
    beforeJson: input.before,
    afterJson: input.after,
    diffLines: [
      { type: 'same', text: '{' },
      ...(input.before !== null ? [{ type: 'remove' as const, text: `- ${input.before}` }] : []),
      ...(input.after !== null ? [{ type: 'add' as const, text: `+ ${input.after}` }] : []),
      { type: 'same', text: '}' }
    ],
    context: [
      { label: '操作 IP', value: '10.0.12.8' },
      { label: '请求 ID', value: `req-audit-${input.id}` },
      { label: '终端', value: 'Nexmux-Console/0.1' },
      { label: '变更摘要', value: input.summary }
    ]
  }
}

/** Deterministic audit trail seed data. */
export function createAuditFixtures(): AuditRecord[] {
  return [
    audit({
      id: 'au-publish-001',
      timeUtc: '2026-12-28 09:10:00',
      operator: 'admin',
      operation: '发布',
      operationType: 'publish',
      resourceType: 'Route',
      resourceTypeKey: 'route',
      resourceId: 'rt-general-chat',
      before: null,
      after: '{"routeCode":"general-chat","status":"PUBLISHED","strategyType":"FIXED"}',
      summary: '首次发布通用对话路由'
    }),
    audit({
      id: 'au-update-002',
      timeUtc: '2026-12-28 08:45:12',
      operator: 'ops',
      operation: '更新',
      operationType: 'update',
      resourceType: 'Provider',
      resourceTypeKey: 'provider',
      resourceId: 'dashscope',
      before: '{"displayName":"阿里云百炼","timeoutMs":30000}',
      after: '{"displayName":"阿里云百炼","timeoutMs":60000}',
      summary: '调整供应商超时时间'
    }),
    audit({
      id: 'au-create-003',
      timeUtc: '2026-12-27 18:20:33',
      operator: 'admin',
      operation: '创建',
      operationType: 'create',
      resourceType: 'Client',
      resourceTypeKey: 'client',
      resourceId: 'cl-mobile-app',
      before: null,
      after: '{"clientCode":"mobile-app","displayName":"移动 App","routeCount":2}',
      summary: '创建网关入口 mobile-app'
    }),
    audit({
      id: 'au-rotate-004',
      timeUtc: '2026-12-27 16:02:10',
      operator: 'admin',
      operation: '轮换密钥',
      operationType: 'rotate',
      resourceType: 'Client',
      resourceTypeKey: 'client',
      resourceId: 'cl-mobile-app',
      before: '{"appKeyVersion":1}',
      after: '{"appKeyVersion":2}',
      summary: '轮换网关入口 AppKey'
    }),
    audit({
      id: 'au-settings-005',
      timeUtc: '2026-12-27 11:30:00',
      operator: 'admin',
      operation: '更新',
      operationType: 'update',
      resourceType: 'ServiceSettings',
      resourceTypeKey: 'settings',
      resourceId: 'service-settings',
      before: '{"logRetentionDays":30,"promptPolicy":"meta"}',
      after: '{"logRetentionDays":30,"promptPolicy":"full"}',
      summary: '启用完整 Prompt / Response 留存'
    }),
    audit({
      id: 'au-enable-006',
      timeUtc: '2026-12-26 15:10:44',
      operator: 'ops',
      operation: '启用',
      operationType: 'enable',
      resourceType: 'Provider',
      resourceTypeKey: 'provider',
      resourceId: 'deepseek',
      before: '{"status":"DISABLED"}',
      after: '{"status":"ENABLED"}',
      summary: '启用供应商 deepseek'
    }),
    audit({
      id: 'au-template-007',
      timeUtc: '2026-12-26 10:08:19',
      operator: 'admin',
      operation: '更新',
      operationType: 'update',
      resourceType: 'ClientTemplate',
      resourceTypeKey: 'client-template',
      resourceId: 'ct-team-default',
      before: '{"validityDays":180}',
      after: '{"validityDays":365}',
      summary: '调整模板有效期'
    }),
    audit({
      id: 'au-model-008',
      timeUtc: '2026-12-25 17:40:02',
      operator: 'admin',
      operation: '创建',
      operationType: 'create',
      resourceType: 'Model',
      resourceTypeKey: 'model',
      resourceId: 'openai~o4-mini',
      before: null,
      after: '{"modelCode":"openai/o4-mini","status":"DRAFT","providerCode":"openai"}',
      summary: '导入模型 o4-mini 草稿'
    })
  ]
}
