import type { Context } from 'cordis'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'
import { registerListToolsEndpoint } from './list-tools.endpoint.js'
import { registerInvokeToolEndpoint } from './invoke-tool.endpoint.js'
import { registerListPluginsEndpoint } from './list-plugins.endpoint.js'
import { registerSetupPluginEndpoint } from './setup-plugin.endpoint.js'
import { registerAuthorizePluginEndpoint } from './authorize-plugin.endpoint.js'
import { registerEnablePluginEndpoint } from './enable-plugin.endpoint.js'
import { registerDisablePluginEndpoint } from './disable-plugin.endpoint.js'
import { registerDiagnosticsPluginEndpoint } from './diagnostics-plugin.endpoint.js'
import { registerRenderPromptSkillEndpoint } from './render-prompt-skill.endpoint.js'

/** Register plugin and tool registry endpoints. */
export function registerPluginEndpoints(context: Context, runtime: ConsoleRuntime): void {
  registerListToolsEndpoint(context, runtime)
  registerInvokeToolEndpoint(context, runtime)
  registerRenderPromptSkillEndpoint(context, runtime)
  registerListPluginsEndpoint(context, runtime)
  registerSetupPluginEndpoint(context, runtime)
  registerAuthorizePluginEndpoint(context, runtime)
  registerEnablePluginEndpoint(context, runtime)
  registerDisablePluginEndpoint(context, runtime)
  registerDiagnosticsPluginEndpoint(context, runtime)
}
