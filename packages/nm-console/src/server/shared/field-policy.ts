export type FieldPolicy = 'read' | 'mask' | 'omit'

export interface FieldPolicyCarrier {
  fields?: Readonly<Record<string, FieldPolicy | string>>
}

/** Resolve optional field-level authorization policy for a response field. */
export function fieldPolicyOf(authorization: FieldPolicyCarrier | null | undefined, field: string): FieldPolicy {
  const policy = authorization?.fields?.[field]
  if (policy === 'omit') return 'omit'
  if (policy === 'mask') return 'mask'
  return 'read'
}

export function applyFieldPolicy<T>(value: T, authorization: FieldPolicyCarrier | null | undefined, field: string): T | '***' | undefined {
  const policy = fieldPolicyOf(authorization, field)
  if (policy === 'omit') return undefined
  if (policy === 'mask') return '***'
  return value
}
