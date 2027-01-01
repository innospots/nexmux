import { BusinessError, NotFoundError, ValidationError } from '@comlino/base'
import type { DatabaseService } from '@comlino/core/database'
import { AccessCodes } from '../../shared/domain/status/nexmux.status.js'
import {
  toClientTemplateModel,
  type ClientTemplateModel
} from '../domain/model/client.model.js'
import { ClientTemplateRepository } from '../repository/client.repository.js'

export interface CreateClientTemplateInput {
  code: string
  name?: string | null
  description?: string | null
  snapshot?: Record<string, unknown> | null
}

/** Reusable gateway template management (never stores secrets). */
export class ClientTemplateService {
  private readonly templates: ClientTemplateRepository

  constructor(db: DatabaseService, actorId = 'system') {
    this.templates = new ClientTemplateRepository(db, actorId)
  }

  async list(): Promise<ClientTemplateModel[]> {
    return (await this.templates.findAll()).map(toClientTemplateModel)
  }

  async getByCode(code: string): Promise<ClientTemplateModel> {
    const entity = await this.templates.findByCode(code)
    if (!entity) throw new NotFoundError(AccessCodes.TEMPLATE_NOT_FOUND, { code })
    return toClientTemplateModel(entity)
  }

  async create(input: CreateClientTemplateInput): Promise<ClientTemplateModel> {
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(input.code)) {
      throw new ValidationError([{ field: 'code', code: 'INVALID', message: 'invalid template code' }])
    }
    if (await this.templates.findByCode(input.code)) {
      throw new BusinessError(AccessCodes.TEMPLATE_CODE_EXISTS, { code: input.code })
    }
    const snapshot = sanitizeSnapshot(input.snapshot ?? null)
    const entity = await this.templates.create({
      code: input.code,
      name: input.name ?? input.code,
      description: input.description ?? null,
      snapshotJson: snapshot
    })
    return toClientTemplateModel(entity)
  }

  async update(
    code: string,
    input: { name?: string | null; description?: string | null; snapshot?: Record<string, unknown> | null }
  ): Promise<ClientTemplateModel> {
    const entity = await this.templates.findByCode(code)
    if (!entity) throw new NotFoundError(AccessCodes.TEMPLATE_NOT_FOUND, { code })
    const data: Record<string, unknown> = {}
    if (input.name !== undefined) data.name = input.name
    if (input.description !== undefined) data.description = input.description
    if (input.snapshot !== undefined) data.snapshotJson = sanitizeSnapshot(input.snapshot)
    return toClientTemplateModel(await this.templates.update(entity.clientTemplateId, data))
  }

  async delete(code: string): Promise<void> {
    const entity = await this.templates.findByCode(code)
    if (!entity) throw new NotFoundError(AccessCodes.TEMPLATE_NOT_FOUND, { code })
    await this.templates.delete(entity.clientTemplateId)
  }
}

function sanitizeSnapshot(snapshot: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!snapshot) return null
  const forbidden = ['secret', 'secretHash', 'secretCipher', 'apiKey', 'appKeyPlaintext']
  const clone = { ...snapshot }
  for (const field of forbidden) delete clone[field]
  return clone
}
