import { defineCodes } from '@comlino/base'

/** Provider domain business codes. */
export const ProviderCodes = defineCodes('NEXMUX_PROVIDER', {
  NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.provider.notFound' },
  CODE_EXISTS: { httpStatus: 409, messageKey: 'nexmux.provider.codeExists' },
  IN_USE: { httpStatus: 422, messageKey: 'nexmux.provider.inUse' },
  MODEL_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.provider.modelNotFound' },
  MODEL_EXISTS: { httpStatus: 409, messageKey: 'nexmux.provider.modelExists' },
  MODEL_IN_USE: { httpStatus: 422, messageKey: 'nexmux.provider.modelInUse' },
  CREDENTIAL_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.provider.credentialNotFound' },
  INVALID_URL: { httpStatus: 422, messageKey: 'nexmux.provider.invalidUrl' },
  INVALID_CONFIG: { httpStatus: 422, messageKey: 'nexmux.provider.invalidConfig' }
})

/** Pricing domain business codes. */
export const PricingCodes = defineCodes('NEXMUX_PRICING', {
  NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.pricing.notFound' },
  CODE_EXISTS: { httpStatus: 409, messageKey: 'nexmux.pricing.codeExists' },
  VERSION_CONFLICT: { httpStatus: 409, messageKey: 'nexmux.pricing.versionConflict' },
  INVALID_PURPOSE: { httpStatus: 422, messageKey: 'nexmux.pricing.invalidPurpose' },
  INVALID_DOMAIN: { httpStatus: 422, messageKey: 'nexmux.pricing.invalidDomain' },
  INVALID_TIERS: { httpStatus: 422, messageKey: 'nexmux.pricing.invalidTiers' },
  ACTIVE_CANNOT_ARCHIVE: { httpStatus: 422, messageKey: 'nexmux.pricing.activeCannotArchive' },
  IN_USE: { httpStatus: 422, messageKey: 'nexmux.pricing.inUse' },
  RESOLVE_FAILED: { httpStatus: 422, messageKey: 'nexmux.pricing.resolveFailed' }
})

/** Route domain business codes. */
export const RouteCodes = defineCodes('NEXMUX_ROUTE', {
  NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.route.notFound' },
  CODE_EXISTS: { httpStatus: 409, messageKey: 'nexmux.route.codeExists' },
  ALIAS_EXISTS: { httpStatus: 409, messageKey: 'nexmux.route.aliasExists' },
  VERSION_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.route.versionNotFound' },
  MEMBER_NOT_FOUND: { httpStatus: 422, messageKey: 'nexmux.route.memberNotFound' },
  MEMBER_DISABLED: { httpStatus: 422, messageKey: 'nexmux.route.memberDisabled' },
  INVALID_CONFIG: { httpStatus: 422, messageKey: 'nexmux.route.invalidConfig' },
  PRICE_BOOK_INVALID: { httpStatus: 422, messageKey: 'nexmux.route.priceBookInvalid' },
  IN_USE: { httpStatus: 422, messageKey: 'nexmux.route.inUse' }
})

/** Access/client domain business codes. */
export const AccessCodes = defineCodes('NEXMUX_ACCESS', {
  CLIENT_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.access.clientNotFound' },
  CLIENT_CODE_EXISTS: { httpStatus: 409, messageKey: 'nexmux.access.clientCodeExists' },
  APP_KEY_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.access.appKeyNotFound' },
  APP_KEY_REVOKED: { httpStatus: 422, messageKey: 'nexmux.access.appKeyRevoked' },
  TEMPLATE_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.access.templateNotFound' },
  TEMPLATE_CODE_EXISTS: { httpStatus: 409, messageKey: 'nexmux.access.templateCodeExists' },
  ROUTE_NOT_FOUND: { httpStatus: 422, messageKey: 'nexmux.access.routeNotFound' },
  INVALID_CONFIG: { httpStatus: 422, messageKey: 'nexmux.access.invalidConfig' },
  IN_USE: { httpStatus: 422, messageKey: 'nexmux.access.inUse' }
})

/** Ops and observability business codes. */
export const OpsCodes = defineCodes('NEXMUX_OPS', {
  REQUEST_LOG_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.ops.requestLogNotFound' },
  INVALID_RANGE: { httpStatus: 422, messageKey: 'nexmux.ops.invalidRange' }
})

/** Plugin domain business codes. */
export const PluginCodes = defineCodes('NEXMUX_PLUGIN', {
  NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.plugin.notFound' },
  INSTANCE_NOT_FOUND: { httpStatus: 404, messageKey: 'nexmux.plugin.instanceNotFound' },
  INSTANCE_EXISTS: { httpStatus: 409, messageKey: 'nexmux.plugin.instanceExists' },
  INVALID_MANIFEST: { httpStatus: 422, messageKey: 'nexmux.plugin.invalidManifest' }
})

export const NEXMUX_STATUS_CODES = [
  ProviderCodes,
  PricingCodes,
  RouteCodes,
  AccessCodes,
  OpsCodes,
  PluginCodes
] as const
