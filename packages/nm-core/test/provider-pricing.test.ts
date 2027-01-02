import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CredentialCipher,
  ProviderCodes,
  ProviderCredentialService,
  ProviderLifecycleService,
  ProviderModelService,
  ProviderQueryService,
  PricingCodes,
  PricingService,
  calculateCreditCharge,
  calculatePrice
} from '../src/index.js'
import { createTestCore, errorCode, type TestCore } from './helpers.js'

let core: TestCore

beforeEach(async () => {
  core = await createTestCore()
})

afterEach(async () => {
  await core.cleanup()
})

const cipher = new CredentialCipher(Buffer.alloc(32, 7))

describe('provider lifecycle and queries', () => {
  it('creates, validates, filters, toggles and blocks deleting providers in use', async () => {
    const lifecycle = new ProviderLifecycleService(core.db, 'admin')
    const query = new ProviderQueryService(core.db, 'admin')
    const created = await lifecycle.create({
      code: 'openai',
      name: 'OpenAI',
      protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1'
    })
    expect(created).toMatchObject({ code: 'openai', status: 'ENABLED', keyStatus: 'pending', available: false })
    expect(created.providerId).toMatch(/^prv_[0-9a-z]{12}$/)

    await expect(
      lifecycle.create({ code: 'openai', name: 'Dup', protocol: 'openai-chat', baseUrl: 'https://x.test/v1' })
    ).rejects.toSatisfy((error) => errorCode(error) === ProviderCodes.CODE_EXISTS.code)
    await expect(
      lifecycle.create({ code: 'bad', name: 'Bad', protocol: 'openai-chat', baseUrl: 'ftp://upstream' })
    ).rejects.toSatisfy((error) => errorCode(error) === ProviderCodes.INVALID_URL.code)

    await lifecycle.create({
      code: 'deepseek',
      name: 'DeepSeek',
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com/v1',
      category: 'cloud'
    })
    const list = await query.list({ keyword: 'deep', status: 'pending' })
    expect(list.total).toBe(1)
    expect(list.items[0]!.code).toBe('deepseek')
    expect((await query.getDetail('openai')).models).toEqual([])

    const disabled = await lifecycle.setStatus('openai', 'DISABLED')
    expect(disabled.status).toBe('DISABLED')
    const enabled = await lifecycle.setStatus('openai', 'ENABLED')
    expect(enabled.status).toBe('ENABLED')

    await expect(lifecycle.delete('missing')).rejects.toSatisfy(
      (error) => errorCode(error) === ProviderCodes.NOT_FOUND.code
    )
    await lifecycle.delete('deepseek')
    await expect(query.getByCode('deepseek')).rejects.toSatisfy(
      (error) => errorCode(error) === ProviderCodes.NOT_FOUND.code
    )
  })

  it('stores encrypted credentials, returns masked views and marks provider available', async () => {
    const lifecycle = new ProviderLifecycleService(core.db, 'admin')
    const credentials = new ProviderCredentialService(core.db, cipher, 'admin')
    const query = new ProviderQueryService(core.db, 'admin')
    await lifecycle.create({
      code: 'openai',
      name: 'OpenAI',
      protocol: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1'
    })
    const added = await credentials.add('openai', { secret: 'sk-secret-value-abcd', name: 'main' })
    expect(added.secretHint).toBe('****abcd')
    expect(JSON.stringify(added)).not.toContain('sk-secret')
    expect(await credentials.resolveSecret(added.credentialId)).toBe('sk-secret-value-abcd')
    const provider = await query.getByCode('openai')
    expect(provider).toMatchObject({ keyStatus: 'configured', available: true })

    const stored = await core.orm.em.fork().getConnection().execute('select secret_cipher from nm_provider_credential')
    const cipherText = String((stored[0] as { secret_cipher?: string }).secret_cipher)
    expect(cipherText).not.toContain('sk-secret')
    expect(cipherText.startsWith('v1:')).toBe(true)

    await credentials.setStatus(added.credentialId, 'DISABLED')
    expect((await query.getByCode('openai')).available).toBe(false)
    await expect(credentials.resolveSecret(added.credentialId)).rejects.toThrow()
    await credentials.remove(added.credentialId)
    expect((await query.getByCode('openai')).keyStatus).toBe('pending')
  })
})

