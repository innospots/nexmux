import { BusinessCodes, BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { asRecord } from '../../shared/query.js'

function stringRecord(value: unknown): Record<string, string> {
  const record: Record<string, string> = {}
  for (const [key, item] of Object.entries(asRecord(value))) {
    if (typeof item === 'string' && item !== '') record[key] = item
  }
  return record
}

function mapRegistryError(error: unknown): never {
  const candidate = error as { code?: string; message?: string; fields?: Array<{ field: string; message: string }> }
  if (candidate?.code === 'PLUGIN_TOOL_NOT_FOUND' || candidate?.code === 'PLUGIN_NOT_FOUND') {
    throw new NotFoundError(undefined, { message: candidate.message })
  }
  if (candidate?.code === 'PLUGIN_VALIDATION' || candidate?.code === 'PLUGIN_OUTPUT_INVALID') {
    throw new ValidationError(
      (candidate.fields ?? []).map((field) => ({ field: field.field, code: candidate.code ?? 'INVALID', message: field.message }))
    )
  }
  if (
    candidate?.code === 'PLUGIN_AUTH_INVALID' ||
    candidate?.code === 'PLUGIN_AUTH_UNSUPPORTED' ||
    candidate?.code === 'PLUGIN_AUTH_FAILED' ||
    candidate?.code === 'PLUGIN_AUTH_EXPIRED' ||
    candidate?.code === 'PLUGIN_AUTH_STATE_INVALID' ||
    candidate?.code === 'PLUGIN_AUTH_STORAGE_UNAVAILABLE'
  ) {
    throw new BusinessError(BusinessCodes.RULE_VIOLATION, { code: candidate.code, message: candidate.message })
  }
  if (
    candidate?.code === 'PLUGIN_INSTALL_SOURCE_INVALID' ||
    candidate?.code === 'PLUGIN_INSTALL_MANIFEST_INVALID' ||
    candidate?.code === 'PLUGIN_INSTALL_PATH_DENIED' ||
    candidate?.code === 'PLUGIN_INSTALL_CONFLICT' ||
    candidate?.code === 'PLUGIN_INSTALL_CONFIG' ||
    candidate?.code === 'PLUGIN_ADAPTER_INVALID' ||
    candidate?.code === 'PLUGIN_ADAPTER_FAILED' ||
    candidate?.code === 'PLUGIN_ADAPTER_TIMEOUT'
  ) {
    throw new BusinessError(BusinessCodes.RULE_VIOLATION, { code: candidate.code, message: candidate.message })
  }
  throw error instanceof Error ? error : new Error(String(error))
}

/** Console adapter over the runtime plugin registry (empty when no runtime is mounted). */
export class PluginCompatService {
  constructor(
    private readonly runtime: ConsoleRuntime,
    private readonly actorId: string
  ) {}

  listPlugins(): { items: unknown[]; total: number; setupSchemas: unknown[] } {
    const registry = this.runtime.pluginRegistry()
    const items = registry?.list() ?? []
    return {
      items,
      total: items.length,
      setupSchemas: registry?.setupSchemas() ?? []
    }
  }

  async diagnostics(pluginId: string): Promise<Record<string, unknown>> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined) return { plugins: [] }
    try {
      return await registry.diagnostics(pluginId)
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async setup(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    const config = body.config !== undefined ? asRecord(body.config) : { ...body }
    delete (config as Record<string, unknown>).secrets
    delete (config as Record<string, unknown>).options
    delete (config as Record<string, unknown>).actorId
    const secrets = body.secrets !== undefined ? stringRecord(body.secrets) : undefined
    const options = body.options !== undefined ? asRecord(body.options) : undefined
    try {
      return await registry.setup(pluginId, {
        config,
        ...(secrets !== undefined && Object.keys(secrets).length > 0 ? { secrets } : {}),
        ...(options !== undefined ? { options } : {}),
        actorId: this.actorId
      })
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async authorize(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    const input: Record<string, unknown> = { actorId: this.actorId }
    for (const key of ['method', 'apiKey', 'clientId', 'clientSecret', 'code', 'redirectUri', 'account']) {
      if (body[key] !== undefined) input[key] = body[key]
    }
    try {
      return await registry.authorize(pluginId, input)
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async startOAuth(pluginId: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.startOAuth === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    const input: Record<string, unknown> = { actorId: this.actorId }
    for (const key of ['method', 'redirectUri', 'clientId', 'clientSecret', 'instanceKey']) {
      if (body[key] !== undefined) input[key] = body[key]
    }
    if (Array.isArray(body.scopes)) input.scopes = body.scopes.filter((item): item is string => typeof item === 'string')
    try {
      return await registry.startOAuth(pluginId, input)
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async completeOAuth(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.completeOAuth === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    try {
      return await registry.completeOAuth(pluginId, {
        ...(typeof body.code === 'string' ? { code: body.code } : {}),
        ...(typeof body.state === 'string' ? { state: body.state } : {}),
        ...(typeof body.clientSecret === 'string' ? { clientSecret: body.clientSecret } : {}),
        ...(typeof body.instanceKey === 'string' ? { instanceKey: body.instanceKey } : {}),
        actorId: this.actorId
      })
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async pollDeviceCode(pluginId: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.pollDeviceCode === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    try {
      return await registry.pollDeviceCode(pluginId, {
        ...(typeof body.clientSecret === 'string' ? { clientSecret: body.clientSecret } : {}),
        ...(typeof body.instanceKey === 'string' ? { instanceKey: body.instanceKey } : {}),
        actorId: this.actorId
      })
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async refreshAuth(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.refreshAuth === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    try {
      return await registry.refreshAuth(pluginId, {
        ...(typeof body.clientSecret === 'string' ? { clientSecret: body.clientSecret } : {}),
        ...(typeof body.instanceKey === 'string' ? { instanceKey: body.instanceKey } : {}),
        actorId: this.actorId
      })
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async revokeAuth(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.revokeAuth === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    try {
      return await registry.revokeAuth(pluginId, {
        ...(typeof body.instanceKey === 'string' ? { instanceKey: body.instanceKey } : {}),
        actorId: this.actorId
      })
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async rotateApiKey(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.rotateApiKey === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    const body = asRecord(rawBody)
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey : ''
    try {
      return await registry.rotateApiKey(pluginId, {
        apiKey,
        ...(typeof body.instanceKey === 'string' ? { instanceKey: body.instanceKey } : {}),
        actorId: this.actorId
      })
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async setStatus(pluginId: string, status: 'ENABLED' | 'DISABLED'): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    try {
      return await registry.setStatus(pluginId, status, this.actorId)
    } catch (error) {
      mapRegistryError(error)
    }
  }

  listTools(): { items: unknown[]; total: number } {
    const registry = this.runtime.pluginRegistry()
    const tools = (registry?.tools() ?? []).map((item) => ({ ...item, kind: 'tool' }))
    const promptSkills = (registry?.promptSkills?.() ?? []).map((item) => ({ ...item, kind: 'promptSkill' }))
    const items = [...tools, ...promptSkills]
    return { items, total: items.length }
  }

  async installPlugin(rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.installPlugin === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    try {
      return await registry.installPlugin(asRecord(rawBody))
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async upgradePlugin(pluginId: string, rawBody: unknown): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.upgradePlugin === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    try {
      return await registry.upgradePlugin(pluginId, asRecord(rawBody))
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async uninstallPlugin(pluginId: string): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.uninstallPlugin === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    try {
      return await registry.uninstallPlugin(pluginId)
    } catch (error) {
      mapRegistryError(error)
    }
  }

  async reloadPlugins(): Promise<unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.reloadPlugins === undefined) throw new NotFoundError(undefined, { registry: 'plugins' })
    try {
      return await registry.reloadPlugins()
    } catch (error) {
      mapRegistryError(error)
    }
  }

  lockDiagnostics(): Record<string, unknown> {
    const registry = this.runtime.pluginRegistry()
    if (registry?.lockDiagnostics === undefined) {
      return { registryAvailable: false, verified: false, entries: [], drift: [] }
    }
    return { registryAvailable: true, ...registry.lockDiagnostics() }
  }

  async renderPromptSkill(name: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined || registry.renderPromptSkill === undefined) {
      throw new NotFoundError(undefined, { promptSkill: name })
    }
    const body = asRecord(rawBody)
    const input = body.variables !== undefined ? asRecord(body.variables) : body
    try {
      return await registry.renderPromptSkill(name, input)
    } catch (error) {
      const candidate = error as { code?: string; message?: string; fields?: Array<{ field: string; message: string }> }
      if (candidate?.code === 'PLUGIN_PROMPT_SKILL_NOT_FOUND' || candidate?.code === 'PLUGIN_NOT_FOUND') {
        throw new NotFoundError(undefined, { message: candidate.message })
      }
      if (candidate?.code === 'PLUGIN_VALIDATION' || candidate?.code === 'PLUGIN_OUTPUT_INVALID') {
        throw new ValidationError(
          (candidate.fields ?? []).map((field) => ({ field: field.field, code: candidate.code ?? 'INVALID', message: field.message }))
        )
      }
      throw error
    }
  }

  async invokeTool(rawName: string, rawBody: unknown): Promise<{ ok: true; tool: string; result: unknown }> {
    const name = decodeURIComponent(rawName)
    const registry = this.runtime.pluginRegistry()
    if (registry === undefined) throw new NotFoundError(undefined, { tool: name })
    const body = asRecord(rawBody)
    const args = body.args !== undefined ? asRecord(body.args) : body
    try {
      const result = await registry.invokeTool(name, args)
      return { ok: true, tool: name, result }
    } catch (error) {
      mapRegistryError(error)
    }
  }
}

