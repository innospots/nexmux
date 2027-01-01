import type { Context } from 'cordis'
import type { ApiRegistry } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { actorOf, bodyOf, paramsOf } from '../../shared/endpoint-utils.js'
import { PluginCompatService } from '../service/plugin-compat.service.js'

/** Render a plugin prompt skill template with validated variables. */
export function registerRenderPromptSkillEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.plugin.renderPromptSkill',
    method: 'POST',
    path: '/api/d/prompt-skills/:name/render',
    summary: 'Render a plugin prompt skill',
    tags: ['nexmux-console', 'plugin'],
    access: { type: 'resource', resource: NEXMUX_RESOURCE_CODES.toolView, scope: 'system' },
    dataScope: { require: 'none', reason: 'Nexmux platform plugin registry' },
    schema: { body: { type: 'object' } },
    handler: (request) =>
      new PluginCompatService(runtime, actorOf(request)).renderPromptSkill(paramsOf(request).name ?? '', bodyOf(request))
  })
}
