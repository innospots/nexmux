import { defaultMessages, I18nService, LoggingService } from '@comlino/core'
import type { ConfigService } from '@comlino/core/config'
import type { ComlinoComponentDefinition, ContributionSnapshot } from '@comlino/core/runtime'

/**
 * Stage-1 technical core: logging + i18n only.
 *
 * The standard Comlino core bundle always mounts security, which this phase
 * deliberately omits (no IAM, no master key, no database). `httpComponent`
 * only injects `logging`, `i18n` and `readiness`, so these two minimal
 * components are sufficient for the mock-only shell.
 */
export function loggingComponent(): ComlinoComponentDefinition {
  return {
    id: 'shell.logging',
    provides: ['logging'],
    inject: ['config'],
    apply(ctx, runtime) {
      const config = ctx.get('config') as ConfigService
      const loggingConfig = config.config.logging
      const logging = new LoggingService(ctx, {
        level: loggingConfig.level,
        format: loggingConfig.format,
        ...(loggingConfig.redact !== undefined ? { redact: loggingConfig.redact } : {}),
        applicationId: runtime.applicationId,
        realm: runtime.realm
      })
      return () => logging.flush()
    }
  }
}

/** Minimal i18n service that mirrors the framework component without security. */
export function i18nComponent(): ComlinoComponentDefinition {
  return {
    id: 'shell.i18n',
    provides: ['i18n'],
    inject: ['config', 'logging', 'contributions'],
    async apply(ctx) {
      const config = ctx.get('config') as ConfigService
      const snapshot = ctx.get('contributions') as ContributionSnapshot
      const defaultLocale = config.config.application.defaultLocale
      const i18n = new I18nService(ctx, {
        defaultLocale,
        supportedLocales: [...new Set([defaultLocale, 'zh-CN', 'en-US'])],
        timezone: config.config.application.timezone
      })
      for (const [locale, messages] of Object.entries(defaultMessages)) {
        for (const [key, value] of Object.entries(messages)) {
          if (!i18n.has(key, locale)) i18n.addMessages(locale, { [key]: value }, 'framework')
        }
      }
      for (const contribution of snapshot.messages) {
        if (contribution.messages) {
          for (const [locale, messages] of Object.entries(contribution.messages)) {
            i18n.addMessages(locale, messages, contribution.owner.extensionId)
          }
        }
        if (contribution.directory) {
          await i18n.loadDirectory(contribution.directory, contribution.owner.extensionId)
        }
      }
    }
  }
}
