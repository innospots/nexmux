import type { FilterQuery } from '@mikro-orm/core'
import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { PluginInstanceEntity } from '../domain/entity/plugin-instance.entity.js'

/** Global repository for nm_plugin_instance. */
export class PluginInstanceRepository {
  private readonly repo: DataRepository<PluginInstanceEntity>

  constructor(db: DatabaseService, actorId?: string) {
    this.repo = db.globalRepository(PluginInstanceEntity, {
      idField: 'pluginInstanceId',
      ...(actorId !== undefined ? { actorId } : {}),
      creatableFields: [
        'pluginId', 'pluginVersion', 'artifactDigest', 'instanceKey', 'displayName',
        'status', 'configJson', 'secretRefsJson', 'secretCipherJson', 'authJson',
        'lastError', 'installedAt', 'configuredAt', 'authorizedAt'
      ],
      updatableFields: [
        'pluginVersion', 'artifactDigest', 'displayName', 'status', 'configJson',
        'secretRefsJson', 'secretCipherJson', 'authJson', 'lastError',
        'installedAt', 'configuredAt', 'authorizedAt'
      ],
      allowedSorts: ['pluginId', 'instanceKey', 'status', 'createdAt', 'updatedAt']
    })
  }

  findById(id: string): Promise<PluginInstanceEntity> {
    return this.repo.findById(id)
  }

  findByPlugin(pluginId: string, instanceKey = 'default'): Promise<PluginInstanceEntity | null> {
    return this.repo.findOne({ pluginId, instanceKey })
  }

  findAll(): Promise<PluginInstanceEntity[]> {
    return this.repo.find({} as FilterQuery<PluginInstanceEntity>, { orderBy: { pluginId: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<PluginInstanceEntity> {
    return this.repo.create(data)
  }

  update(id: string, data: Record<string, unknown>): Promise<PluginInstanceEntity> {
    return this.repo.update(id, data)
  }

  delete(id: string): Promise<boolean> {
    return this.repo.delete(id)
  }
}
