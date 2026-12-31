import type {
  ClientAppKeyCreateResultVo,
  ClientAppKeyRotateResultVo,
  ClientAppKeyVo,
  ClientCreateResultVo,
  ClientListResult,
  ClientRecord,
  ClientRotateResultVo,
  ClientTemplateListResult,
  ClientTemplateRecord
} from '../access/domain/vo/access.vo.js'
import { asRecord, bool, paginate, requireString, splitList, str } from '../shared/query.js'
import { mockConflict, mockNotFound } from './mock-helpers.js'
import {
  authRoutesFromIds,
  buildQuotaRows,
  clientAppKeysOf,
  buildRateLimitRows,
  normalizeClientProtocols,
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
  const protocolTypes = normalizeClientProtocols({
    externalProtocols: Array.isArray(body.externalProtocols)
      ? body.externalProtocols.map(String)
      : splitList(body.externalProtocols ?? body.externalProtocol),
    externalProtocol: str(body.externalProtocol),
    gatewayTypeLabel: str(body.gatewayTypeLabel) || 'OpenAI Chat'
  })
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
          : str(body.expiresAt) || '长期有效'
  void nowDate
  const seq = store.nextId('cl').replace('cl-', '')
  const appKeyId = `gw-ak-NM${seq}`
  const appKeyPlaintext = `sk-nm-mock-${seq}-${code}`
  const initialAppKey: ClientAppKeyVo = {
    id: appKeyId,
    name: '默认密钥',
    status: 'active',
    statusLabel: '有效',
    version: 1,
    createdAt: now,
    lastRotatedAt: now,
    isDefault: true
  }
  const record: ClientRecord = {
    id: `cl-${store.nextId('c').replace('c-', '')}`,
    code,
    name: displayName,
    description: str(body.description) || '',
    customerName: str(body.customerName) || '通用客户',
    gatewayTypeLabel: str(body.gatewayTypeLabel) || 'OpenAI Chat',
    routeGroupCode: str(body.routeGroupCode) || '',
    routeGroupName: str(body.routeGroupName) || '待绑定路由组',
    entryUrl: `https://api.nexmux.local/gw/${code}/v1`,
    externalProtocols: protocolTypes,
    externalPath: str(body.externalPath) || undefined,
    allowModelList: bool(body.allowModelList, true),
    tags,
    tagsText: tags.join(' · '),
    status: 'enabled',
    statusLabel: '启用',
    expiresAt,
    appKeyId,
    appKeyVersion: 1,
    appKeys: [initialAppKey],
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
  if (body.description !== undefined) record.description = str(body.description)
  if (body.expiresAt !== undefined) record.expiresAt = str(body.expiresAt) || '长期有效'
  if (body.externalProtocols !== undefined || body.externalProtocol !== undefined) {
    record.externalProtocols = normalizeClientProtocols({
      externalProtocols: Array.isArray(body.externalProtocols)
        ? body.externalProtocols.map(String)
        : splitList(body.externalProtocols),
      externalProtocol: str(body.externalProtocol),
      gatewayTypeLabel: record.gatewayTypeLabel ?? 'OpenAI Chat'
    })
    record.externalProtocol = undefined
  }
  if (body.externalPath !== undefined) record.externalPath = str(body.externalPath) || undefined
  if (body.allowModelList !== undefined) record.allowModelList = bool(body.allowModelList, record.allowModelList ?? true)
  if (body.tags !== undefined) {
    record.tags = Array.isArray(body.tags) ? body.tags.map(String) : splitList(body.tags)
    record.tagsText = record.tags.join(' · ')
  }
  if (body.expiresAt !== undefined) record.expiresAt = str(body.expiresAt) || '长期有效'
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

function ensureClientAppKeys(record: ClientRecord): ClientAppKeyVo[] {
  const keys = clientAppKeysOf(record)
  record.appKeys = keys
  return keys
}

function rotateKeyRecord(store: MockStore, record: ClientRecord, key: ClientAppKeyVo): string {
  key.version += 1
  key.lastRotatedAt = store.now().slice(0, 16)
  key.status = 'active'
  key.statusLabel = '有效'
  const keys = ensureClientAppKeys(record)
  if (keys[0]?.id === key.id) {
    record.appKeyId = key.id
    record.appKeyVersion = key.version
    record.secretLastRotatedAt = key.lastRotatedAt
  }
  record.updatedAt = store.now()
  return `sk-nm-mock-rotated-${record.code}-${key.id}-${key.version}`
}

/** Legacy single-key rotation: rotates the first (default) AppKey. */
export function rotateClientAppKey(store: MockStore, idOrCode: string): ClientRotateResultVo {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  const keys = ensureClientAppKeys(record)
  const key = keys[0]
  if (!key) mockNotFound(`AppKey ${record.appKeyId}`)
  const appKeyPlaintext = rotateKeyRecord(store, record, key)
  return {
    clientId: record.id,
    appKeyPlaintext,
    appKeyVersion: key.version
  }
}

/** Allocate a new AppKey under a gateway. */
export function createClientAppKey(store: MockStore, idOrCode: string, rawBody: unknown): ClientAppKeyCreateResultVo {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  const body = asRecord(rawBody)
  const keys = ensureClientAppKeys(record)
  const seq = store.nextId('ak').replace('ak-', '')
  const keyId = `gw-ak-NM${seq}`
  const now = store.now()
  const name = str(body.name).trim() || `密钥 ${keys.length + 1}`
  const timestamp = now.slice(0, 16)
  const appKey: ClientAppKeyVo = {
    id: keyId,
    name,
    status: 'active',
    statusLabel: '有效',
    version: 1,
    createdAt: timestamp,
    lastRotatedAt: timestamp,
    isDefault: false
  }
  record.appKeys = [...keys, appKey]
  record.updatedAt = now
  return {
    client: toClientRecord(record),
    appKey,
    appKeyPlaintext: `sk-nm-mock-${seq}-${record.code}`
  }
}

/** Rotate the secret of one specific AppKey. */
export function rotateClientAppKeyById(store: MockStore, idOrCode: string, rawKeyId: string): ClientAppKeyRotateResultVo {
  store.assertOpen()
  const record = findClient(store, idOrCode)
  const keyId = decodeURIComponent(rawKeyId)
  const keys = ensureClientAppKeys(record)
  const key = keys.find((item) => item.id === keyId)
  if (!key) mockNotFound(`AppKey ${rawKeyId}`)
  const appKeyPlaintext = rotateKeyRecord(store, record, key)
  return {
    clientId: record.id,
    keyId: key.id,
    appKeyPlaintext,
    appKeyVersion: key.version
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
  const sourceClientCode = str(body.sourceClientCode)
  const sourceClient = sourceClientCode === '' ? undefined : findClient(store, sourceClientCode)
  const authRoutes = sourceClient ? sourceClient.authRoutes : authRoutesFromIds(store, body.routeIds)
  const quotas = sourceClient ? sourceClient.quotas : buildQuotaRows(body.quotaSpec)
  const rateLimits = sourceClient ? sourceClient.rateLimits : buildRateLimitRows(body.rateLimitSpec)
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
    description: str(body.description) || sourceClient?.description || '',
    externalProtocols: sourceClient?.externalProtocols,
    externalPath: sourceClient?.externalPath,
    allowModelList: sourceClient?.allowModelList ?? bool(body.allowModelList, true),
    ...(sourceClient ? { sourceClientCode: sourceClient.code } : {}),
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

export function deleteTemplate(store: MockStore, idOrCode: string): { id: string; code: string } {
  store.assertOpen()
  const record = findTemplate(store, idOrCode)
  store.state.templates = store.state.templates.filter((item) => item.id !== record.id)
  return { id: record.id, code: record.code }
}
