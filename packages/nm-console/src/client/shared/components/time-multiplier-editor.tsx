import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useFormContext } from '@pactor-app/ui'

interface TimeMultiplierItem {
  id: string
  days: string[]
  start: string
  end: string
  rate: string
  scope: 'all' | 'models'
  modelIds: string[]
}

interface ModelOption {
  code?: string
  name?: string
  providerModelId?: string
}

const WEEKDAYS = [
  { value: 'mon', label: '周一' },
  { value: 'tue', label: '周二' },
  { value: 'wed', label: '周三' },
  { value: 'thu', label: '周四' },
  { value: 'fri', label: '周五' },
  { value: 'sat', label: '周六' },
  { value: 'sun', label: '周日' },
]

const DAY_MAP: Record<string, string> = Object.fromEntries(WEEKDAYS.map((day) => [day.value, day.label]))

const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => {
  const hour = Math.floor(index / 2)
  const minute = index % 2 === 0 ? '00' : '30'
  return `${String(hour).padStart(2, '0')}:${minute}`
})

function normalizeItems(raw: unknown): TimeMultiplierItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
    .map((item, index) => ({
      id: typeof item.id === 'string' && item.id !== '' ? item.id : `slot-${index + 1}`,
      days: Array.isArray(item.days) ? item.days.map(String) : [],
      start: typeof item.start === 'string' && item.start !== '' ? item.start : '00:00',
      end: typeof item.end === 'string' && item.end !== '' ? item.end : '01:00',
      rate: typeof item.rate === 'string' || typeof item.rate === 'number' ? String(item.rate) : '1',
      scope: item.scope === 'models' ? 'models' : 'all',
      modelIds: Array.isArray(item.modelIds) ? item.modelIds.map(String) : [],
    }))
}

function periodLabel(item: Pick<TimeMultiplierItem, 'days' | 'start' | 'end'>): string {
  const days = item.days.length === 0 ? '每天' : item.days.map((day) => DAY_MAP[day] ?? day).join('、')
  const crossDay = item.end <= item.start ? '（次日）' : ''
  return `${days} ${item.start} - ${item.end}${crossDay}`
}

/**
 * Structured time-multiplier editor for Pactor Form.
 *
 * Items can target all models ("整体设置") or a multi-selected subset of
 * models ("模型专属设置"); persisted to the form field via FormContext.
 */
