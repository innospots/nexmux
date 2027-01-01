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
import { registerInstallPluginEndpoint } from './install-plugin.endpoint.js'
import { registerUpgradePluginEndpoint } from './upgrade-plugin.endpoint.js'
import { registerUninstallPluginEndpoint } from './uninstall-plugin.endpoint.js'
import { registerReloadPluginsEndpoint } from './reload-plugins.endpoint.js'
import { registerLockDiagnosticsPluginEndpoint } from './lock-diagnostics-plugin.endpoint.js'
import { registerOAuthStartPluginEndpoint } from './oauth-start-plugin.endpoint.js'
import { registerOAuthCallbackPluginEndpoint } from './oauth-callback-plugin.endpoint.js'
import { registerOAuthPollPluginEndpoint } from './oauth-poll-plugin.endpoint.js'
import { registerRefreshPluginAuthEndpoint } from './refresh-plugin-auth.endpoint.js'
import { registerRevokePluginAuthEndpoint } from './revoke-plugin-auth.endpoint.js'
import { registerRotatePluginApiKeyEndpoint } from './rotate-plugin-api-key.endpoint.js'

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
  registerInstallPluginEndpoint(context, runtime)
  registerUpgradePluginEndpoint(context, runtime)
  registerUninstallPluginEndpoint(context, runtime)
  registerReloadPluginsEndpoint(context, runtime)
  registerLockDiagnosticsPluginEndpoint(context, runtime)
  registerOAuthStartPluginEndpoint(context, runtime)
  registerOAuthCallbackPluginEndpoint(context, runtime)
  registerOAuthPollPluginEndpoint(context, runtime)
  registerRefreshPluginAuthEndpoint(context, runtime)
  registerRevokePluginAuthEndpoint(context, runtime)
  registerRotatePluginApiKeyEndpoint(context, runtime)
}
