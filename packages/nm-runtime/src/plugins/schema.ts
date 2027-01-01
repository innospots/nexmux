import type { JsonSchema } from './types.js'

export interface SchemaValidationError {
  path: string
  message: string
}

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
  return typeof value
}

function matchesType(value: unknown, expected: string): boolean {
  if (expected === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (expected === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (expected === 'null') return value === null
  if (expected === 'array') return Array.isArray(value)
  if (expected === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value)
  return typeof value === expected
}

/** Lightweight JSON Schema subset validator used by the plugin host (no external deps). */
export function validateJsonSchema(
  schema: JsonSchema | undefined,
  value: unknown,
  path = '$'
): SchemaValidationError[] {
  if (schema === undefined) return []
  const errors: SchemaValidationError[] = []
  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((option) => validateJsonSchema(option, value, path).length === 0)
    if (!matched) errors.push({ path, message: 'does not match any allowed schema' })
    return errors
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((option) => validateJsonSchema(option, value, path).length === 0).length
    if (matches !== 1) errors.push({ path, message: 'must match exactly one allowed schema' })
    return errors
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((expected) => matchesType(value, expected))) {
      errors.push({ path, message: `must be of type ${types.join(' | ')}` })
      return errors
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
    errors.push({ path, message: `must be one of ${schema.enum.map((item) => JSON.stringify(item)).join(', ')}` })
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push({ path, message: `must be at least ${schema.minLength} characters` })
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push({ path, message: `must be at most ${schema.maxLength} characters` })
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push({ path, message: `must match pattern ${schema.pattern}` })
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push({ path, message: `must be >= ${schema.minimum}` })
    if (schema.maximum !== undefined && value > schema.maximum) errors.push({ path, message: `must be <= ${schema.maximum}` })
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    value.forEach((item, index) => {
      errors.push(...validateJsonSchema(schema.items, item, `${path}[${index}]`))
    })
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (record[key] === undefined || record[key] === null) {
          errors.push({ path: `${path}.${key}`, message: 'is required' })
        }
      }
    }
    const properties = schema.properties ?? {}
    for (const [key, item] of Object.entries(record)) {
      const propertySchema = properties[key]
      if (propertySchema !== undefined) {
        errors.push(...validateJsonSchema(propertySchema, item, `${path}.${key}`))
      } else if (schema.additionalProperties === false) {
        errors.push({ path: `${path}.${key}`, message: 'is not allowed' })
      } else if (schema.additionalProperties !== undefined && typeof schema.additionalProperties === 'object') {
        errors.push(...validateJsonSchema(schema.additionalProperties, item, `${path}.${key}`))
      }
    }
  }
  return errors
}

/** Fill defaults from schema into a shallow copy of an object. */
export function applySchemaDefaults(schema: JsonSchema | undefined, value: Record<string, unknown>): Record<string, unknown> {
  const result = { ...value }
  if (schema?.properties === undefined) return result
  for (const [key, property] of Object.entries(schema.properties)) {
    if (result[key] === undefined && property.default !== undefined) {
      result[key] = property.default
    }
  }
  return result
}

/** Split schema-declared secret fields out of config into a secrets map. */
export function extractSchemaSecrets(
  schema: JsonSchema | undefined,
  config: Record<string, unknown>
): { config: Record<string, unknown>; secrets: Record<string, string> } {
  const publicConfig: Record<string, unknown> = { ...config }
  const secrets: Record<string, string> = {}
  if (schema?.properties !== undefined) {
    for (const [key, property] of Object.entries(schema.properties)) {
      const isSecret = property.format === 'secret' || property.writeOnly === true
      if (!isSecret) continue
      const value = publicConfig[key]
      if (typeof value === 'string' && value !== '') secrets[key] = value
      if (value !== undefined) delete publicConfig[key]
    }
  }
  return { config: publicConfig, secrets }
}
