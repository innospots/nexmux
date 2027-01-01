import { ValidationError, type AuthorizationContext } from '@comlino/base'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import type { ServiceSettingsVo } from '../domain/vo/settings.vo.js'
import { toServiceSettingsVo, toServiceSettingPatch } from '../mapper/settings.mapper.js'

const APPEARANCE_KEY = 'nexmux.appearance'

/** Thin adapter over the framework Settings service for Nexmux service settings. */
export class NexmuxSettingsService {
  constructor(private readonly runtime: ConsoleRuntime) {}

  async readServiceSettings(): Promise<ServiceSettingsVo> {
    return toServiceSettingsVo(await this.runtime.settings.list())
  }

  async updateServiceSettings(rawBody: unknown, actor: AuthorizationContext): Promise<ServiceSettingsVo> {
    const patch = toServiceSettingPatch(rawBody)
    for (const entry of patch) {
      await this.runtime.settings.set({ key: entry.key, scopeKey: 'app', value: entry.value, actor })
    }
    if (patch.length > 0) this.runtime.invalidateSnapshot()
    return this.readServiceSettings()
  }

  async readAppearance(): Promise<unknown> {
    return this.runtime.settings.get(APPEARANCE_KEY)
  }

  async updateAppearance(rawBody: unknown, actor: AuthorizationContext): Promise<unknown> {
    if (rawBody === null || typeof rawBody !== 'object') {
      throw new ValidationError([{ field: 'body', code: 'INVALID', message: 'appearance settings must be a JSON object' }])
    }
    await this.runtime.settings.set({ key: APPEARANCE_KEY, scopeKey: 'app', value: rawBody, actor })
    this.runtime.invalidateSnapshot()
    return this.runtime.settings.get(APPEARANCE_KEY)
  }
}
