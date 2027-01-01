import type { ContributionRegistrar } from '@comlino/core/runtime'
import { NEXMUX_ENTITIES } from './entities.js'

/**
 * Start-phase declarations owned by nexmux.core.
 * Pure registration only: no database handles, timers or HTTP side effects.
 */
export function contribute(registrar: ContributionRegistrar): void {
  registrar.entities([...NEXMUX_ENTITIES])
  registrar.migrations('./migrations')
}
