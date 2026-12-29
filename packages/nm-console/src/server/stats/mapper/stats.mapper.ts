import type {
  AvailabilityResult,
  ClientUsageRow,
  DashboardData,
  ModelUsageRow,
  ProviderUsageRow,
  UsageResult
} from '../domain/vo/stats.vo.js'
import type { MockStore } from '../../mock/store.js'

export function readDashboard(store: MockStore): DashboardData {
  return store.state.dashboard
}

export function readModelUsage(store: MockStore): UsageResult<ModelUsageRow> {
  return store.state.modelUsage
}

export function readProviderUsage(store: MockStore): UsageResult<ProviderUsageRow> {
  return store.state.providerUsage
}

export function readClientUsage(store: MockStore): UsageResult<ClientUsageRow> {
  return store.state.clientUsage
}

export function readAvailability(store: MockStore): AvailabilityResult {
  return store.state.availability
}
