import type { ResourceDefinition } from '@comlino/core/runtime'

/** Stable admin resource codes; every API and page uses these codes. */
export const NEXMUX_RESOURCE_CODES = {
  providerView: 'nexmux.console.provider:view',
  providerManage: 'nexmux.console.provider:manage',
  modelView: 'nexmux.console.model:view',
  pricingView: 'nexmux.console.pricing:view',
  pricingManage: 'nexmux.console.pricing:manage',
  routeView: 'nexmux.console.route:view',
  routeManage: 'nexmux.console.route:manage',
  routePublish: 'nexmux.console.route:publish',
  clientView: 'nexmux.console.client:view',
  clientManage: 'nexmux.console.client:manage',
  clientRotateSecret: 'nexmux.console.client:rotate-secret',
  clientTemplateView: 'nexmux.console.client-template:view',
  clientTemplateManage: 'nexmux.console.client-template:manage',
  opsView: 'nexmux.console.ops:view',
  opsExport: 'nexmux.console.ops:export',
  monitorView: 'nexmux.console.monitor:view',
  usageView: 'nexmux.console.usage:view',
  debugInvoke: 'nexmux.console.debug:invoke',
  settingsView: 'nexmux.console.settings:view',
  settingsManage: 'nexmux.console.settings:manage',
  appearanceManage: 'nexmux.console.appearance:manage',
  pluginView: 'nexmux.console.plugin:view',
  pluginManage: 'nexmux.console.plugin:manage',
  toolView: 'nexmux.console.tool:view',
  toolInvoke: 'nexmux.console.tool:invoke',
  internalRead: 'nexmux.console.internal:read'
} as const

function resource(code: string, labelKey: string): ResourceDefinition {
  return { code, labelKey, scope: 'system', targets: ['admin'] }
}

export const NEXMUX_RESOURCES: ReadonlyArray<ResourceDefinition> = [
  resource(NEXMUX_RESOURCE_CODES.providerView, 'nexmux.console.resource.provider.view'),
  resource(NEXMUX_RESOURCE_CODES.providerManage, 'nexmux.console.resource.provider.manage'),
  resource(NEXMUX_RESOURCE_CODES.modelView, 'nexmux.console.resource.model.view'),
  resource(NEXMUX_RESOURCE_CODES.pricingView, 'nexmux.console.resource.pricing.view'),
  resource(NEXMUX_RESOURCE_CODES.pricingManage, 'nexmux.console.resource.pricing.manage'),
  resource(NEXMUX_RESOURCE_CODES.routeView, 'nexmux.console.resource.route.view'),
  resource(NEXMUX_RESOURCE_CODES.routeManage, 'nexmux.console.resource.route.manage'),
  resource(NEXMUX_RESOURCE_CODES.routePublish, 'nexmux.console.resource.route.publish'),
  resource(NEXMUX_RESOURCE_CODES.clientView, 'nexmux.console.resource.client.view'),
  resource(NEXMUX_RESOURCE_CODES.clientManage, 'nexmux.console.resource.client.manage'),
  resource(NEXMUX_RESOURCE_CODES.clientRotateSecret, 'nexmux.console.resource.client.rotate-secret'),
  resource(NEXMUX_RESOURCE_CODES.clientTemplateView, 'nexmux.console.resource.client-template.view'),
  resource(NEXMUX_RESOURCE_CODES.clientTemplateManage, 'nexmux.console.resource.client-template.manage'),
  resource(NEXMUX_RESOURCE_CODES.opsView, 'nexmux.console.resource.ops.view'),
  resource(NEXMUX_RESOURCE_CODES.opsExport, 'nexmux.console.resource.ops.export'),
  resource(NEXMUX_RESOURCE_CODES.monitorView, 'nexmux.console.resource.monitor.view'),
  resource(NEXMUX_RESOURCE_CODES.usageView, 'nexmux.console.resource.usage.view'),
  resource(NEXMUX_RESOURCE_CODES.debugInvoke, 'nexmux.console.resource.debug.invoke'),
  resource(NEXMUX_RESOURCE_CODES.settingsView, 'nexmux.console.resource.settings.view'),
  resource(NEXMUX_RESOURCE_CODES.settingsManage, 'nexmux.console.resource.settings.manage'),
  resource(NEXMUX_RESOURCE_CODES.appearanceManage, 'nexmux.console.resource.appearance.manage'),
  resource(NEXMUX_RESOURCE_CODES.pluginView, 'nexmux.console.resource.plugin.view'),
  resource(NEXMUX_RESOURCE_CODES.pluginManage, 'nexmux.console.resource.plugin.manage'),
  resource(NEXMUX_RESOURCE_CODES.toolView, 'nexmux.console.resource.tool.view'),
  resource(NEXMUX_RESOURCE_CODES.toolInvoke, 'nexmux.console.resource.tool.invoke'),
  resource(NEXMUX_RESOURCE_CODES.internalRead, 'nexmux.console.resource.internal.read')
]
