import type { ContributionRegistrar } from '@comlino/core/runtime'
import { NEXMUX_RESOURCES } from './resources.js'
import { NEXMUX_SETTINGS } from './settings/domain/constant/nexmux-settings.js'

/** Pure start-phase contributions: resources, settings and server messages. */
export function contribute(registrar: ContributionRegistrar): void {
  registrar.resources(NEXMUX_RESOURCES)
  registrar.settings(NEXMUX_SETTINGS)
  registrar.messages('nexmux.console', './resources/i18n')
}
