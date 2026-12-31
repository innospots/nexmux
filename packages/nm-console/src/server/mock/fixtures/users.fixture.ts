import type { UserRecord } from '../../iam/domain/vo/iam.vo.js'

/** Deterministic user management seed data. */
export function createUserFixtures(): UserRecord[] {
  return [
    {
      id: 'u-admin',
      username: 'admin',
      displayName: '平台管理员',
      email: 'admin@nexmux.local',
      userType: 'opt',
      realm: '',
      status: 'ACTIVE',
      passwordChangeRequired: false,
      lastLoginAt: '2026-12-30 09:12:00',
      createdAt: '2026-12-01 09:00:00'
    },
    {
      id: 'u-ops',
      username: 'ops',
      displayName: '平台运维',
      email: 'ops@nexmux.local',
      userType: 'opt',
      realm: '',
      status: 'ACTIVE',
      passwordChangeRequired: false,
      lastLoginAt: '2026-12-29 18:40:00',
      createdAt: '2026-12-05 10:20:00'
    },
    {
      id: 'u-analyst',
      username: 'analyst',
      displayName: '合规分析员',
      email: 'analyst@nexmux.local',
      userType: 'opt',
      realm: '',
      status: 'ACTIVE',
      passwordChangeRequired: true,
      lastLoginAt: '',
      createdAt: '2026-12-08 14:10:00'
    },
    {
      id: 'u-gateway',
      username: 'gateway-ops',
      displayName: '网关运营',
      email: 'gateway-ops@nexmux.local',
      userType: 'opt',
      realm: '',
      status: 'ACTIVE',
      passwordChangeRequired: false,
      lastLoginAt: '2026-12-28 11:05:00',
      createdAt: '2026-12-10 09:45:00'
    },
    {
      id: 'u-model',
      username: 'model-keeper',
      displayName: '模型维护员',
      email: 'model-keeper@nexmux.local',
      userType: 'opt',
      realm: '',
      status: 'ACTIVE',
      passwordChangeRequired: true,
      lastLoginAt: '',
      createdAt: '2026-12-12 15:05:00'
    },
    {
      id: 'u-viewer',
      username: 'viewer',
      displayName: '只读访客',
      email: 'viewer@nexmux.local',
      userType: 'opt',
      realm: '',
      status: 'DISABLED',
      passwordChangeRequired: false,
      lastLoginAt: '2026-12-20 08:30:00',
      createdAt: '2026-12-15 08:20:00'
    }
  ]
}
