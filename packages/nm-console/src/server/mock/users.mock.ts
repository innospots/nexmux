import type {
  ResetPasswordResult,
  UserListResult,
  UserRecord,
  UserRoleOption,
  UserRoleSummary,
  UserStatus,
  UserVo
} from '../iam/domain/vo/iam.vo.js'
import { asRecord, includesText, paginate, str } from '../shared/query.js'
import { mockBusiness, mockConflict, mockNotFound, mockValidation } from './mock-helpers.js'
import type { MockStore } from './store.js'

const USER_STATUSES: UserStatus[] = ['ACTIVE', 'DISABLED']
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/

function decodeId(id: string): string {
  return decodeURIComponent(id)
}

function findUser(store: MockStore, id: string): UserRecord {
  const user = store.state.users.find((item) => item.id === decodeId(id))
  if (!user) mockNotFound(`User ${id}`)
  return user
}

function rolesOfUser(store: MockStore, userId: string): UserRoleSummary[] {
  const seen = new Set<string>()
  const roles: UserRoleSummary[] = []
  for (const binding of store.state.roleBindings) {
    if (binding.subjectType !== 'USER' || binding.subjectId !== userId) continue
    if (seen.has(binding.roleId)) continue
    const role = store.state.roles.find((item) => item.id === binding.roleId)
    if (!role) continue
    seen.add(role.id)
    roles.push({ id: role.id, code: role.code, name: role.name })
  }
  return roles
}

function toUserVo(store: MockStore, user: UserRecord): UserVo {
  const roles = rolesOfUser(store, user.id)
  return {
    ...user,
    roleIds: roles.map((role) => role.id),
    roleNames: roles.map((role) => role.name).join('、'),
    roles
  }
}

export function listUsers(store: MockStore, query: Record<string, unknown>): UserListResult {
  const input = str(query.input).trim()
  const statusRaw = str(query.status).trim()
  const status = USER_STATUSES.includes(statusRaw as UserStatus) ? statusRaw : ''
  const items = store.state.users.filter((user) => {
    if (input !== '' && !includesText([user.username, user.displayName, user.email], input)) return false
    if (status !== '' && user.status !== status) return false
    return true
  })
  const page = paginate(items, query, 20)
  return { ...page, items: page.items.map((user) => toUserVo(store, user)), total: items.length }
}

export function listUserRoleOptions(store: MockStore): { items: UserRoleOption[] } {
  return {
    items: store.state.roles.map((role) => {
      const option: UserRoleOption = { label: role.name, value: role.id }
      if (role.status !== 'ACTIVE') option.disabled = true
      return option
    })
  }
}

export function readUser(store: MockStore, id: string): UserVo {
  return toUserVo(store, findUser(store, id))
}

export function createUser(store: MockStore, rawBody: unknown): UserVo {
  const body = asRecord(rawBody)
  const username = str(body.username).trim()
  const displayName = str(body.displayName).trim()
  const email = str(body.email).trim()
  const userType = str(body.userType).trim() || 'opt'
  const realm = str(body.realm).trim()
  const password = str(body.password)
  if (!USERNAME_PATTERN.test(username)) {
    mockValidation('username', '用户名需为 3-64 位字母、数字、点、横线或下划线')
  }
  if (store.state.users.some((user) => user.username.toLowerCase() === username.toLowerCase())) {
    mockConflict('username')
  }
  if (password.length < 8) mockValidation('password', '初始密码至少 8 位')
  const rawRoleIds = Array.isArray(body.roleIds) ? body.roleIds : []
  const roleIds = [...new Set(rawRoleIds.map((item) => str(item).trim()).filter((item) => item !== ''))]
  if (roleIds.length === 0) mockValidation('roleIds', '请至少选择一个角色')
  const roles = roleIds.map((roleId) => {
    const role = store.state.roles.find((item) => item.id === roleId)
    if (!role) mockValidation('roleIds', `角色不存在：${roleId}`)
    if (role.status !== 'ACTIVE') mockBusiness(`角色已停用，无法分配：${role.name}`)
    return role
  })

  const createdAt = store.now()
  const user: UserRecord = {
    id: store.nextId('u'),
    username,
    displayName,
    email,
    userType,
    realm,
    status: 'ACTIVE',
    passwordChangeRequired: true,
    lastLoginAt: '',
    createdAt
  }
  store.state.users.unshift(user)
  for (const role of roles) {
    store.state.roleBindings.push({
      id: store.nextId('bind'),
      roleId: role.id,
      subjectType: 'USER',
      subjectId: user.id,
      subjectName: user.username,
      scopeType: 'SYSTEM',
      status: 'ACTIVE',
      createdAt
    })
  }
  return toUserVo(store, user)
}

export function resetUserPassword(store: MockStore, id: string, rawBody: unknown): ResetPasswordResult {
  const user = findUser(store, id)
  if (user.status !== 'ACTIVE') mockBusiness('已停用用户不能重置密码')
  const body = asRecord(rawBody)
  const provided = body.password === undefined || body.password === null ? '' : str(body.password)
  const generated = provided === ''
  if (!generated && provided.length < 8) mockValidation('password', '手动设置的密码至少 8 位')
  const temporaryPassword = generated ? `Nx@${store.nextId('pwd')}` : provided
  user.passwordChangeRequired = true
  const base = new Date(`${store.now().replace(' ', 'T')}Z`)
  base.setUTCDate(base.getUTCDate() + 7)
  const expiresAt = base.toISOString().replace('T', ' ').replace('.000Z', '')
  return { temporaryPassword, expiresAt, generated }
}

export function disableUser(store: MockStore, id: string): { id: string; disabled: boolean } {
  const user = findUser(store, id)
  if (user.status === 'DISABLED') mockBusiness('用户已停用')
  user.status = 'DISABLED'
  return { id: user.id, disabled: true }
}
