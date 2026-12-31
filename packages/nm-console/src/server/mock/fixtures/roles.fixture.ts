import type { RoleRecord } from '../../iam/domain/vo/iam.vo.js'

/** Deterministic role management seed data. */
export function createRoleFixtures(): RoleRecord[] {
  return [
    { id: 'role-super-admin', code: 'super-admin', name: '超级管理员', description: '拥有平台全部权限', tenantId: '', status: 'ACTIVE', system: true, memberCount: 1 },
    { id: 'role-platform-ops', code: 'platform-ops', name: '平台运维', description: '管理供应商、路由与网关配置', tenantId: '', status: 'ACTIVE', system: false, memberCount: 2 },
    { id: 'role-auditor', code: 'auditor', name: '审计员', description: '查看调用日志、用量与审计记录', tenantId: '', status: 'ACTIVE', system: false, memberCount: 0 },
    { id: 'role-gateway-operator', code: 'gateway-operator', name: '网关运营', description: '管理网关入口与 AppKey 绑定', tenantId: '', status: 'ACTIVE', system: false, memberCount: 1 },
    { id: 'role-model-maintainer', code: 'model-maintainer', name: '模型维护员', description: '维护供应商模型与定价', tenantId: '', status: 'ACTIVE', system: false, memberCount: 0 },
    { id: 'role-viewer', code: 'viewer', name: '只读访客', description: '只读查看控制台页面', tenantId: '', status: 'DISABLED', system: false, memberCount: 0 }
  ]
}
