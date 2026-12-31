import type { CatalogNode, RoleBindingRecord, RoleGrantRecord } from '../../iam/domain/vo/iam.vo.js'

/** Deterministic resource catalog used by role permission assignment. */
export function createResourceCatalogFixture(): CatalogNode[] {
  return [
    {
      resourceKey: 'module:provider',
      resourceType: 'MODULE',
      displayName: '供应商',
      children: [
        { resourceKey: 'menu:providers', resourceType: 'MENU', displayName: '供应商列表' },
        { resourceKey: 'menu:models', resourceType: 'MENU', displayName: '模型列表' }
      ],
      grants: {
        viewGroups: [{ group: 'view', displayName: '查看供应商', resourceKey: 'nexmux.console.provider:view' }],
        operationGroups: [
          {
            group: 'operation',
            displayName: '供应商操作',
            items: [{ resourceKey: 'nexmux.console.provider:manage', displayName: '管理供应商' }]
          }
        ]
      }
    },
    {
      resourceKey: 'module:model',
      resourceType: 'MODULE',
      displayName: '模型',
      children: [{ resourceKey: 'menu:model-list', resourceType: 'MENU', displayName: '模型列表' }],
      grants: {
        viewGroups: [{ group: 'view', displayName: '查看模型', resourceKey: 'nexmux.console.model:view' }],
        operationGroups: [
          {
            group: 'operation',
            displayName: '模型操作',
            items: [{ resourceKey: 'nexmux.console.model:manage', displayName: '管理模型' }]
          }
        ]
      }
    },
    {
      resourceKey: 'module:route',
      resourceType: 'MODULE',
      displayName: '路由',
      children: [{ resourceKey: 'menu:routes', resourceType: 'MENU', displayName: '路由列表' }],
      grants: {
        viewGroups: [{ group: 'view', displayName: '查看路由', resourceKey: 'nexmux.console.route:view' }],
        operationGroups: [
          {
            group: 'operation',
            displayName: '路由操作',
            items: [
              { resourceKey: 'nexmux.console.route:manage', displayName: '管理路由' },
              { resourceKey: 'nexmux.console.route:publish', displayName: '发布路由' }
            ]
          }
        ]
      }
    },
    {
      resourceKey: 'module:client',
      resourceType: 'MODULE',
      displayName: '网关客户端',
      children: [{ resourceKey: 'menu:gateways', resourceType: 'MENU', displayName: '网关列表' }],
      grants: {
        viewGroups: [{ group: 'view', displayName: '查看客户端', resourceKey: 'nexmux.console.client:view' }],
        operationGroups: [
          {
            group: 'operation',
            displayName: '客户端操作',
            items: [
              { resourceKey: 'nexmux.console.client:manage', displayName: '管理客户端' },
              { resourceKey: 'nexmux.console.client:rotate-secret', displayName: '轮换客户端密钥' }
            ]
          }
        ]
      }
    },
    {
      resourceKey: 'module:ops',
      resourceType: 'MODULE',
      displayName: '日志与用量',
      children: [{ resourceKey: 'menu:call-logs', resourceType: 'MENU', displayName: '调用日志' }],
      grants: {
        viewGroups: [{ group: 'view', displayName: '查看运行数据', resourceKey: 'nexmux.console.ops:view' }]
      }
    },
    {
      resourceKey: 'module:debug',
      resourceType: 'MODULE',
      displayName: '调试台',
      children: [{ resourceKey: 'menu:debug', resourceType: 'MENU', displayName: '调试调用' }],
      grants: {
        operationGroups: [
          {
            group: 'operation',
            displayName: '调试操作',
            items: [{ resourceKey: 'nexmux.console.debug:invoke', displayName: '发起调试调用' }]
          }
        ]
      }
    },
    {
      resourceKey: 'module:settings',
      resourceType: 'MODULE',
      displayName: '服务设置',
      children: [{ resourceKey: 'menu:service-settings', resourceType: 'MENU', displayName: '服务设置' }],
      grants: {
        operationGroups: [
          {
            group: 'operation',
            displayName: '设置操作',
            items: [{ resourceKey: 'nexmux.console.settings:manage', displayName: '管理服务设置' }]
          }
        ]
      }
    },
    {
      resourceKey: 'module:audit',
      resourceType: 'MODULE',
      displayName: '审计',
      children: [{ resourceKey: 'menu:audit', resourceType: 'MENU', displayName: '访问日志' }],
      grants: {
        viewGroups: [{ group: 'view', displayName: '查看审计日志', resourceKey: 'nexmux.console.audit:view' }]
      }
    }
  ]
}