export function TimeMultiplierEditor({
  name = 'timeMultipliers',
  models = [],
}: {
  name?: string
  models?: ModelOption[]
}) {
  const form = useFormContext()
  const initialRef = useRef<TimeMultiplierItem[]>(normalizeItems(form?.values?.[name]))
  const [items, setItems] = useState<TimeMultiplierItem[]>(initialRef.current)
  const seqRef = useRef(items.length)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [days, setDays] = useState<string[]>([])
  const [start, setStart] = useState('22:00')
  const [end, setEnd] = useState('06:00')
  const [rate, setRate] = useState('1')
  const [scope, setScope] = useState<'all' | 'models'>('all')
  const [modelIds, setModelIds] = useState<string[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!form) return
    form.registerField(name)
    if (form.values[name] === undefined) form.setValue(name, initialRef.current)
    return () => form.unregisterField(name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name])

  const options = useMemo(
    () =>
      models
        .map((model) => {
          const id = String(model.providerModelId ?? model.code ?? model.name ?? '')
          const label = String(model.name ?? id)
          return { id, label }
        })
        .filter((option) => option.id !== ''),
    [models],
  )

  const commit = (next: TimeMultiplierItem[]): void => {
    setItems(next)
    form?.setValue(name, next)
  }

  const resetForm = (): void => {
    setEditingId(null)
    setDays([])
    setStart('22:00')
    setEnd('06:00')
    setRate('1')
    setScope('all')
    setModelIds([])
    setError('')
  }

  const editItem = (item: TimeMultiplierItem): void => {
    setEditingId(item.id)
    setDays(item.days)
    setStart(item.start)
    setEnd(item.end)
    setRate(item.rate)
    setScope(item.scope)
    setModelIds(item.modelIds)
    setError('')
  }

  const toggleDay = (value: string): void => {
    setDays((prev) => (prev.includes(value) ? prev.filter((day) => day !== value) : [...prev, value]))
  }

  const toggleModel = (id: string): void => {
    setModelIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const saveItem = (): void => {
    const numericRate = Number(rate)
    if (!Number.isFinite(numericRate) || numericRate <= 0) {
      setError('倍率需为大于 0 的数字')
      return
    }
    if (scope === 'models' && modelIds.length === 0) {
      setError('选择「指定模型」时，请至少选择一个模型')
      return
    }
    seqRef.current += 1
    const next: TimeMultiplierItem = {
      id: editingId ?? `slot-${Date.now()}-${seqRef.current}`,
      days: [...days],
      start,
      end,
      rate: String(numericRate),
      scope,
      modelIds: scope === 'models' ? [...modelIds] : [],
    }
    const updated = editingId === null
      ? [...items, next]
      : items.map((item) => (item.id === editingId ? next : item))
    commit(updated)
    resetForm()
  }

  const removeItem = (id: string): void => {
    commit(items.filter((item) => item.id !== id))
    if (editingId === id) resetForm()
  }

  const modelName = (id: string): string => options.find((option) => option.id === id)?.label ?? id
  const overallItems = items.filter((item) => item.scope === 'all')
  const modelItems = items.filter((item) => item.scope === 'models')

  const renderList = (list: TimeMultiplierItem[], emptyText: string): React.ReactNode =>
    list.length === 0 ? (
      <div className="time-multiplier-empty">{emptyText}</div>
    ) : (
      <div className="time-multiplier-list">
        {list.map((item) => (
          <div key={item.id} className="time-multiplier-item">
            <div className="time-multiplier-item-main">
              <div className="time-multiplier-item-period">{periodLabel(item)}</div>
              <div className="time-multiplier-item-meta">
                <span className={`time-multiplier-rate ${Number(item.rate) === 1 ? '' : 'is-adjusted'}`}>
                  ×{item.rate}
                </span>
                {item.scope === 'models' ? (
                  <span className="time-multiplier-models">
                    {item.modelIds.map((id) => (
                      <span key={id} className="time-multiplier-model-tag">{modelName(id)}</span>
                    ))}
                  </span>
                ) : (
                  <span className="time-multiplier-scope">整体生效</span>
                )}
              </div>
            </div>
            <div className="time-multiplier-item-actions">
              <button type="button" className="time-multiplier-link" onClick={() => editItem(item)}>
                编辑
              </button>
              <button type="button" className="time-multiplier-link is-danger" onClick={() => removeItem(item.id)}>
                删除
              </button>
            </div>
          </div>
        ))}
      </div>
    )

  return (
    <div className="time-multiplier-editor">
      <div className="time-multiplier-head">
        <div>
          <div className="time-multiplier-title-row">
            <span className="time-multiplier-title">时段倍率</span>
            <span className="time-multiplier-count">{items.length} 项规则</span>
          </div>
          <p className="time-multiplier-desc">
            时段内调用在价格倍率之外再乘以该时段倍率；命中多个时段按第一个命中的计算。可设置整体规则，也可指定多个模型单独生效。
          </p>
        </div>
      </div>

      <div className="time-multiplier-sections">
        <div className="time-multiplier-section">
          <div className="time-multiplier-section-title">整体设置</div>
          {renderList(overallItems, '暂无整体时段倍率，所有模型默认按价格倍率计算。')}
        </div>
        <div className="time-multiplier-section">
          <div className="time-multiplier-section-title">模型专属设置</div>
          {renderList(modelItems, '暂无模型专属时段倍率。')}
        </div>
      </div>

      <div className="time-multiplier-builder">
        <div className="time-multiplier-builder-step">
          <div className="time-multiplier-step-title">
            <span className="time-multiplier-step-num">1</span>
            <span>选择周期时段</span>
            <span className="time-multiplier-step-hint">不选星期表示每天重复</span>
          </div>
          <div className="time-multiplier-builder-row">
            <div className="time-multiplier-days">
              {WEEKDAYS.map((day) => (
                <button
                  key={day.value}
                  type="button"
                  className={`time-multiplier-day ${days.includes(day.value) ? 'is-active' : ''}`}
                  onClick={() => toggleDay(day.value)}
                >
                  {day.label}
                </button>
              ))}
            </div>
            <div className="time-multiplier-time-range">
              <select value={start} onChange={(event) => setStart(event.target.value)} aria-label="开始时间">
                {TIME_OPTIONS.map((time) => (
                  <option key={time} value={time}>{time}</option>
                ))}
              </select>
              <span>—</span>
              <select value={end} onChange={(event) => setEnd(event.target.value)} aria-label="结束时间">
                {TIME_OPTIONS.map((time) => (
                  <option key={time} value={time}>{time}</option>
                ))}
              </select>
              {end <= start ? <span className="time-multiplier-crossday">次日</span> : null}
            </div>
            <label className="time-multiplier-rate-input">
              <span>倍率</span>
              <input
                value={rate}
                inputMode="decimal"
                placeholder="1"
                onChange={(event) => {
                  setRate(event.target.value)
                  if (error !== '') setError('')
                }}
              />
            </label>
          </div>
        </div>

        <div className="time-multiplier-builder-step">
          <div className="time-multiplier-step-title">
            <span className="time-multiplier-step-num">2</span>
            <span>选择生效模型</span>
          </div>
          <div className="time-multiplier-scope-row">
            <button
              type="button"
              className={`time-multiplier-scope-btn ${scope === 'all' ? 'is-active' : ''}`}
              onClick={() => setScope('all')}
            >
              整体设置（全部模型）
            </button>
            <button
              type="button"
              className={`time-multiplier-scope-btn ${scope === 'models' ? 'is-active' : ''}`}
              onClick={() => setScope('models')}
            >
              指定模型
            </button>
            {scope === 'models' && options.length > 0 ? (
              <button
                type="button"
                className="time-multiplier-link"
                onClick={() => setModelIds(modelIds.length === options.length ? [] : options.map((item) => item.id))}
              >
                {modelIds.length === options.length ? '清空' : '全选'}
              </button>
            ) : null}
          </div>
          {scope === 'models' ? (
            options.length === 0 ? (
              <div className="time-multiplier-empty">当前供应商暂无可选模型。</div>
            ) : (
              <div className="time-multiplier-models-picker">
                {options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`time-multiplier-model-chip ${modelIds.includes(option.id) ? 'is-selected' : ''}`}
                    onClick={() => toggleModel(option.id)}
                  >
                    {modelIds.includes(option.id) ? '✓ ' : ''}
                    {option.label}
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="time-multiplier-empty">对当前供应商全部模型生效。</div>
          )}
        </div>

        {error !== '' ? <div className="time-multiplier-error">{error}</div> : null}

        <div className="time-multiplier-builder-actions">
          <button type="button" className="time-multiplier-add-btn" onClick={saveItem}>
            {editingId === null ? '+ 添加时段' : '保存修改'}
          </button>
          {editingId !== null ? (
            <button type="button" className="time-multiplier-cancel-btn" onClick={resetForm}>
              取消编辑
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
