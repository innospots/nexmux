import type {
  ClientCreateResultVo,
  ClientListResult,
  ClientRecord,
  ClientRotateResultVo,
  ClientTemplateListResult,
  ClientTemplateRecord
} from '../access/domain/vo/access.vo.js'
import { asRecord, paginate, requireString, splitList, str } from '../shared/query.js'
import { mockConflict, mockNotFound } from './mock-helpers.js'
import {
  authRoutesFromIds,
  buildQuotaRows,
  buildRateLimitRows,
  quotaSpecOf,
  rateLimitSpecOf,
  toClientListResult,
  toClientRecord,
  toTemplateListResult,
  toTemplateRecord
} from '../access/mapper/access.mapper.js'
import type { MockStore } from './store.js'

function findClient(store: MockStore, idOrCode: string): ClientRecord {
  const decoded = decodeURIComponent(idOrCode)
  const record = store.state.clients.find((item) => item.id === decoded || item.code === decoded)
  if (!record) mockNotFound(`Client ${idOrCode}`)
  return record
}

function findTemplate(store: MockStore, idOrCode: string): ClientTemplateRecord {
  const decoded = decodeURIComponent(idOrCode)
  const record = store.state.templates.find((item) => item.id === decoded || item.code === decoded)
  if (!record) mockNotFound(`ClientTemplate ${idOrCode}`)
  return record
}

