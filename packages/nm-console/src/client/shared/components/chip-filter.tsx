import React from 'react'
import { ChipNode } from './chip-node.js'

export interface ChipFilterItem {
  value: string
  text: string
  dot?: string
}

export function ChipFilter({
  items,
  mode = 'single',
  value,
  allValue = 'all',
  onChange,
}: {
  items?: ChipFilterItem[]
  mode?: 'single' | 'multi'
  value?: string | string[]
  allValue?: string
  onChange?: (value: string | string[]) => void
}) {
  if (!Array.isArray(items)) return null
  const selectedValues = Array.isArray(value)
    ? value
    : typeof value === 'string' && value !== ''
      ? value.split(',')
      : []
  return (
    <>
      {items.map((item) => {
        const selected =
          mode === 'multi'
            ? item.value === allValue
              ? selectedValues.length === 0
              : selectedValues.includes(item.value)
            : (value ?? allValue) === item.value
        return (
          <ChipNode
            key={item.value}
            text={item.text}
            dot={item.dot}
            selected={selected}
            onClick={() => {
              if (mode === 'multi') {
                if (item.value === allValue) {
                  onChange?.([])
                } else {
                  onChange?.(
                    selected
                      ? selectedValues.filter((v) => v !== item.value)
                      : [...selectedValues, item.value],
                  )
                }
              } else {
                onChange?.(selected && item.value !== allValue ? allValue : item.value)
              }
            }}
          />
        )
      })}
    </>
  )
}
