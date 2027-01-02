/** Shared transport shapes used across console endpoints. */
export interface ChipFilterItem {
  value: string
  text: string
  dot?: string
}

export interface SelectOption {
  value: string
  label: string
}

export interface PageResult<T> {
  items: T[]
  total: number
  page?: number
  pageSize?: number
}

export interface LastTestVo {
  ok: boolean
  detail: string
  time: string
}
