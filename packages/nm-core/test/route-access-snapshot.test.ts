import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AccessCodes,
  AppKeySecretHasher,
  ClientAppKeyService,
  ClientOnboardingService,
  ClientService,
  ClientTemplateService,
  ConfigSnapshotBuilder,
  ModelCatalogService,
  ProviderLifecycleService,
  ProviderModelService,
  RouteCodes,
  RouteService,
  PricingService
} from '../src/index.js'
import { createTestCore, errorCode, type TestCore } from './helpers.js'

let core: TestCore

beforeEach(async () => {
  core = await createTestCore()
})

afterEach(async () => {
  await core.cleanup()
})

const hasher = new AppKeySecretHasher('test-pepper-must-be-long-enough')
const sealTier = [{ upto: null, input: '2', output: '8', cacheRead: null, cacheWrite: null }]

async function seedRouteDeps() {
  const providers = new ProviderLifecycleService(core.db, 'admin')
  const models = new ProviderModelService(core.db, 'admin')
  const pricing = new PricingService(core.db, 'admin')
  await providers.create({ code: 'openai', name: 'OpenAI', protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1' })
  const model = await models.add('openai', {
    upstreamModelId: 'o4-mini',
    modelFamily: 'openai:o4-mini',
    contextWindow: 200000
  })
  await pricing.create({ code: 'sell-general', purpose: 'SELL', tiers: sealTier })
  return { model, providers, models, pricing }
}

describe('route lifecycle', () => {
  it('validates members and price books, publishes versions and rolls back', async () => {
    const { model, models } = await seedRouteDeps()
    const routes = new RouteService(core.db, 'admin')
    const route = await routes.create({
      code: 'general',
      name: 'General Chat',
      alias: 'general',
      strategy: 'FIXED',
      config: { members: [{ providerModelId: model.providerModelId, weight: 100 }], pricing: { sellPriceBookCode: 'sell-general' } }
    })
    expect(route).toMatchObject({ status: 'DRAFT', hasUnpublishedChanges: true })
    expect(route.routeId).toMatch(/^rte_/)

    await expect(
      routes.create({ code: 'bad', name: 'Bad', alias: 'bad', config: { members: [{ providerModelId: 'pmd_missing' }] } })
    ).rejects.toSatisfy((error) => errorCode(error) === RouteCodes.MEMBER_NOT_FOUND.code)
    await expect(
      routes.create({ code: 'general', name: 'Dup', alias: 'general2', config: { members: [{ providerModelId: model.providerModelId }] } })
    ).rejects.toSatisfy((error) => errorCode(error) === RouteCodes.CODE_EXISTS.code)
    await expect(
      routes.create({ code: 'badbook', name: 'Bad', alias: 'badbook', config: { members: [{ providerModelId: model.providerModelId }], pricing: { sellPriceBookCode: 'missing' } } })
    ).rejects.toSatisfy((error) => errorCode(error) === RouteCodes.PRICE_BOOK_INVALID.code)

    const v1 = await routes.publish('general', { summary: 'initial publish' })
    expect(v1.version).toBe(1)
    expect(v1.status).toBe('PUBLISHED')
    let current = await routes.getByCode('general')
    expect(current).toMatchObject({ status: 'ENABLED', hasUnpublishedChanges: false, currentRouteVersionId: v1.routeVersionId })

    await routes.update('general', { config: { members: [{ providerModelId: model.providerModelId, weight: 60 }, { providerModelId: model.providerModelId, weight: 40 }], strategy: 'WEIGHTED' } })
    current = await routes.getByCode('general')
    expect(current.hasUnpublishedChanges).toBe(true)
    const v2 = await routes.publish('general', { summary: 'weighted' })
    expect(v2.version).toBe(2)
    const v3 = await routes.rollback('general', 1)
    expect(v3).toMatchObject({ version: 3, basedOnVersion: 1, status: 'PUBLISHED' })
    expect((v3.snapshot.config as { members: unknown[] }).members).toHaveLength(1)

    const versions = await routes.listVersions('general')
    expect(versions.map((item) => [item.version, item.status])).toEqual([
      [1, 'ARCHIVED'],
      [2, 'ARCHIVED'],
      [3, 'PUBLISHED']
    ])
    const simulation = await routes.simulate('general')
    expect(simulation.candidates).toHaveLength(1)
    await routes.setStatus('general', 'DISABLED')
    await expect(routes.delete('general')).rejects.toSatisfy((error) => errorCode(error) === RouteCodes.IN_USE.code)

    await expect(models.setEnabled('openai', model.providerModelId, false)).rejects.toSatisfy(
      (error) => errorCode(error) === 'NEXMUX_PROVIDER.MODEL_IN_USE'
    )
  })
})

describe('access clients and app keys', () => {
  it('issues one-time secrets, rotates/revokes keys and validates config rules', async () => {
    const routes = new RouteService(core.db, 'admin')
    const { model } = await seedRouteDeps()
    const route = await routes.create({
      code: 'general',
      name: 'General',
      alias: 'general',
      config: { members: [{ providerModelId: model.providerModelId }] }
    })
    const onboarding = new ClientOnboardingService(core.db, hasher, 'admin')
    const keys = new ClientAppKeyService(core.db, hasher, 'admin')
    const clients = new ClientService(core.db, 'admin')
    const onboarded = await onboarding.onboard({ code: 'mobile-app', name: 'Mobile App' })
    expect(onboarded.appKeyPlaintext.startsWith('nmxk_')).toBe(true)
    expect(onboarded.appKey.secretHint).toBe(`****${onboarded.appKeyPlaintext.slice(-4)}`)
    expect(JSON.stringify(onboarded.client)).not.toContain(onboarded.appKeyPlaintext)
    const listedKeys = await keys.list('mobile-app')
    expect(JSON.stringify(listedKeys)).not.toContain(onboarded.appKeyPlaintext)

    const verified = await keys.verifySecret(onboarded.appKeyPlaintext)
    expect(verified.client.code).toBe('mobile-app')

    const rotated = await keys.rotate('mobile-app', onboarded.appKey.appKeyId)
    expect(rotated.appKey.secretVersion).toBe(2)
    await expect(keys.verifySecret(onboarded.appKeyPlaintext)).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.APP_KEY_NOT_FOUND.code
    )
    expect((await keys.verifySecret(rotated.plaintext)).appKey.secretVersion).toBe(2)

    await keys.revoke('mobile-app', onboarded.appKey.appKeyId)
    await expect(keys.verifySecret(rotated.plaintext)).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.APP_KEY_REVOKED.code
    )
    await expect(onboarding.onboard({ code: 'mobile-app', name: 'Dup' })).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.CLIENT_CODE_EXISTS.code
    )

    const granted = await clients.saveRouteGrants('mobile-app', [{ routeId: route.routeId, routeCode: route.code, enabled: true }])
    expect(granted.config.routeGrants).toHaveLength(1)
    await expect(
      clients.saveRouteGrants('mobile-app', [{ routeId: 'rte_missing', enabled: true }])
    ).rejects.toSatisfy((error) => errorCode(error) === AccessCodes.ROUTE_NOT_FOUND.code)

    const withQuota = await clients.saveQuotaRules('mobile-app', [
      { quotaRuleId: 'q1', name: 'daily', status: 'ENABLED', quotaType: 'PERIOD', metric: 'TOTAL_TOKEN', limitValue: 1000, cycle: 'day', mode: 'HARD' }
    ])
    expect(withQuota.config.quotaRules[0]!.limitValue).toBe(1000)
    await expect(
      clients.saveRateLimitRules('mobile-app', [
        { rateLimitRuleId: 'r1', name: 'bad', status: 'ENABLED', limitType: 'RPM', limitValue: 10, burst: 5 }
      ])
    ).rejects.toSatisfy((error) => errorCode(error) === AccessCodes.INVALID_CONFIG.code)
    await clients.setStatus('mobile-app', 'DISABLED')
    const newKey = await keys.create('mobile-app', { name: 'second' })
    await expect(keys.verifySecret(newKey.plaintext)).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.APP_KEY_REVOKED.code
    )
    await clients.delete('mobile-app')
    await expect(clients.getByCode('mobile-app')).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.CLIENT_NOT_FOUND.code
    )
  })

  it('manages templates without storing secrets', async () => {
    const templates = new ClientTemplateService(core.db, 'admin')
    const created = await templates.create({
      code: 'starter',
      name: 'Starter',
      snapshot: { gatewayType: 'openai-chat', secret: 'leak', apiKey: 'leak' }
    })
    expect(created.snapshot).toEqual({ gatewayType: 'openai-chat' })
    expect((await templates.list())).toHaveLength(1)
    await expect(templates.create({ code: 'starter', name: 'Dup' })).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.TEMPLATE_CODE_EXISTS.code
    )
    await templates.delete('starter')
    await expect(templates.getByCode('starter')).rejects.toSatisfy(
      (error) => errorCode(error) === AccessCodes.TEMPLATE_NOT_FOUND.code
    )
  })
})

