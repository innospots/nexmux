export type RoleStatus = 'ACTIVE' | 'DISABLED'

export interface RoleRecord {
  id: string
  code: string
  name: string
  description: string
  tenantId: string
  status: RoleStatus
  system: boolean
  memberCount: number
}

export interface RoleListResult {
  items: RoleRecord[]
  total: number
  page: number
  pageSize: number
}

export interface RoleGrantRecord {
  resourceKey: string
  constraintDefinition?: string
}

export interface RoleBindingRecord {
  id: string
  roleId: string
  subjectType: 'USER' | 'GROUP'
  subjectId: string
  subjectName: string
  scopeType: 'SYSTEM' | 'TENANT'
  status: 'ACTIVE' | 'DISABLED'
  createdAt: string
}

export interface RoleBindingsResult {
  items: RoleBindingRecord[]
  total: number
}

export type UserStatus = 'ACTIVE' | 'DISABLED'

export interface UserRecord {
  id: string
  username: string
  displayName: string
  email: string
  userType: string
  realm: string
  status: UserStatus
  passwordChangeRequired: boolean
  lastLoginAt: string
  createdAt: string
}

export interface UserRoleSummary {
  id: string
  code: string
  name: string
}

export interface UserVo extends UserRecord {
  roleIds: string[]
  roleNames: string
  roles: UserRoleSummary[]
}

export interface UserListResult {
  items: UserVo[]
  total: number
  page: number
  pageSize: number
}

export interface UserRoleOption {
  label: string
  value: string
  disabled?: boolean
}

export interface ResetPasswordResult {
  temporaryPassword: string
  expiresAt: string
  generated: boolean
}

export interface CatalogGrantItem {
  resourceKey: string
  displayName: string
}

export interface CatalogGrantGroup {
  group: string
  displayName: string
  resourceKey?: string
  items?: CatalogGrantItem[]
}

export interface CatalogNode {
  resourceKey: string
  resourceType: 'MODULE' | 'MENU'
  displayName: string
  children?: CatalogNode[]
  grants?: {
    viewGroups?: CatalogGrantGroup[]
    operationGroups?: CatalogGrantGroup[]
  }
}
