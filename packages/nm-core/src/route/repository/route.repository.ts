import { type DataRepository, type DatabaseService } from '@comlino/core/database'
import { RouteEntity } from '../domain/entity/route.entity.js'
import { RouteVersionEntity } from '../domain/entity/route-version.entity.js'

const CREATABLE = [
  'code',
  'name',
  'alias',
  'remark',
  'type',
  'path',
  'protocol',
  'operation',
  'strategy',
  'status',
  'configJson',
  'currentRouteVersionId',
  'publishedAt',
  'publishedBy',
  'hasUnpublishedChanges'
] as const

const UPDATABLE = [
  'name',
  'alias',
  'remark',
  'type',
  'path',
  'protocol',
  'operation',
  'strategy',
  'status',
  'configJson',
  'currentRouteVersionId',
  'publishedAt',
  'publishedBy',
  'hasUnpublishedChanges'
] as const

/** Persistence gateway for routes and immutable versions. */
export class RouteRepository {
  private readonly repo: DataRepository<RouteEntity>

  constructor(db: DatabaseService, actorId = 'system') {
    this.repo = db.globalRepository(RouteEntity, {
      idField: 'routeId',
      actorId,
      creatableFields: [...CREATABLE],
      updatableFields: [...UPDATABLE],
      allowedSorts: ['code', 'alias', 'name', 'status', 'createdAt', 'updatedAt']
    })
  }

  findById(routeId: string): Promise<RouteEntity> {
    return this.repo.findById(routeId)
  }

  findByCode(code: string): Promise<RouteEntity | null> {
    return this.repo.findOne({ code })
  }

  findByAlias(alias: string): Promise<RouteEntity | null> {
    return this.repo.findOne({ alias })
  }

  findAll(): Promise<RouteEntity[]> {
    return this.repo.find({}, { orderBy: { code: 'asc' } })
  }

  create(data: Record<string, unknown>): Promise<RouteEntity> {
    return this.repo.create(data)
  }

  update(routeId: string, data: Record<string, unknown>): Promise<RouteEntity> {
    return this.repo.update(routeId, data)
  }

  delete(routeId: string): Promise<boolean> {
    return this.repo.delete(routeId)
  }
}

export class RouteVersionRepository {
  private readonly repo: DataRepository<RouteVersionEntity>

  constructor(db: DatabaseService) {
    this.repo = db.globalRepository(RouteVersionEntity, {
      idField: 'routeVersionId',
      creatableFields: [
        'routeId',
        'versionNo',
        'status',
        'snapshotJson',
        'changeSummary',
        'basedOnVersion',
        'createdBy',
        'publishedAt'
      ],
      updatableFields: ['status'],
      allowedSorts: ['versionNo', 'createdAt']
    })
  }

  findById(routeVersionId: string): Promise<RouteVersionEntity> {
    return this.repo.findById(routeVersionId)
  }

  findByRoute(routeId: string): Promise<RouteVersionEntity[]> {
    return this.repo.find({ routeId }, { orderBy: { versionNo: 'asc' } })
  }

  findByRouteAndVersion(routeId: string, version: number): Promise<RouteVersionEntity | null> {
    return this.repo.findOne({ routeId, versionNo: version })
  }

  create(data: Record<string, unknown>): Promise<RouteVersionEntity> {
    return this.repo.create(data)
  }

  update(routeVersionId: string, data: Record<string, unknown>): Promise<RouteVersionEntity> {
    return this.repo.update(routeVersionId, data)
  }
}
