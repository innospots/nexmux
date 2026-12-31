import type { ProfileVo } from '../../profile/domain/vo/profile.vo.js'

/** Deterministic personal profile seed data. */
export function createProfileFixture(): ProfileVo {
  return {
    username: 'admin',
    nickname: '管理员',
    email: 'admin@nexmux.local'
  }
}
