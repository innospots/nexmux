import { ValidationError } from '@comlino/base'
import type { ChipFilterItem } from './domain/vo/common.vo.js'

export function str(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

export function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function bool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  return fallback
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function requireString(record: Record<string, unknown>, field: string): string {
  const value = record[field]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError([{ field, code: 'REQUIRED', message: `${field} is required` }])
  }
  return value.trim()
}

export function splitList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean)
  return str(value)
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function paginate<T>(items: T[], query: Record<string, unknown>, defaultSize = 20): { items: T[]; total: number; page: number; pageSize: number } {
  const total = items.length
  const page = Math.max(1, Math.floor(num(query.page ?? query.pageNo) ?? 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(num(query.pageSize) ?? defaultSize)))
  const start = (page - 1) * pageSize
  return { items: items.slice(start, start + pageSize), total, page, pageSize }
}

export function includesText(haystack: Array<string | undefined>, keyword: string): boolean {
  if (!keyword) return true
  const needle = keyword.toLowerCase()
  return haystack.some((value) => (value ?? '').toLowerCase().includes(needle))
}

export function countBy<T>(items: T[], keyOf: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) {
    const key = keyOf(item)
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

export function commaNumber(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

export function compactNumber(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

export function chips(values: Array<{ value: string; text: string; dot?: string }>): ChipFilterItem[] {
  return values.map((item) => ({ ...item }))
}