describe('model catalog and config snapshot', () => {
  it('aggregates catalog by model_family and builds deterministic secret-free snapshot hashes', async () => {
    const { model } = await seedRouteDeps()
    const providers = new ProviderLifecycleService(core.db, 'admin')
    const models = new ProviderModelService(core.db, 'admin')
    await providers.create({ code: 'azure', name: 'Azure', protocol: 'openai-chat', baseUrl: 'https://azure.example.com/v1' })
    await models.add('azure', { upstreamModelId: 'o4-mini', modelFamily: 'openai:o4-mini', contextWindow: 200000 })
    const catalog = new ModelCatalogService(core.db)
    const entry = await catalog.getByFamily('openai:o4-mini')
    expect(entry).not.toBeNull()
    expect(entry!.providerCount).toBe(2)
    expect(entry!.enabledCount).toBe(2)
    expect(entry!.maxContextWindow).toBe(200000)

    const routes = new RouteService(core.db, 'admin')
    await routes.create({
      code: 'general',
      name: 'General',
      alias: 'general',
      config: { members: [{ providerModelId: model.providerModelId }] }
    })
    await routes.publish('general')
    const onboarding = new ClientOnboardingService(core.db, hasher, 'admin')
    const issued = await onboarding.onboard({ code: 'mobile-app', name: 'Mobile App' })
    const snapshotBuilder = new ConfigSnapshotBuilder(core.db)
    const first = await snapshotBuilder.build()
    const second = await snapshotBuilder.build()
    expect(first.snapshotHash).toMatch(/^[0-9a-f]{64}$/)
    expect(second.snapshotHash).toBe(first.snapshotHash)
    expect(first.modelAliases).toEqual({ general: expect.any(String) })
    const serialized = JSON.stringify(first)
    expect(serialized).not.toContain(issued.appKeyPlaintext)
    expect(serialized).not.toContain('secretCipher')
    expect(serialized).toContain('secretHash')

    await providers.update('openai', { name: 'OpenAI Updated' })
    const third = await snapshotBuilder.build()
    expect(third.snapshotHash).not.toBe(first.snapshotHash)
  })
})