describe('provider models and pricing', () => {
  it('validates cost price books, duplicate upstream models and route references', async () => {
    const lifecycle = new ProviderLifecycleService(core.db, 'admin')
    const pricing = new PricingService(core.db, 'admin')
    const models = new ProviderModelService(core.db, 'admin')
    await lifecycle.create({ code: 'openai', name: 'OpenAI', protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1' })
    const tier = [{ upto: null, input: '2.5', output: '10', cacheRead: '1.25', cacheWrite: null }]

    await expect(
      models.add('openai', { upstreamModelId: 'gpt-4o', modelFamily: 'openai:gpt-4o', costPriceBookCode: 'missing' })
    ).rejects.toSatisfy((error) => errorCode(error) === ProviderCodes.INVALID_CONFIG.code)

    await pricing.create({ code: 'cost-gpt-4o', purpose: 'COST', tiers: tier })
    const added = await models.add('openai', {
      upstreamModelId: 'gpt-4o',
      modelFamily: 'openai:gpt-4o',
      displayName: 'GPT-4o',
      contextWindow: 128000,
      costPriceBookCode: 'cost-gpt-4o',
      costRate: '1.1000'
    })
    expect(added.providerModelId).toMatch(/^pmd_/)
    expect(added.costPriceBookCode).toBe('cost-gpt-4o')
    await expect(
      models.add('openai', { upstreamModelId: 'gpt-4o', modelFamily: 'openai:gpt-4o' })
    ).rejects.toSatisfy((error) => errorCode(error) === ProviderCodes.MODEL_EXISTS.code)

    const updated = await models.update('openai', added.providerModelId, { displayName: 'GPT-4o 2024' })
    expect(updated.displayName).toBe('GPT-4o 2024')
    const disabled = await models.setEnabled('openai', added.providerModelId, false)
    expect(disabled.enabled).toBe(false)
    await expect(lifecycle.delete('openai')).rejects.toSatisfy(
      (error) => errorCode(error) === ProviderCodes.IN_USE.code
    )
    await models.delete('openai', added.providerModelId)
    expect(await models.listByProvider('openai')).toHaveLength(0)
  })

  it('versions price books, enforces one ACTIVE per code and resolves prices', async () => {
    const pricing = new PricingService(core.db, 'admin')
    const tiers = [{ upto: null, input: '2.5', output: '10', cacheRead: null, cacheWrite: null }]
    const created = await pricing.create({ code: 'sell-gpt-4o', purpose: 'SELL', tiers, name: 'Sell GPT-4o' })
    expect(created).toMatchObject({ version: 1, status: 'DRAFT', currency: 'USD' })
    await expect(pricing.create({ code: 'sell-gpt-4o', purpose: 'SELL', tiers })).rejects.toSatisfy(
      (error) => errorCode(error) === PricingCodes.CODE_EXISTS.code
    )
    await expect(pricing.create({ code: 'bad-purpose', purpose: 'BAD', tiers })).rejects.toSatisfy(
      (error) => errorCode(error) === PricingCodes.INVALID_PURPOSE.code
    )
    await expect(pricing.create({ code: 'bad-tier', purpose: 'SELL', tiers: [] })).rejects.toSatisfy(
      (error) => errorCode(error) === PricingCodes.INVALID_TIERS.code
    )

    const v2 = await pricing.createVersion('sell-gpt-4o', {
      tiers: [{ upto: null, input: '3', output: '12', cacheRead: null, cacheWrite: null }],
      note: 'price increase'
    })
    expect(v2.version).toBe(2)
    await pricing.activate('sell-gpt-4o', 1)
    await expect(pricing.archive('sell-gpt-4o', 1)).rejects.toSatisfy(
      (error) => errorCode(error) === PricingCodes.ACTIVE_CANNOT_ARCHIVE.code
    )
    await pricing.activate('sell-gpt-4o', 2)
    const history = await pricing.getByCode('sell-gpt-4o')
    expect(history.map((item) => [item.version, item.status])).toEqual([
      [1, 'ARCHIVED'],
      [2, 'ACTIVE']
    ])
    const resolved = await pricing.resolve('MODEL_GATEWAY', 'SELL', 'sell-gpt-4o')
    expect(resolved.version).toBe(2)
    await expect(pricing.resolve('MODEL_GATEWAY', 'COST', 'sell-gpt-4o')).rejects.toSatisfy(
      (error) => errorCode(error) === PricingCodes.RESOLVE_FAILED.code
    )
  })

  it('calculates tiered prices with decimal precision and time multipliers', () => {
    const tiers = [
      { upto: 1000, input: '1', output: '2', cacheRead: '0.5', cacheWrite: null },
      { upto: null, input: '2', output: '4', cacheRead: null, cacheWrite: null }
    ]
    const basic = calculatePrice({ tiers, inputTokens: 1000, outputTokens: 500 })
    expect(basic).not.toBeNull()
    expect(basic!.tierIndex).toBe(0)
    expect(basic!.amount).toBe('0.00200000')
    const secondTier = calculatePrice({ tiers, inputTokens: 2000, outputTokens: 0 })
    expect(secondTier!.tierIndex).toBe(1)
    expect(secondTier!.amount).toBe('0.00400000')
    const at = new Date('2026-01-05T10:00:00Z')
    const discounted = calculatePrice({
      tiers,
      inputTokens: 1_000_000,
      outputTokens: 0,
      at,
      timeRules: [{ days: ['MON'], start: '09:00', end: '18:00', multiplier: '0.8' }]
    })
    expect(discounted!.amount).toBe('1.60000000')
    expect(discounted!.timeMultiplier).toBe('0.8')
  })

  it('supports CREDIT price books (tokens per credit) and computes credit charges', async () => {
    const pricing = new PricingService(core.db, 'admin')
    const creditTiers = [{ upto: null, input: '1000', output: '200', cacheRead: null, cacheWrite: null }]
    const credit = await pricing.create({
      code: 'sell-credit',
      purpose: 'SELL',
      pricingUnit: 'CREDIT',
      tiers: creditTiers
    })
    expect(credit).toMatchObject({ pricingUnit: 'CREDIT', purpose: 'SELL' })
    await expect(
      pricing.create({ code: 'cost-credit', purpose: 'COST', pricingUnit: 'CREDIT', tiers: creditTiers })
    ).rejects.toSatisfy((error) => errorCode(error) === PricingCodes.INVALID_TIERS.code)
    await expect(
      pricing.create({
        code: 'bad-credit',
        purpose: 'SELL',
        pricingUnit: 'CREDIT',
        tiers: [{ upto: null, input: '0', output: '200', cacheRead: null, cacheWrite: null }]
      })
    ).rejects.toSatisfy((error) => errorCode(error) === PricingCodes.INVALID_TIERS.code)
    const v2 = await pricing.createVersion('sell-credit', {
      tiers: [{ upto: null, input: '2000', output: '200', cacheRead: null, cacheWrite: null }]
    })
    expect(v2.pricingUnit).toBe('CREDIT')

    const basic = calculateCreditCharge({ tiers: creditTiers, inputTokens: 1000, outputTokens: 200 })
    expect(basic).not.toBeNull()
    expect(basic!.credits).toBe('2.00000000')
    expect(basic!.tokensPerCredit).toEqual({ input: '1000', output: '200', cacheRead: null, cacheWrite: null })
    const at = new Date('2026-01-05T10:00:00Z')
    const discounted = calculateCreditCharge({
      tiers: creditTiers,
      inputTokens: 1000,
      outputTokens: 200,
      at,
      timeRules: [{ days: ['MON'], start: '09:00', end: '18:00', multiplier: '0.5' }]
    })
    expect(discounted!.credits).toBe('1.00000000')
    expect(discounted!.timeMultiplier).toBe('0.5')
  })
})
