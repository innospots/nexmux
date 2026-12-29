import type { SelectOption } from '../../../shared/domain/vo/common.vo.js'

export interface DiffLineVo {
  type: 'add' | 'remove' | 'same'
  text: string
}

export interface AuditContextItemVo {
  label: string
  value: string
}

export interface AuditRecord {
  id: string
  date: string
  timeUtc: string
  timeShort: string
  operator: string
  operation: string
  operationType: string
  resourceType: string
  resourceTypeKey: string
  resourceId: string
  ip: string
  requestId: string
  userAgent: string
  beforeJson: string | null
  afterJson: string | null
  diffLines: DiffLineVo[]
  context: AuditContextItemVo[]
}

export interface AuditListResult {
  items: AuditRecord[]
  total: number
  filteredText: string
}

export interface AuditOperatorsResult {
  items: SelectOption[]
  operators: string[]
}
