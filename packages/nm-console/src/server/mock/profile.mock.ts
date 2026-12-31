import type { PasswordChangeResultVo, ProfileVo } from '../profile/domain/vo/profile.vo.js'
import { asRecord, str } from '../shared/query.js'
import { mockValidation } from './mock-helpers.js'
import type { MockStore } from './store.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function readProfile(store: MockStore): ProfileVo {
  return store.state.profile
}

export function updateProfile(store: MockStore, rawBody: unknown): ProfileVo {
  const body = asRecord(rawBody)
  const nickname = str(body.nickname).trim()
  const email = str(body.email).trim()
  if (nickname === '') mockValidation('nickname', '请输入昵称')
  if (nickname.length > 32) mockValidation('nickname', '昵称长度不能超过 32 个字符')
  if (email === '') mockValidation('email', '请输入邮箱')
  if (!EMAIL_PATTERN.test(email)) mockValidation('email', '邮箱格式不正确')
  store.state.profile = { ...store.state.profile, nickname, email }
  return store.state.profile
}

export function updateProfilePassword(store: MockStore, rawBody: unknown): PasswordChangeResultVo {
  const body = asRecord(rawBody)
  const currentPassword = str(body.currentPassword)
  const newPassword = str(body.newPassword)
  if (currentPassword === '') mockValidation('currentPassword', '请输入当前密码')
  if (newPassword === '') mockValidation('newPassword', '请输入新密码')
  if (newPassword.length < 8) mockValidation('newPassword', '新密码长度至少 8 位')
  if (newPassword === currentPassword) mockValidation('newPassword', '新密码不能与当前密码相同')
  return { changed: true, changedAt: store.now() }
}
