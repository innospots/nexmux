import { BusinessError, BusinessCodes, ConflictError, NotFoundError, ResourceCodes, ValidationError } from '@comlino/base'
import type { ChipFilterItem } from '../shared/domain/vo/common.vo.js'
import type { MockStore } from './store.js'

export function mockNotFound(what: string): never {
  throw new NotFoundError(ResourceCodes.NOT_FOUND, { resource: what })
}

export function mockConflict(field: string): never {
  throw new ConflictError(ResourceCodes.CONFLICT, { field })
}

export function mockValidation(field: string, message: string): never {
  throw new ValidationError([{ field, code: 'INVALID', message }])
}

export function mockBusiness(message: string): never {
  throw new BusinessError(BusinessCodes.RULE_VIOLATION, { message })
}

export function serviceSettings(store: MockStore): MockStore['state']['settings'] {
  return store.state.settings
}

export function statusChip(value: string, text: string, dot?: string): ChipFilterItem {
  return dot === undefined ? { value, text } : { value, text, dot }
}

export function valueArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean)
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== '')
  }
  return []
}
