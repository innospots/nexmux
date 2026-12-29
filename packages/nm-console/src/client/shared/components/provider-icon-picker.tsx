import React, { useEffect, useRef, useState } from 'react'
import { Icon, useFormContext } from '@pactor-app/ui'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

const BUILTIN_ICONS = [
  'sparkles', 'zap', 'brain', 'rocket', 'globe', 'moon', 'cloud', 'layers',
  'database', 'gauge', 'code', 'terminal', 'shield', 'star', 'sun', 'image',
  'package', 'palette', 'settings', 'key', 'lock', 'unlock', 'link', 'share',
  'users', 'user', 'message', 'mail', 'bell', 'bookmark', 'briefcase', 'building',
  'calendar', 'camera', 'chart', 'chat', 'clock', 'coffee', 'copy', 'download',
  'eye', 'file', 'filter', 'flag', 'folder', 'funnel', 'grid', 'heart',
  'history', 'home', 'inbox', 'info', 'languages', 'list', 'music', 'phone',
  'pin', 'search', 'send', 'table', 'tag', 'trash', 'upload', 'video',
  'warning', 'x', 'check', 'edit', 'pencil', 'play', 'pause', 'plus',
]

const ICON_LABELS: Record<string, string> = {
  sparkles: '星芒',
  zap: '闪电',
  brain: '智能',
  rocket: '火箭',
  globe: '地球',
  moon: '月亮',
  cloud: '云',
  layers: '聚合',
  database: '数据',
  gauge: '仪表',
  code: '代码',
  terminal: '终端',
  shield: '安全',
  star: '星标',
  sun: '太阳',
  image: '图片',
  package: '包',
  palette: '调色板',
  settings: '设置',
  key: '密钥',
  lock: '锁',
  unlock: '解锁',
  link: '链接',
  share: '分享',
  users: '团队',
  user: '用户',
  message: '消息',
  mail: '邮件',
  bell: '通知',
  bookmark: '书签',
  briefcase: '公文包',
  building: '建筑',
  calendar: '日历',
  camera: '相机',
  chart: '图表',
  chat: '对话',
  clock: '时钟',
  coffee: '咖啡',
  copy: '复制',
  download: '下载',
  eye: '查看',
  file: '文件',
  filter: '筛选',
  flag: '旗帜',
  folder: '文件夹',
  funnel: '漏斗',
  grid: '网格',
  heart: '喜欢',
  history: '历史',
  home: '首页',
  inbox: '收件箱',
  info: '信息',
  languages: '语言',
  list: '列表',
  music: '音乐',
  phone: '电话',
  pin: '固定',
  search: '搜索',
  send: '发送',
  table: '表格',
  tag: '标签',
  trash: '删除',
  upload: '上传',
  video: '视频',
  warning: '警告',
  x: '关闭',
  check: '完成',
  edit: '编辑',
  pencil: '铅笔',
  play: '播放',
  pause: '暂停',
  plus: '新增',
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  const payload = (await response.json().catch(() => ({}))) as Envelope<T>
  if (!response.ok || payload.success === false) {
    throw new Error(payload.message ?? `请求失败（HTTP ${response.status}）`)
  }
  return payload.data as T
}

/**
 * Icon picker with two setting methods:
 * 1) pick from the built-in provider icon library (searchable dropdown grid);
 * 2) auto-fetch an icon based on the current Base URL.
 * Works controlled (create form) and via Pactor FormContext (`name` field).
 */
