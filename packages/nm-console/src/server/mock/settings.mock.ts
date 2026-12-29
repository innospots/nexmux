import type { ServiceSettingsVo } from '../settings/domain/vo/settings.vo.js'
import { applySettingsUpdate } from '../settings/mapper/settings.mapper.js'
import type { MockStore } from './store.js'

export function readServiceSettings(store: MockStore): ServiceSettingsVo {
  return store.state.settings
}

export function updateServiceSettings(store: MockStore, rawBody: unknown): ServiceSettingsVo {
  return applySettingsUpdate(store, rawBody)
}

/** Read the Pactor appearance & navigation document (stored verbatim). */
export function readAppearanceSettings(store: MockStore): unknown {
  return store.state.appearance
}

/** Replace the Pactor appearance & navigation document (stored verbatim). */
export function updateAppearanceSettings(store: MockStore, rawBody: unknown): unknown {
  store.assertOpen()
  store.state.appearance = rawBody === undefined || rawBody === null ? store.state.appearance : rawBody
  return store.state.appearance
}
