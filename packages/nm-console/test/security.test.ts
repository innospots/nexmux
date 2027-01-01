import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RequestLogService } from '@nexmux/nm-core'
import { ConsoleRuntime } from '../src/server/runtime/console-runtime.js'
import { ProviderCommandService } from '../src/server/provider/service/provider-command.service.js'
import { CallLogExportService } from '../src/server/ops/service/call-log-export.service.js'
import { fieldPolicyOf } from '../src/server/shared/field-policy.js'
import { diffForAudit, recordAuditDiff, redactForAudit } from '../src/server/shared/audit-diff.js'
import { createHarness, type ConsoleHarness } from './harness.js'

let h: ConsoleHarness

beforeEach(async () => {
  h = await createHarness()
})

afterEach(async () => {
  await h.cleanup()
})

function runtimeWithAudit(records: Array<Record<string, unknown>>): ConsoleRuntime {
  return new ConsoleRuntime({
    db: h.db,
    settings: h.settings as never,
    audit: {
      record: async (input: Record<string, unknown>) => {
        records.push(input)
      },
      listOperations: async () => ({ items: [], total: 0 })
    } as never
  })
}

describe('Security hardening (3D-1)', () => {
  it('rejects SSRF provider baseUrl and icon targets while accepting public URLs', async () => {
    for (const baseUrl of [
      'http://169.254.169.254/latest/meta-data',
      'http://127.0.0.1:6379',
      'http://10.0.0.8/v1',
      'http://metadata.google.internal/computeMetadata/v1'
    ]) {
      await expect(
        h.call({
          method: 'POST',
          path: '/api/d/ops/provider-create',
          body: { displayName: 'Blocked', providerCode: 'blocked', baseUrl, defaultProtocol: 'openai-chat' }
        })
      ).rejects.toBeTruthy()
      await expect(
        h.call({ method: 'POST', path: '/api/d/ops/provider-fetch-icon', body: { baseUrl } })
      ).rejects.toBeTruthy()
    }
    const publicIcon = await h.call({
      method: 'POST',
      path: '/api/d/ops/provider-fetch-icon',
      body: { baseUrl: 'https://api.openai.com/v1' }
    })
    expect(publicIcon.result).toMatchObject({ host: 'api.openai.com' })

    const created = await h.call({
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: {
        displayName: 'Safe Provider',
        providerCode: 'safe-provider',
        baseUrl: 'https://api.safe.example/v1',
        defaultProtocol: 'openai-chat',
        apiKey: 'sk-safe-123456',
        models: ['safe-model']
      }
    })
    expect(created.result).toMatchObject({ code: 'safe-provider' })
    await expect(
      h.call({
        method: 'POST',
        path: '/api/d/ops/provider-save?code=safe-provider',
        body: { baseUrl: 'http://192.168.1.20/v1' }
      })
    ).rejects.toBeTruthy()
    const quickTest = await h.call({
      method: 'POST',
      path: '/api/d/ops/provider-quick-test',
      body: { baseUrl: 'http://169.254.169.254/latest', protocol: 'openai-chat', apiKey: 'sk-test', model: 'm' }
    })
    expect(quickTest.result).toMatchObject({ ok: false, protocolOk: false })
  })

  it('redacts sensitive fields in audit before/after diffs and records provider update diffs', async () => {
    const redacted = redactForAudit({
      name: 'Provider',
      apiKey: 'sk-plain-secret-123456',
      nested: { authorization: 'Bearer abc.def.ghi', password: 'p@ss', email: 'alice@example.com', phone: '13800138000' },
      note: 'contains sk-inline-secret-999'
    }) as Record<string, unknown>
    const serialized = JSON.stringify(redacted)
    expect(serialized).not.toContain('sk-plain-secret')
    expect(serialized).not.toContain('Bearer abc')
    expect(serialized).not.toContain('p@ss')
    expect(serialized).not.toContain('alice@example.com')
    expect(serialized).not.toContain('13800138000')
    expect(serialized).not.toContain('sk-inline-secret')
    expect(redacted.nested).toMatchObject({ authorization: '[REDACTED]', password: '[REDACTED]', email: 'a***@example.com', phone: '***8000' })

    const diff = diffForAudit(
      { name: 'Old', baseUrl: 'https://old.example/v1', apiKey: 'sk-old-secret-111111', unchanged: 1 },
      { name: 'New', baseUrl: 'https://new.example/v1', apiKey: 'sk-new-secret-222222', unchanged: 1 }
    )
    expect(diff.changed).toEqual(['baseUrl', 'name'])
    expect(diff.before).toEqual({ baseUrl: 'https://old.example/v1', name: 'Old' })
    expect(diff.after).toEqual({ baseUrl: 'https://new.example/v1', name: 'New' })
    expect(diff.before).not.toHaveProperty('apiKey')
    expect(diff.after).not.toHaveProperty('apiKey')
    expect(JSON.stringify(diff)).not.toContain('sk-old-secret')
    expect(JSON.stringify(diff)).not.toContain('sk-new-secret')

    const records: Array<Record<string, unknown>> = []
    await recordAuditDiff({ record: async (input) => void records.push(input as Record<string, unknown>) }, {
      actorId: 'admin-1',
      action: 'nexmux.provider.update',
      resource: 'nexmux.console.provider:manage',
      targetId: 'p1',
      before: { status: 'ENABLED', secretToken: 'old-secret' },
      after: { status: 'DISABLED', secretToken: 'new-secret' }
    })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      action: 'nexmux.provider.update',
      targetId: 'p1',
      detail: { redacted: true, diff: { changed: ['status'] } }
    })
    expect(JSON.stringify(records[0])).not.toContain('old-secret')
    expect(JSON.stringify(records[0])).not.toContain('new-secret')
    // No changes -> no extra audit row.
    await recordAuditDiff({ record: async (input) => void records.push(input as Record<string, unknown>) }, {
      actorId: 'admin-1',
      action: 'nexmux.provider.update',
      resource: 'nexmux.console.provider:manage',
      before: { name: 'same' },
      after: { name: 'same' }
    })
    expect(records).toHaveLength(1)

    // Integration: provider create/update records redacted before/after diffs.
    const auditRecords: Array<Record<string, unknown>> = []
    const runtime = runtimeWithAudit(auditRecords)
    const service = new ProviderCommandService(runtime, runtime.forActor('system'), 'admin-1')
    await service.create({
      displayName: 'Audit Provider',
      providerCode: 'audit-provider',
      baseUrl: 'https://old.audit.example/v1',
      defaultProtocol: 'openai-chat',
      apiKey: 'sk-create-secret-123456',
      models: ['audit-model']
    })
    await service.update('audit-provider', { baseUrl: 'https://new.audit.example/v1', apiKey: 'sk-rotate-secret-987654' })
    const updateAudit = auditRecords.find((record) => record.action === 'nexmux.provider.update')
    expect(updateAudit).toBeTruthy()
    expect(updateAudit?.detail).toMatchObject({ redacted: true, diff: { changed: expect.arrayContaining(['baseUrl']) } })
    const auditText = JSON.stringify(auditRecords)
    expect(auditText).not.toContain('sk-create-secret')
    expect(auditText).not.toContain('sk-rotate-secret')
  })

  it('exports redacted call logs with field-level policy and without secrets/prompts', async () => {
    const logs = new RequestLogService(h.db)
    const now = new Date('2027-01-01T08:00:00.000Z')
    await logs.record({
      requestId: 'export-1',
      status: 'SUCCESS',
      httpStatus: 200,
      routeCode: '=cmd|calc',
      providerId: 'prv_1',
      modelFamily: 'openai:gpt',
      latencyMs: 120,
      ttftMs: 30,
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cost: '0.0012',
      billed: '0.0024',
      currency: 'USD',
      requestedAt: now,
      completedAt: now,
      subjectJson: { providerName: 'OpenAI', displayName: 'GPT-6', clientName: 'hidden-client', prompt: 'sk-hidden-subject' },
      metaJson: { errorMessage: 'secret meta sk-hidden-meta' }
    })
    await logs.record({
      requestId: 'export-2',
      status: 'ERROR',
      httpStatus: 502,
      routeCode: 'general',
      providerId: 'prv_2',
      modelFamily: 'anthropic:claude',
      latencyMs: 900,
      errorCode: 'NMX_UPSTREAM_ERROR',
      requestedAt: now,
      completedAt: now
    })

    const records: Array<Record<string, unknown>> = []
    const runtime = runtimeWithAudit(records)
    const services = runtime.forActor('system')
    const exporter = new CallLogExportService(services)
    const exported = await exporter.export({ start: '2027-01-01', end: '2027-01-01' }, null)
    expect(exported).toMatchObject({ mimeType: 'text/csv; charset=utf-8', rowCount: 2, redacted: true })
    expect(exported.filename).toBe('nexmux-call-logs-2027-01-01-to-2027-01-01.csv')
    expect(exported.content.split('\n')[0]).toContain('request_id,status,http_status,route_code,provider,model')
    expect(exported.content).toContain('export-1,SUCCESS,200')
    expect(exported.content).toContain('export-2,ERROR,502')
    expect(exported.content).toContain("'=cmd|calc")
    expect(exported.content).not.toContain('sk-hidden')
    expect(exported.content).not.toContain('hidden-client')
    expect(exported.content).not.toContain('secret meta')

    expect(fieldPolicyOf({ fields: { 'callLog.cost': 'omit', 'callLog.model': 'mask' } }, 'callLog.cost')).toBe('omit')
    expect(fieldPolicyOf({ fields: { 'callLog.cost': 'omit', 'callLog.model': 'mask' } }, 'callLog.model')).toBe('mask')
    expect(fieldPolicyOf(null, 'callLog.cost')).toBe('read')

    const policyExport = await exporter.export(
      { start: '2027-01-01', end: '2027-01-01' },
      { fields: { 'callLog.cost': 'omit', 'callLog.model': 'mask', 'callLog.provider': 'mask' } }
    )
    expect(policyExport.columns).not.toContain('cost')
    expect(policyExport.columns).not.toContain('billed')
    expect(policyExport.columns).not.toContain('currency')
    expect(policyExport.columns).toContain('model')
    expect(policyExport.content).not.toContain('0.0024')
    expect(policyExport.content).not.toContain('GPT-6')
    expect(policyExport.content).not.toContain('OpenAI')
    expect(policyExport.content).toContain('export-1,SUCCESS,200,\'=cmd|calc,***,***')

    await expect(exporter.export({ start: '2026-01-01', end: '2027-01-01' }, null)).rejects.toBeTruthy()
  })
})