export function listClients(store: MockStore, query: Record<string, unknown>): ClientListResult & { page: number; pageSize: number } {
  const result = toClientListResult(store, query)
  const page = paginate(result.items, query, 10)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getClient(store: MockStore, idOrCode: string): ClientRecord {
  return toClientRecord(findClient(store, idOrCode))
}

export function createClient(store: MockStore, rawBody: unknown): ClientCreateResultVo {
  store.assertOpen()
  const body = asRecord(rawBody)
  const code = requireString(body, 'clientCode')
  const displayName = requireString(body, 'displayName')
  if (store.state.clients.some((item) => item.code === code)) mockConflict('clientCode')
  const now = store.now()
  const templateCode = str(body.sourceTemplateCode)
  const template = templateCode === '' ? undefined : store.state.templates.find((item) => item.code === templateCode)
  if (templateCode !== '' && !template) mockNotFound(`ClientTemplate ${templateCode}`)
  const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
  const authRoutes = template ? template.authRoutes : authRoutesFromIds(store, body.routeIds)
  const quotas = template ? template.quotas : buildQuotaRows(body.quotaSpec)
  const rateLimits = template ? template.rateLimits : buildRateLimitRows(body.rateLimitSpec)
  const nowDate = '2026-12-28'
  const expiresAt =
    template?.validityType === 'fixed'
      ? template.validityFixedDate ?? '2027-12-31 23:59'
      : template?.validityType === 'days'
        ? '2027-12-28 23:59'
        : template?.validityType === 'never'
          ? '长期有效'
          : str(body.expiresAt) || '2027-12-28 23:59'
  void nowDate
  const seq = store.nextId('cl').replace('cl-', '')
  const appKeyId = `gw-ak-NM${seq}`
  const appKeyPlaintext = `sk-nm-mock-${seq}-${code}`
  const record: ClientRecord = {
    id: `cl-${store.nextId('c').replace('c-', '')}`,
    code,
    name: displayName,
    customerName: str(body.customerName) || '通用客户',
    gatewayTypeLabel: str(body.gatewayTypeLabel) || 'OpenAI Chat',
    routeGroupCode: str(body.routeGroupCode) || '',
    routeGroupName: str(body.routeGroupName) || '待绑定路由组',
    entryUrl: `https://api.nexmux.local/gw/${code}/v1`,
    tags,
    tagsText: tags.join(' · '),
    status: 'enabled',
    statusLabel: '启用',
    expiresAt,
    appKeyId,
    appKeyVersion: 1,
    secretLastRotatedAt: now.slice(0, 16),
    templateCode: template?.code ?? '',
    templateName: template?.name ?? '',
    authRoutes,
    quotas,
    rateLimits,
    routeCount: authRoutes.length,
    quotaSummary: '',
    rateLimitSummary: '',
    appKeySummary: '',
    createdAt: now,
    updatedAt: now,
    operator: 'admin',
    quotaSpec: quotaSpecOf(quotas),
    rateLimitSpec: rateLimitSpecOf(rateLimits),
    ...(template ? { sourceTemplateId: template.id, sourceTemplateCode: template.code } : {})
  }
  store.state.clients.push(record)
  if (template) {
    template.createdClientCount += 1
  }
  return { client: toClientRecord(record), appKeyPlaintext }
}

export function updateClient(store: MockStore, idOrCode: string, rawBody: unknown): ClientRecord {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  const body = asRecord(rawBody)
  if (body.displayName !== undefined && str(body.displayName) !== '') record.name = str(body.displayName)
  if (body.tags !== undefined) {
    record.tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
    record.tagsText = record.tags.join(' · ')
  }
  if (body.expiresAt !== undefined && str(body.expiresAt) !== '') record.expiresAt = str(body.expiresAt)
  if (body.quotaSpec !== undefined) {
    record.quotas = buildQuotaRows(body.quotaSpec, record.quotas)
    record.quotaSpec = quotaSpecOf(record.quotas)
  }
  if (body.rateLimitSpec !== undefined) {
    record.rateLimits = buildRateLimitRows(body.rateLimitSpec, record.rateLimits)
    record.rateLimitSpec = rateLimitSpecOf(record.rateLimits)
  }
  if (body.routeIds !== undefined) {
    record.authRoutes = authRoutesFromIds(store, body.routeIds)
  }
  record.updatedAt = store.now()
  return toClientRecord(record)
}

export function setClientStatus(store: MockStore, idOrCode: string, enabled: boolean): ClientRecord {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  return toClientRecord(record)
}

export function rotateClientAppKey(store: MockStore, idOrCode: string): ClientRotateResultVo {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  record.appKeyVersion = (record.appKeyVersion ?? 1) + 1
  record.secretLastRotatedAt = store.now().slice(0, 16)
  record.updatedAt = store.now()
  return {
    clientId: record.id,
    appKeyPlaintext: `sk-nm-mock-rotated-${record.code}-${record.appKeyVersion}`,
    appKeyVersion: record.appKeyVersion
  }
}

export function updateClientRouteGrants(store: MockStore, idOrCode: string, rawBody: unknown): ClientRecord {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  const body = asRecord(rawBody)
  record.authRoutes = authRoutesFromIds(store, body.routeIds)
  record.updatedAt = store.now()
  return toClientRecord(record)
}

export function listTemplates(store: MockStore, query: Record<string, unknown>): ClientTemplateListResult & { page: number; pageSize: number } {
  const result = toTemplateListResult(store, query)
  const page = paginate(result.items, query, 10)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getTemplate(store: MockStore, idOrCode: string): ClientTemplateRecord {
  return toTemplateRecord(findTemplate(store, idOrCode))
}

export function listTemplateCreatedClients(store: MockStore, idOrCode: string): ClientRecord[] {
  const template = findTemplate(store, idOrCode)
  return store.state.clients
    .filter((client) => client.sourceTemplateId === template.id || client.sourceTemplateCode === template.code)
    .map((client) => toClientRecord(client))
}

export function createTemplate(store: MockStore, rawBody: unknown): ClientTemplateRecord {
  store.assertOpen()
  const body = asRecord(rawBody)
  const code = requireString(body, 'templateCode')
  const displayName = requireString(body, 'displayName')
  if (store.state.templates.some((item) => item.code === code)) mockConflict('templateCode')
  const tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
  const authRoutes = authRoutesFromIds(store, body.routeIds)
  const quotas = buildQuotaRows(body.quotaSpec)
  const rateLimits = buildRateLimitRows(body.rateLimitSpec)
  const now = store.now()
  const validityType = str(body.validityType) === 'fixed' ? 'fixed' : str(body.validityType) === 'never' ? 'never' : 'days'
  const record: ClientTemplateRecord = {
    id: `ct-${store.nextId('ct').replace('ct-', '')}`,
    code,
    name: displayName,
    status: 'enabled',
    statusLabel: '启用',
    validityType,
    validityDays: validityType === 'days' ? Number(body.validityDays ?? 365) || 365 : null,
    validityFixedDate: validityType === 'fixed' ? str(body.validityFixedDate) || null : null,
    validityLabel: '',
    authRoutes,
    quotas,
    rateLimits,
    createdClientCount: 0,
    routeCount: authRoutes.length,
    quotaSummary: '',
    rateLimitSummary: '',
    policySummary: '',
    tags,
    tagsText: tags.join(' · '),
    description: str(body.description),
    createdAt: now,
    updatedAt: now,
    operator: 'admin',
    quotaSpec: quotaSpecOf(quotas),
    rateLimitSpec: rateLimitSpecOf(rateLimits)
  }
  store.state.templates.push(record)
  return toTemplateRecord(record)
}

export function updateTemplate(store: MockStore, idOrCode: string, rawBody: unknown): ClientTemplateRecord {
  store.assertOpen()
  const record = findTemplate(store, idOrCode)
  const body = asRecord(rawBody)
  if (body.displayName !== undefined && str(body.displayName) !== '') record.name = str(body.displayName)
  if (body.description !== undefined) record.description = str(body.description)
  if (body.tags !== undefined) {
    record.tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
    record.tagsText = record.tags.join(' · ')
  }
  if (body.validityType !== undefined) {
    const validityType = str(body.validityType) === 'fixed' ? 'fixed' : str(body.validityType) === 'never' ? 'never' : 'days'
    record.validityType = validityType
    record.validityDays = validityType === 'days' ? Number(body.validityDays ?? record.validityDays ?? 365) || 365 : null
    record.validityFixedDate = validityType === 'fixed' ? str(body.validityFixedDate) || null : null
  }
  if (body.routeIds !== undefined) record.authRoutes = authRoutesFromIds(store, body.routeIds)
  if (body.quotaSpec !== undefined) {
    record.quotas = buildQuotaRows(body.quotaSpec, record.quotas)
    record.quotaSpec = quotaSpecOf(record.quotas)
  }
  if (body.rateLimitSpec !== undefined) {
    record.rateLimits = buildRateLimitRows(body.rateLimitSpec, record.rateLimits)
    record.rateLimitSpec = rateLimitSpecOf(record.rateLimits)
  }
  record.updatedAt = store.now()
  return toTemplateRecord(record)
}

export function setTemplateStatus(store: MockStore, idOrCode: string, enabled: boolean): ClientTemplateRecord {
  store.assertOpen()
  const record = findTemplate(store, idOrCode)
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  return toTemplateRecord(record)
}