export function ProviderIconPicker({
  value,
  onChange,
  baseUrl,
  name = 'icon',
}: {
  value?: string
  onChange?: (icon: string) => void
  baseUrl?: string
  name?: string
}) {
  const form = useFormContext()
  const controlled = value !== undefined || onChange !== undefined
  const [localIcon, setLocalIcon] = useState<string>(value ?? 'sparkles')
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'menu' | 'library'>('menu')
  const [iconSearch, setIconSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  const formValue = form?.values?.[name]
  const currentIcon = controlled
    ? (value ?? 'sparkles')
    : typeof formValue === 'string' && formValue !== ''
      ? formValue
      : localIcon

  useEffect(() => {
    if (!form || controlled) return
    form.registerField(name)
    if (form.values[name] === undefined) form.setValue(name, localIcon)
    return () => form.unregisterField(name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, controlled])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
        setMode('menu')
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  const applyIcon = (icon: string): void => {
    if (controlled) {
      onChange?.(icon)
    } else {
      setLocalIcon(icon)
      form?.setValue(name, icon)
    }
  }

  const resolvedBaseUrl =
    baseUrl ?? (typeof form?.values?.baseUrl === 'string' ? (form.values.baseUrl as string) : '')

  const autoFetchIcon = async (): Promise<void> => {
    const url = resolvedBaseUrl.trim()
    if (url === '') {
      setError('请先填写 Base URL，再自动获取图标')
      setMessage('')
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await requestJson<{ icon: string; detail: string }>('/api/d/ops/provider-fetch-icon', {
        method: 'POST',
        body: JSON.stringify({ baseUrl: url }),
      })
      applyIcon(result.icon)
      setMessage(`已自动设置图标：${ICON_LABELS[result.icon] ?? result.icon}`)
      setOpen(false)
      setMode('menu')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const allIcons = BUILTIN_ICONS.includes(currentIcon)
    ? BUILTIN_ICONS
    : [currentIcon, ...BUILTIN_ICONS]
  const keyword = iconSearch.trim().toLowerCase()
  const filteredIcons =
    keyword === ''
      ? allIcons
      : allIcons.filter((icon) => {
          const label = ICON_LABELS[icon] ?? ''
          return icon.toLowerCase().includes(keyword) || label.includes(keyword)
        })

  return (
    <div className="icon-picker" ref={rootRef}>
      <div className="icon-picker-head">
        <div className="icon-picker-preview" aria-hidden="true">
          <Icon name={currentIcon} size={24} />
        </div>
        <div className="icon-picker-info">
          <div className="icon-picker-label">供应商图标</div>
          <div className="icon-picker-current">
            当前：{ICON_LABELS[currentIcon] ?? currentIcon}
            <span className="icon-picker-code">{currentIcon}</span>
          </div>
        </div>
        <button
          type="button"
          className={`icon-picker-trigger ${open ? 'is-open' : ''}`}
          aria-expanded={open}
          onClick={() => {
            setOpen((prev) => !prev)
            setMode('menu')
            setIconSearch('')
            setError('')
          }}
        >
          设置图标
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>

      {open ? (
        <div className="icon-picker-panel" role="dialog" aria-label="选择图标设置方式">
          {mode === 'menu' ? (
            <>
              <div className="icon-picker-panel-title">选择图标设置方式</div>
              <button
                type="button"
                className="icon-picker-option"
                onClick={() => {
                  setMode('library')
                  setIconSearch('')
                }}
              >
                <span className="icon-picker-option-icon">
                  <Icon name="grid" size={16} />
                </span>
                <span className="icon-picker-option-text">
                  <strong>从已有供应商库选择</strong>
                  <small>从内置图标库中选择图标，支持搜索</small>
                </span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
              <button
                type="button"
                className="icon-picker-option"
                disabled={busy}
                onClick={() => void autoFetchIcon()}
              >
                <span className="icon-picker-option-icon">
                  <Icon name="sparkles" size={16} />
                </span>
                <span className="icon-picker-option-text">
                  <strong>{busy ? '正在自动获取图标…' : '自动获取图标'}</strong>
                  <small>根据当前供应商信息自动匹配图标</small>
                </span>
              </button>
            </>
          ) : (
            <>
              <div className="icon-picker-library-head">
                <button
                  type="button"
                  className="icon-picker-back"
                  onClick={() => setMode('menu')}
                >
                  ‹ 返回
                </button>
                <span className="icon-picker-panel-title">从已有供应商库选择</span>
                <span className="icon-picker-library-count">{filteredIcons.length} 个图标</span>
              </div>
              <input
                className="icon-picker-search"
                value={iconSearch}
                placeholder="搜索图标名称，例如 云、星、终端…"
                onChange={(event) => setIconSearch(event.target.value)}
              />
              {filteredIcons.length === 0 ? (
                <div className="icon-picker-empty">没有匹配的图标</div>
              ) : (
                <div className="icon-picker-grid">
                  {filteredIcons.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      title={ICON_LABELS[icon] ?? icon}
                      aria-label={ICON_LABELS[icon] ?? icon}
                      className={`icon-picker-tile ${icon === currentIcon ? 'is-selected' : ''}`}
                      onClick={() => {
                        applyIcon(icon)
                        setMessage(`已设置图标：${ICON_LABELS[icon] ?? icon}`)
                        setError('')
                        setOpen(false)
                        setMode('menu')
                      }}
                    >
                      <Icon name={icon} size={18} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      ) : null}

      {message !== '' ? <div className="icon-picker-message">{message}</div> : null}
      {error !== '' ? <div className="icon-picker-error">{error}</div> : null}
    </div>
  )
}
