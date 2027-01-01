import { ProviderEntity } from './provider/domain/entity/provider.entity.js'
import { ProviderCredentialEntity } from './provider/domain/entity/provider-credential.entity.js'
import { ProviderModelEntity } from './provider/domain/entity/provider-model.entity.js'
import { PriceBookEntity } from './pricing/domain/entity/price-book.entity.js'
import { RouteEntity } from './route/domain/entity/route.entity.js'
import { RouteVersionEntity } from './route/domain/entity/route-version.entity.js'
import { ClientEntity } from './access/domain/entity/client.entity.js'
import { ClientAppKeyEntity } from './access/domain/entity/client-app-key.entity.js'
import { ClientTemplateEntity } from './access/domain/entity/client-template.entity.js'
import { RequestLogEntity } from './ops/domain/entity/request-log.entity.js'
import { MetricAggregateEntity } from './ops/domain/entity/metric-aggregate.entity.js'
import { LimitCounterEntity } from './runtime/domain/entity/limit-counter.entity.js'
import { AlertRuleEntity } from './monitor/domain/entity/alert-rule.entity.js'
import { AlertEventEntity } from './monitor/domain/entity/alert-event.entity.js'
import { PluginInstanceEntity } from './plugin/domain/entity/plugin-instance.entity.js'

/** All 15 platform business entities in dependency-free registration order. */
export const NEXMUX_ENTITIES = [
  ProviderEntity,
  ProviderCredentialEntity,
  ProviderModelEntity,
  PriceBookEntity,
  RouteEntity,
  RouteVersionEntity,
  ClientEntity,
  ClientAppKeyEntity,
  ClientTemplateEntity,
  RequestLogEntity,
  MetricAggregateEntity,
  LimitCounterEntity,
  AlertRuleEntity,
  AlertEventEntity,
  PluginInstanceEntity
] as const

export {
  ProviderEntity,
  ProviderCredentialEntity,
  ProviderModelEntity,
  PriceBookEntity,
  RouteEntity,
  RouteVersionEntity,
  ClientEntity,
  ClientAppKeyEntity,
  ClientTemplateEntity,
  RequestLogEntity,
  MetricAggregateEntity,
  LimitCounterEntity,
  AlertRuleEntity,
  AlertEventEntity,
  PluginInstanceEntity
}
