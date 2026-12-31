import type {
  CatalogNode,
  RoleBindingRecord,
  RoleBindingsResult,
  RoleGrantRecord,
  RoleListResult,
  RoleRecord,
  RoleStatus
} from '../iam/domain/vo/iam.vo.js'
import { asRecord, includesText, paginate, str } from '../shared/query.js'
import { mockBusiness, mockConflict, mockNotFound, mockValidation } from './mock-helpers.js'
import type { MockStore } from './store.js'

const STATUSES: RoleStatus[] = ['ACTIVE', 'DISABLED']

function refreshMemberCounts(store: MockStore): void {
  for (const role of store.state.roles) {
    role.memberCount = store.state.roleBindings.filter((binding) => binding.roleId === role.id).length
  }
}

export function listRoles(store: MockStore, query: Record<string, unknown>): RoleListResult {
  refreshMemberCounts(store)
  const input = str(query.input).trim()
  const statusRaw = str(query.status).trim()
  const status = statusRaw === 'ACTIVE' || statusRaw === 'DISABLED' ? statusRaw : ''
  const items = store.state.roles.filter((role) => {
    if (input !== '' && !includesText([role.name, role.code], input)) return false
    if (status !== '' && role.status !== status) return false
    return true
  })
  const page = paginate(items, query, 20)
  return { ...page, total: items.length }
}

function decodeId(id: string): string {
  return decodeURIComponent(id)
}

function findRole(store: MockStore, id: string): RoleRecord {
  const decoded = decodeId(id)
  const role = store.state.roles.find((item) => item.id === decoded)
  if (!role) mockNotFound(`Role ${id}`)
  return role
}

export function readRole(store: MockStore, id: string): RoleRecord {
  refreshMemberCounts(store)
  return findRole(store, id)
}

export function createRole(store: MockStore, rawBody: unknown): RoleRecord {
  const body = asRecord(rawBody)
  const code = str(body.code).trim()
  const name = str(body.name).trim()
  const description = str(body.description).trim()
  if (code === '') mockValidation('code', '请输入角色编码')
  if (name === '') mockValidation('name', '请输入角色名称')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(code)) mockValidation('code', '角色编码仅支持小写字母、数字与中划线')
  if (store.state.roles.some((role) => role.code === code)) mockConflict('code')
  const record: RoleRecord = {
    id: store.nextId('role'),
    code,
    name,
    description,
    tenantId: '',
    status: 'ACTIVE',
    system: false,
    memberCount: 0
  }
  store.state.roles.unshift(record)
  store.state.roleGrants[record.id] = []
  return record
}

export function updateRole(store: MockStore, id: string, rawBody: unknown): RoleRecord {
  const role = findRole(store, id)
  const body = asRecord(rawBody)
  if (body.status !== undefined) {
    const status = str(body.status).trim()
    if (!STATUSES.includes(status as RoleStatus)) mockValidation('status', '角色状态不合法')
    if (role.system && status === 'DISABLED') mockBusiness('系统角色不能被停用')
    role.status = status as RoleStatus
  }
  if (body.name !== undefined) {
    const name = str(body.name).trim()
    if (name === '') mockValidation('name', '请输入角色名称')
    role.name = name
  }
  if (body.description !== undefined) {
    role.description = str(body.description).trim()
  }
  return role
}

export function deleteRole(store: MockStore, id: string): { id: string; deleted: boolean } {
  refreshMemberCounts(store)
  const role = findRole(store, id)
  if (role.system) mockBusiness('系统角色不能删除')
  if (role.memberCount > 0) mockBusiness('角色已绑定用户，无法删除')
  store.state.roles = store.state.roles.filter((item) => item.id !== role.id)
  delete store.state.roleGrants[role.id]
  return { id: role.id, deleted: true }
}

export function readResourceCatalog(store: MockStore): CatalogNode[] {
  return store.state.resourceCatalog
}

export function readRoleGrants(store: MockStore, id: string): RoleGrantRecord[] {
  const role = findRole(store, id)
  return store.state.roleGrants[role.id] ?? []
}

export function saveRoleGrants(store: MockStore, id: string, rawBody: unknown): RoleGrantRecord[] {
  const role = findRole(store, id)
  const rawGrants = asRecord(rawBody).grants
  if (!Array.isArray(rawGrants)) mockValidation('grants', '授权列表格式不正确')
  const grants: RoleGrantRecord[] = []
  const seen = new Set<string>()
  for (const raw of rawGrants) {
    const item = asRecord(raw)
    const resourceKey = str(item.resourceKey).trim()
    if (resourceKey === '' || seen.has(resourceKey)) continue
    seen.add(resourceKey)
    const constraint = typeof item.constraintDefinition === 'string' ? item.constraintDefinition : undefined
    grants.push(constraint === undefined ? { resourceKey } : { resourceKey, constraintDefinition: constraint })
  }
  store.state.roleGrants[role.id] = grants
  return grants
}

export function listRoleBindings(store: MockStore, query: Record<string, unknown>): RoleBindingsResult {
  const roleId = str(query.roleId).trim()
  const subjectType = str(query.subjectType).trim()
  const input = str(query.input).trim()
  const items = store.state.roleBindings.filter((binding) => {
    if (roleId !== '' && binding.roleId !== roleId) return false
    if (subjectType !== '' && binding.subjectType !== subjectType) return false
    if (input !== '' && !includesText([binding.subjectId, binding.subjectName], input)) return false
    return true
  })
  return { items, total: items.length }
}

export function deleteRoleBinding(store: MockStore, id: string): { id: string; removed: boolean } {
  const decoded = decodeId(id)
  const binding = store.state.roleBindings.find((item) => item.id === decoded)
  if (!binding) mockNotFound(`Role binding ${id}`)
  store.state.roleBindings = store.state.roleBindings.filter((item) => item.id !== binding.id)
  refreshMemberCounts(store)
  return { id: binding.id, removed: true }
}

export type { RoleBindingRecord }
