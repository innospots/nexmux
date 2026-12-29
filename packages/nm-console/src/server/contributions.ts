import type { ContributionRegistrar } from '@comlino/core/runtime'
import { NEXMUX_RESOURCES } from './resources.js'

/** Pure start-phase contributions: resources and server messages only. */
export function contribute(registrar: ContributionRegistrar): void {
  registrar.resources(NEXMUX_RESOURCES)
  registrar.messages('nexmux.console', './resources/i18n')
}