const grant = (resourceKey: string): RoleGrantRecord => ({ resourceKey })

/** Deterministic role grants per role. */
export function createRoleGrantsFixture(): Record<string, RoleGrantRecord[]> {
  return {
    'role-super-admin': [
      grant('nexmux.console.provider:view'),
      grant('nexmux.console.provider:manage'),
      grant('nexmux.console.model:view'),
      grant('nexmux.console.model:manage'),
      grant('nexmux.console.route:view'),
      grant('nexmux.console.route:manage'),
      grant('nexmux.console.route:publish'),
      grant('nexmux.console.client:view'),
      grant('nexmux.console.client:manage'),
      grant('nexmux.console.client:rotate-secret'),
      grant('nexmux.console.ops:view'),
      grant('nexmux.console.debug:invoke'),
      grant('nexmux.console.settings:manage'),
      grant('nexmux.console.audit:view')
    ],
    'role-platform-ops': [
      grant('nexmux.console.provider:view'),
      grant('nexmux.console.provider:manage'),
      grant('nexmux.console.model:view'),
      grant('nexmux.console.model:manage'),
      grant('nexmux.console.route:view'),
      grant('nexmux.console.route:manage'),
      grant('nexmux.console.route:publish'),
      grant('nexmux.console.ops:view'),
      grant('nexmux.console.settings:manage')
    ],
    'role-auditor': [
      grant('nexmux.console.provider:view'),
      grant('nexmux.console.model:view'),
      grant('nexmux.console.route:view'),
      grant('nexmux.console.client:view'),
      grant('nexmux.console.ops:view'),
      grant('nexmux.console.audit:view')
    ],
    'role-gateway-operator': [
      grant('nexmux.console.client:view'),
      grant('nexmux.console.client:manage'),
      grant('nexmux.console.client:rotate-secret'),
      grant('nexmux.console.route:view'),
      grant('nexmux.console.ops:view')
    ],
    'role-model-maintainer': [
      grant('nexmux.console.provider:view'),
      grant('nexmux.console.provider:manage'),
      grant('nexmux.console.model:view'),
      grant('nexmux.console.model:manage')
    ],
    'role-viewer': [grant('nexmux.console.ops:view')]
  }
}

/** Deterministic role membership bindings. */
export function createRoleBindingsFixture(): RoleBindingRecord[] {
  return [
    { id: 'bind-001', roleId: 'role-super-admin', subjectType: 'USER', subjectId: 'u-admin', subjectName: 'admin', scopeType: 'SYSTEM', status: 'ACTIVE', createdAt: '2026-12-01 09:00:00' },
    { id: 'bind-002', roleId: 'role-platform-ops', subjectType: 'USER', subjectId: 'u-ops', subjectName: 'ops', scopeType: 'SYSTEM', status: 'ACTIVE', createdAt: '2026-12-05 10:20:00' },
    { id: 'bind-003', roleId: 'role-platform-ops', subjectType: 'GROUP', subjectId: 'team-sre', subjectName: 'SRE 团队', scopeType: 'SYSTEM', status: 'ACTIVE', createdAt: '2026-12-06 11:30:00' },
    { id: 'bind-004', roleId: 'role-auditor', subjectType: 'USER', subjectId: 'u-analyst', subjectName: 'analyst', scopeType: 'SYSTEM', status: 'ACTIVE', createdAt: '2026-12-08 14:10:00' },
    { id: 'bind-005', roleId: 'role-gateway-operator', subjectType: 'USER', subjectId: 'u-gateway', subjectName: 'gateway-ops', scopeType: 'SYSTEM', status: 'ACTIVE', createdAt: '2026-12-10 09:45:00' },
    { id: 'bind-006', roleId: 'role-model-maintainer', subjectType: 'USER', subjectId: 'u-model', subjectName: 'model-keeper', scopeType: 'SYSTEM', status: 'ACTIVE', createdAt: '2026-12-12 15:05:00' },
    { id: 'bind-007', roleId: 'role-viewer', subjectType: 'USER', subjectId: 'u-viewer', subjectName: 'viewer', scopeType: 'SYSTEM', status: 'DISABLED', createdAt: '2026-12-15 08:20:00' },
    { id: 'bind-008', roleId: 'role-auditor', subjectType: 'GROUP', subjectId: 'team-compliance', subjectName: '合规团队', scopeType: 'TENANT', status: 'ACTIVE', createdAt: '2026-12-18 16:40:00' }
  ]
}
