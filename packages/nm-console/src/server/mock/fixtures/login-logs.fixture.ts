import type { LoginLogRecord } from '../../audit/domain/vo/audit.vo.js'

/** Deterministic user login audit seed data. */
export function createLoginLogFixtures(): LoginLogRecord[] {
  return [
    { id: 'login-001', occurredAt: '2026-12-31 09:12:40', userId: 'u-admin', username: 'admin', code: 'SUCCESS', ip: '10.0.12.8', success: true },
    { id: 'login-002', occurredAt: '2026-12-31 08:55:03', userId: 'u-ops', username: 'ops', code: 'SUCCESS', ip: '10.0.12.21', success: true },
    { id: 'login-003', occurredAt: '2026-12-30 18:40:17', userId: 'u-guest', username: 'guest', code: 'INVALID_PASSWORD', ip: '10.0.18.44', success: false },
    { id: 'login-004', occurredAt: '2026-12-30 17:12:55', userId: 'u-analyst', username: 'analyst', code: 'SUCCESS', ip: '10.0.14.9', success: true },
    { id: 'login-005', occurredAt: '2026-12-30 11:03:28', userId: 'u-ops', username: 'ops', code: 'PASSWORD_EXPIRED', ip: '10.0.12.21', success: false },
    { id: 'login-006', occurredAt: '2026-12-29 16:22:31', userId: 'u-admin', username: 'admin', code: 'SUCCESS', ip: '10.0.12.8', success: true },
    { id: 'login-007', occurredAt: '2026-12-29 14:08:09', userId: 'u-viewer', username: 'viewer', code: 'ACCOUNT_DISABLED', ip: '10.0.19.77', success: false },
    { id: 'login-008', occurredAt: '2026-12-28 09:31:02', userId: 'u-analyst', username: 'analyst', code: 'SUCCESS', ip: '10.0.14.9', success: true },
    { id: 'login-009', occurredAt: '2026-12-27 19:47:50', userId: 'u-ops', username: 'ops', code: 'SUCCESS', ip: '10.0.12.21', success: true },
    { id: 'login-010', occurredAt: '2026-12-26 10:15:36', userId: 'u-admin', username: 'admin', code: 'LOGOUT', ip: '10.0.12.8', success: true }
  ]
}
