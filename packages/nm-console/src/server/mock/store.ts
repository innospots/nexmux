import type { AuditRecord, LoginLogRecord } from '../audit/domain/vo/audit.vo.js'
import type { ClientRecord, ClientTemplateRecord } from '../access/domain/vo/access.vo.js'
import type { CallLogRecord, CostRecord } from '../ops/domain/vo/ops.vo.js'
import type { ModelRecord } from '../model/domain/vo/model.vo.js'
import type { ProviderRecord, PullModelRowVo } from '../provider/domain/vo/provider.vo.js'
import type { RouteDecisionVo, RouteGroupRecord, RouteGroupTemplateVo, RouteMetricSeed } from '../route/domain/vo/route-group.vo.js'
import type { RouteRecord, RouteVersionVo } from '../route/domain/vo/route.vo.js'
import type { ServiceSettingsVo } from '../settings/domain/vo/settings.vo.js'
import type { CatalogNode, RoleBindingRecord, RoleGrantRecord, RoleRecord, UserRecord } from '../iam/domain/vo/iam.vo.js'
import type { ProfileVo } from '../profile/domain/vo/profile.vo.js'
import type {
  AvailabilityResult,
  ClientUsageRow,
  ModelUsageRow,
  ProviderUsageRow,
  SessionUsageSeed
} from '../stats/domain/vo/stats.vo.js'
import { createAccessFixtures } from './fixtures/access.fixture.js'
import { createAppearanceFixture } from './fixtures/appearance.fixture.js'
import { createAuditFixtures } from './fixtures/audits.fixture.js'
import { createLoginLogFixtures } from './fixtures/login-logs.fixture.js'
import { createRoleFixtures } from './fixtures/roles.fixture.js'
import { createUserFixtures } from './fixtures/users.fixture.js'
import {
  createResourceCatalogFixture,
  createRoleBindingsFixture,
  createRoleGrantsFixture
} from './fixtures/role-access.fixture.js'
import { createProfileFixture } from './fixtures/profile.fixture.js'
import { createCallLogFixtures, createCostFixtures } from './fixtures/ops.fixture.js'
import { createSessionUsageFixture } from './fixtures/stats.fixture.js'
import { createModelFixtures } from './fixtures/models.fixture.js'
import { createProviderFixtures } from './fixtures/providers.fixture.js'
import { createRouteFixtures } from './fixtures/routes.fixture.js'
import { createRouteGroupsFixture } from './fixtures/route-groups.fixture.js'
import { createSettingsFixture } from './fixtures/settings.fixture.js'
import {
  createAvailabilityFixture,
  createClientUsageFixture,
  createModelUsageFixture,
  createProviderUsageFixture
} from './fixtures/stats.fixture.js'

export interface MockUsageState<T> {
  items: T[]
  total: number
  summary: { standard: string; billed: string; cost: string }
}

export interface ProviderModelCacheEntry {
  items: PullModelRowVo[]
  fetchedAt: string
  expiresAt: string
  expiresAtMs: number
  ttlSeconds: number
}

/** All in-memory mock state. Restored to fixtures on process restart / reset(). */
export interface MockState {
  providers: ProviderRecord[]
  /** Per-provider upstream model catalog cache (prototype: in-memory, TTL 5 min). */
  providerModelCache: Record<string, ProviderModelCacheEntry>
  models: ModelRecord[]
  routes: RouteRecord[]
  routeVersions: Record<string, RouteVersionVo[]>
  routeGroups: RouteGroupRecord[]
  routeGroupTemplates: RouteGroupTemplateVo[]
  routeDecisions: RouteDecisionVo[]
  routeMetrics: RouteMetricSeed[]
  clients: ClientRecord[]
  templates: ClientTemplateRecord[]
  callLogs: CallLogRecord[]
  costs: CostRecord[]
  audits: AuditRecord[]
  loginLogs: LoginLogRecord[]
  roles: RoleRecord[]
  users: UserRecord[]
  roleGrants: Record<string, RoleGrantRecord[]>
  roleBindings: RoleBindingRecord[]
  resourceCatalog: CatalogNode[]
  profile: ProfileVo
  settings: ServiceSettingsVo
  appearance: unknown
  modelUsage: MockUsageState<ModelUsageRow>
  providerUsage: MockUsageState<ProviderUsageRow>
  sessionUsage: SessionUsageSeed[]
  clientUsage: MockUsageState<ClientUsageRow>
  availability: AvailabilityResult
}

/** Deterministic initial state factory. */
export function createInitialMockState(): MockState {
  const access = createAccessFixtures()
  const routeSeed = createRouteFixtures()
  const routeGroupSeed = createRouteGroupsFixture()
  return {
    providers: createProviderFixtures(),
    providerModelCache: {},
    models: createModelFixtures(),
    routes: routeSeed.routes,
    routeVersions: routeSeed.versions,
    routeGroups: routeGroupSeed.groups,
    routeGroupTemplates: routeGroupSeed.templates,
    routeDecisions: routeGroupSeed.decisions,
    routeMetrics: routeGroupSeed.routeMetrics,
    clients: access.clients,
    templates: access.templates,
    callLogs: createCallLogFixtures(),
    costs: createCostFixtures(),
    audits: createAuditFixtures(),
    loginLogs: createLoginLogFixtures(),
    roles: createRoleFixtures(),
    users: createUserFixtures(),
    roleGrants: createRoleGrantsFixture(),
    roleBindings: createRoleBindingsFixture(),
    resourceCatalog: createResourceCatalogFixture(),
    profile: createProfileFixture(),
    settings: createSettingsFixture(),
    appearance: createAppearanceFixture(),
    modelUsage: createModelUsageFixture(),
    providerUsage: createProviderUsageFixture(),
    sessionUsage: createSessionUsageFixture(),
    clientUsage: createClientUsageFixture(),
    availability: createAvailabilityFixture()
  }
}

/**
 * In-memory mock store: deterministic seeds, serial IDs and a fixed clock.
 *
 * No timers, sockets or files are created; `dispose()` simply clears the state
 * reference so an unloaded Cordis component leaves nothing behind.
 */
export class MockStore {
  state: MockState
  private sequence = 0
  private clock = 0
  private disposed = false

  constructor() {
    this.state = structuredClone(createInitialMockState())
  }

  nextId(prefix: string): string {
    if (this.disposed) throw new Error('Mock store has been disposed')
    this.sequence += 1
    return `${prefix}-${String(this.sequence).padStart(4, '0')}`
  }

  now(): string {
    this.clock += 1
    const minute = 30 + (this.clock % 25)
    const second = (this.clock * 7) % 60
    const hour = 10 + Math.floor(this.clock / 25)
    return `2026-12-28 ${String(Math.min(23, hour)).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`
  }

  nowIso(): string {
    return this.now().replace(' ', 'T')
  }

  assertOpen(): void {
    if (this.disposed) throw new Error('Mock store has been disposed')
  }

  reset(): void {
    this.assertOpen()
    this.state = structuredClone(createInitialMockState())
    this.sequence = 0
    this.clock = 0
  }

  dispose(): void {
    this.disposed = true
    this.state = {
      ...this.state,
      callLogs: [],
      costs: [],
      audits: []
    }
  }
}

export function createMockStore(): MockStore {
  return new MockStore()
}
