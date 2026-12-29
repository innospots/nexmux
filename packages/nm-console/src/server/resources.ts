import type { ResourceDefinition } from '@comlino/core/runtime'

/** Stable phase-1 placeholder resource codes (pages and endpoints are public/mock). */
export const NEXMUX_RESOURCE_CODES = {
  providerView: 'nexmux.console.provider:view',
  providerManage: 'nexmux.console.provider:manage',
  modelView: 'nexmux.console.model:view',
  modelManage: 'nexmux.console.model:manage',
  routeView: 'nexmux.console.route:view',
  routeManage: 'nexmux.console.route:manage',
  routePublish: 'nexmux.console.route:publish',
  clientView: 'nexmux.console.client:view',
  clientManage: 'nexmux.console.client:manage',
  clientRotateSecret: 'nexmux.console.client:rotate-secret',
  clientTemplateView: 'nexmux.console.client-template:view',
  clientTemplateManage: 'nexmux.console.client-template:manage',
  opsView: 'nexmux.console.ops:view',
  debugInvoke: 'nexmux.console.debug:invoke',
  settingsManage: 'nexmux.console.settings:manage',
  auditView: 'nexmux.console.audit:view'
} as const

function resource(code: string, labelKey: string): ResourceDefinition {
  return { code, labelKey, scope: 'system', targets: ['admin'] }
}

export const NEXMUX_RESOURCES: ReadonlyArray<ResourceDefinition> = [
  resource(NEXMUX_RESOURCE_CODES.providerView, 'nexmux.console.resource.provider.view'),
  resource(NEXMUX_RESOURCE_CODES.providerManage, 'nexmux.console.resource.provider.manage'),
  resource(NEXMUX_RESOURCE_CODES.modelView, 'nexmux.console.resource.model.view'),
  resource(NEXMUX_RESOURCE_CODES.modelManage, 'nexmux.console.resource.model.manage'),
  resource(NEXMUX_RESOURCE_CODES.routeView, 'nexmux.console.resource.route.view'),
  resource(NEXMUX_RESOURCE_CODES.routeManage, 'nexmux.console.resource.route.manage'),
  resource(NEXMUX_RESOURCE_CODES.routePublish, 'nexmux.console.resource.route.publish'),
  resource(NEXMUX_RESOURCE_CODES.clientView, 'nexmux.console.resource.client.view'),
  resource(NEXMUX_RESOURCE_CODES.clientManage, 'nexmux.console.resource.client.manage'),
  resource(NEXMUX_RESOURCE_CODES.clientRotateSecret, 'nexmux.console.resource.client.rotate-secret'),
  resource(NEXMUX_RESOURCE_CODES.clientTemplateView, 'nexmux.console.resource.client-template.view'),
  resource(NEXMUX_RESOURCE_CODES.clientTemplateManage, 'nexmux.console.resource.client-template.manage'),
  resource(NEXMUX_RESOURCE_CODES.opsView, 'nexmux.console.resource.ops.view'),
  resource(NEXMUX_RESOURCE_CODES.debugInvoke, 'nexmux.console.resource.debug.invoke'),
  resource(NEXMUX_RESOURCE_CODES.settingsManage, 'nexmux.console.resource.settings.manage'),
  resource(NEXMUX_RESOURCE_CODES.auditView, 'nexmux.console.resource.audit.view')
]
