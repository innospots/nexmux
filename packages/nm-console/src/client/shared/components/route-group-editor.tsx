import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOptionalRenderer } from '@pactor-app/ui'
import { csrfFetch } from '../http.js'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface ModelOption {
  code: string
  name: string
  providerName: string
  providerCode: string
  contextLabel: string
  status: string
}

interface RouteMember {
  id: string
  modelCode: string
  modelName: string
  providerSummary: string
  enabled: boolean
  reasoningMode: string
  contextLabel: string
  note: string
  passthrough: string
}

interface RuleCondition {
  id: string
  type: string
  typeLabel: string
  value: string
}

interface RouteRule {
  id: string
  conditions: RuleCondition[]
  targetModelCodes: string[]
}

interface RouteConfig {
  remark: string
  exposeMembers: boolean
  modelListMode: 'also_members' | 'group_only'
  patterns: string[]
  members: RouteMember[]
  rules: RouteRule[]
  intentModelCodes: string[]
  strategy: string
  strategyLabel: string
  rateLimitBehavior: string
  memberFullBehavior: string
  firstTokenTimeout: string
  firstTokenTimeoutCustom: string
  allBusyWait: string
  maxConcurrent: string
  contextWindowMode: string
  contextWindowCustom: string
  compressionThreshold: string
  maxOutput: string
  sessionStickiness: string
  audit: boolean
  privacy: string
  reasoningEffort: string
  imageMode: string
  intentConfidence: string
  tierMode: string
  tierModeCustom: string
}

interface RouteDetail {
  id: string
  code: string
  name: string
  description: string
  alias: string
  status: 'enabled' | 'disabled' | 'draft'
  strategy: string
  strategyLabel: string
  groupConfig?: RouteConfig
}

interface RouteTemplateRule {
  conditions: Array<{ type?: string; value?: string }>
  targetModelCodes: string[]
}

interface RouteTemplate {
  id: string
  name: string
  description: string
  badge?: string
  strategy: string
  strategyLabel: string
  defaultName: string
  defaultAlias: string
  remark: string
  memberModelCodes: string[]
  exposeMembers: boolean
  tags?: string[]
  imageMode?: string
  rules?: RouteTemplateRule[]
  intentModelCodes?: string[]
}

const STRATEGIES = [
  { value: 'quota_first', label: '额度优先', desc: '优先使用仍有免费额度或剩余额度充足的成员。' },
  { value: 'sequential', label: '按顺序', desc: '按成员列表从上到下依次尝试；第一个可用即返回，失败则换下一个。' },
  { value: 'use_then_switch', label: '用完再换', desc: '当前成员额度用完后，再切换到下一个成员。' },
  { value: 'use_until_expire', label: '到期前逐个用完', desc: '在额度到期前逐个使用成员，到期后才切换。' },
  { value: 'round_robin', label: '轮流', desc: '每次请求按列表顺序轮流分发到下一个可用成员。' },
  { value: 'least_used', label: '用量少的优先', desc: '优先选择当前周期内用量最少的成员。' },
  { value: 'expire_first', label: '到期前用完', desc: '优先使用即将到期的额度，减少浪费。' },
  { value: 'free_first', label: '免费优先', desc: '优先使用免费模型/免费额度，再使用付费成员。' },
  { value: 'speed_first', label: '速度优先', desc: '优先选择近期响应延迟最低的成员。' },
  { value: 'cheapest_first', label: '最便宜优先', desc: '优先选择单价与成本最低的成员。' },
  { value: 'free_expire_first', label: '免费额度先到期先用', desc: '免费额度按到期时间先后优先消耗。' },
  { value: 'free_then_cheapest', label: '先免费，再最便宜', desc: '先消耗免费额度，付费部分选择最便宜的成员。' },
  { value: 'small_context_first', label: '小上下文优先', desc: '优先选择上下文窗口较小的成员，控制成本与延迟。' },
  { value: 'weighted', label: '按权重', desc: '按成员权重比例分配请求流量。' },
  { value: 'manual', label: '手动', desc: '仅按成员顺序手动指定的成员处理请求。' },
]

const CONDITION_TYPES = [
  { type: 'intent', label: '意图是', placeholder: '如 规划、设计，或需要深入思考的难题' },
  { type: 'message_content', label: '消息内容', placeholder: '如 包含 标题' },
  { type: 'system_prompt', label: '系统提示词内容', placeholder: '如 包含 角色设定' },
  { type: 'last_user_message', label: '最后一条用户消息', placeholder: '如 包含 代码' },
  { type: 'conversation_length', label: '对话长度', placeholder: '如 > 10 轮 或 < 2000 tokens' },
  { type: 'has_image', label: '带图片', placeholder: '是 / 否' },
  { type: 'reasoning_effort', label: '推理强度', placeholder: '如 high' },
  { type: 'compressed_context', label: '压缩上下文时', placeholder: '是 / 否' },
  { type: 'agent', label: 'Agent', placeholder: '如 Codex、Claude Code' },
  { type: 'subagent', label: '子代理', placeholder: '是 / 否' },
  { type: 'rejected', label: '被拒答过', placeholder: '如 是' },
  { type: 'project_folder', label: '项目文件夹', placeholder: '如 /workspace/app' },
  { type: 'not_in_folder', label: '不在文件夹', placeholder: '如 /workspace/app' },
  { type: 'time_slot', label: '时段', placeholder: '如 22:00-06:00' },
]

const MODULE_BASE = '/console'

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === MODULE_BASE || href.startsWith(`${MODULE_BASE}/`)) return href
  return `${MODULE_BASE}${href}`
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await csrfFetch(url, {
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

function defaultConfig(): RouteConfig {
  return {
    remark: '',
    exposeMembers: false,
    modelListMode: 'group_only',
    patterns: [],
    members: [],
    rules: [],
    intentModelCodes: [],
    strategy: 'quota_first',
    strategyLabel: '额度优先',
    rateLimitBehavior: '默认',
    memberFullBehavior: '换下一个成员',
    firstTokenTimeout: '默认',
    firstTokenTimeoutCustom: '',
    allBusyWait: '默认',
    maxConcurrent: '不限制',
    contextWindowMode: '最大模型的',
    contextWindowCustom: '',
    compressionThreshold: '默认',
    maxOutput: '默认',
    sessionStickiness: '自动',
    audit: false,
    privacy: '跟随各供应商',
    reasoningEffort: '按 Agent',
    imageMode: '只告诉张数',
    intentConfidence: '40',
    tierMode: '成员共有',
    tierModeCustom: '',
  }
}

function slugify(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function memberFromOption(option: ModelOption): RouteMember {
  return {
    id: option.code,
    modelCode: option.code,
    modelName: option.name,
    providerSummary: `${option.providerName} · ${option.code.split('~').pop() ?? option.code}`,
    enabled: true,
    reasoningMode: '跟随路由组推理',
    contextLabel: option.contextLabel,
    note: '',
    passthrough: '任意账号',
  }
}

/** Segmented option group used instead of select dropdowns in route settings. */
function OptionGroup({
  value,
  options,
  onChange,
}: {
  value: string
  options: string[]
  onChange: (value: string) => void
}) {
  return (
    <div className="rg-segmented" role="group">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={value === option ? 'is-active' : ''}
          aria-pressed={value === option}
          onClick={() => onChange(option)}
        >
          {option}
        </button>
      ))}
    </div>
  )
}

/** Two-column setting block: label + control + usage description. */
function Setting({
  label,
  description,
  children,
}: {
  label: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="rg-setting">
      <div className="rg-setting-label">{label}</div>
      <div className="rg-setting-control">{children}</div>
      <p className="rg-setting-desc">{description}</p>
    </div>
  )
}

/**
 * Route (model group) editor: basic info with external model ID, member models,
 * request dispatch rules and routing strategy settings.
 */
export function RouteGroupEditor({ code: initialCode }: { code?: string }) {
  const renderer = useOptionalRenderer()
  const isEdit = typeof initialCode === 'string' && initialCode !== ''
  const [options, setOptions] = useState<ModelOption[]>([])
  const [name, setName] = useState('')
  const [remark, setRemark] = useState('')
  const [routeId, setRouteId] = useState('')
  const [idTouched, setIdTouched] = useState(false)
  const [config, setConfig] = useState<RouteConfig>(defaultConfig)
  const [patternsText, setPatternsText] = useState('')
  const [addModelCode, setAddModelCode] = useState('')
  const [intentPickerOpen, setIntentPickerOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [testedMembers, setTestedMembers] = useState<Record<string, { ok: boolean; detail: string }>>({})
  const [testingMember, setTestingMember] = useState<string | null>(null)
  const loadedEditRef = useRef(false)
  const templateAppliedRef = useRef(false)
  const templateId = !isEdit && typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('template') ?? ''
    : ''
  const [template, setTemplate] = useState<RouteTemplate | null>(null)
  const [usedRouteKeys, setUsedRouteKeys] = useState<string[]>([])

  const navigate = useCallback(
    (href: string): void => {
      const to = withModuleBase(href)
      if (renderer === null) {
        window.location.assign(to)
        return
      }
      void renderer.engine.execute({ action: 'navigate', params: { to } })
    },
    [renderer],
  )

  useEffect(() => {
    void (async () => {
      try {
        const res = await requestJson<{ items: ModelOption[] }>('/api/d/route-member-options')
        setOptions(res.items)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [])

  useEffect(() => {
    if (templateId === '') return
    let cancelled = false
    void (async () => {
      try {
        const res = await requestJson<{ items: RouteTemplate[] }>('/api/d/route-templates')
        const found = res.items.find((item) => item.id === templateId)
        if (cancelled) return
        if (found === undefined) {
          setError(`未找到路由模板：${templateId}`)
          return
        }
        setTemplate(found)
        try {
          const routes = await requestJson<{ items: Array<{ code: string; alias?: string }> }>('/api/d/routes?page=1&pageSize=100')
          if (!cancelled) {
            setUsedRouteKeys(routes.items.flatMap((route) => [route.code, route.alias ?? '']).filter(Boolean))
          }
        } catch {
          if (!cancelled) setUsedRouteKeys([])
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [templateId])

  useEffect(() => {
    if (isEdit || template === null || templateAppliedRef.current || options.length === 0) return
    templateAppliedRef.current = true
    const optionByCode = new Map(options.map((option) => [option.code, option]))
    const members = template.memberModelCodes
      .map((code) => optionByCode.get(code))
      .filter((option): option is ModelOption => option !== undefined)
      .map(memberFromOption)
    if (members.length === 0) {
      const fallback = options.find((option) => option.status === 'enabled') ?? options[0]
      if (fallback !== undefined) members.push(memberFromOption(fallback))
    }
    const memberCodes = new Set(members.map((member) => member.modelCode))
    const rules: RouteRule[] = (template.rules ?? [])
      .map((rule, index) => {
        const targetModelCodes = rule.targetModelCodes.filter((code) => memberCodes.has(code))
        return {
          id: `rule-template-${index + 1}`,
          conditions: rule.conditions.map((cond, condIndex) => {
            const meta = CONDITION_TYPES.find((item) => item.type === cond.type) ?? CONDITION_TYPES[0]!
            return {
              id: `cond-template-${index + 1}-${condIndex + 1}`,
              type: meta.type,
              typeLabel: meta.label,
              value: cond.value ?? '',
            }
          }),
          targetModelCodes,
        }
      })
      .filter((rule) => rule.conditions.length > 0 && rule.targetModelCodes.length > 0)
    const baseAlias = template.defaultAlias || slugify(template.defaultName) || `route-${Date.now().toString().slice(-4)}`
    const used = new Set(usedRouteKeys)
    let alias = baseAlias
    let suffix = 2
    while (used.has(alias)) {
      alias = `${baseAlias}-${suffix}`
      suffix += 1
    }
    setConfig({
      ...defaultConfig(),
      members,
      rules,
      intentModelCodes: (template.intentModelCodes ?? []).filter((code) => memberCodes.has(code)),
      strategy: template.strategy,
      strategyLabel: template.strategyLabel,
      exposeMembers: template.exposeMembers === true,
      modelListMode: template.exposeMembers === true ? 'also_members' : 'group_only',
      imageMode: template.imageMode ?? '只告诉张数',
    })
    setRemark(template.remark ?? template.description ?? '')
    setName(template.defaultName)
    setRouteId(alias)
    setIdTouched(true)
    setPatternsText('')
    setError('')
    setMessage(`已按模板「${template.name}」预填配置，可继续调整后保存。`)
  }, [isEdit, template, options, usedRouteKeys])

  useEffect(() => {
    if (!isEdit || loadedEditRef.current) return
    loadedEditRef.current = true
    void (async () => {
      try {
        const detail = await requestJson<RouteDetail>(`/api/d/routes/${encodeURIComponent(initialCode!)}`)
        setName(detail.name ?? '')
        const gc = detail.groupConfig ?? defaultConfig()
        const merged: RouteConfig = {
          ...defaultConfig(),
          ...gc,
          rules: (gc.rules ?? []).map((rule) => {
            const legacy = rule as unknown as { targetModelCode?: string; targetModelCodes?: string[] }
            return {
              id: rule.id,
              conditions: rule.conditions ?? [],
              targetModelCodes: Array.isArray(legacy.targetModelCodes)
                ? legacy.targetModelCodes
                : legacy.targetModelCode
                  ? [legacy.targetModelCode]
                  : [],
            }
          }),
        }
        setConfig(merged)
        setRemark(gc.remark ?? detail.description ?? '')
        setRouteId(detail.alias || detail.code)
        setIdTouched(true)
        setPatternsText(Array.isArray(gc.patterns) ? gc.patterns.join(', ') : '')
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [isEdit, initialCode])

  const updateConfig = <K extends keyof RouteConfig>(key: K, value: RouteConfig[K]): void => {
    setConfig((prev) => ({ ...prev, [key]: value }))
  }

  const handleNameChange = (value: string): void => {
    setName(value)
    if (!idTouched) {
      const slug = slugify(value)
      setRouteId(slug !== '' ? slug : value.trim() === '' ? '' : `route-${Date.now().toString().slice(-4)}`)
    }
  }

  const availableModels = useMemo(
    () => options.filter((option) => !config.members.some((member) => member.modelCode === option.code)),
    [options, config.members],
  )

  const addMember = (): void => {
    const option = options.find((item) => item.code === addModelCode)
    if (option === undefined) {
      setError('请选择要添加的模型')
      return
    }
    const member = memberFromOption(option)
    updateConfig('members', [...config.members, member])
    setAddModelCode('')
    setError('')
  }

  const removeMember = (modelCode: string): void => {
    updateConfig('members', config.members.filter((member) => member.modelCode !== modelCode))
    updateConfig(
      'rules',
      config.rules.map((rule) => ({
        ...rule,
        targetModelCodes: rule.targetModelCodes.filter((code) => code !== modelCode),
      })),
    )
    updateConfig(
      'intentModelCodes',
      config.intentModelCodes.filter((code) => code !== modelCode),
    )
  }

  const toggleMember = (modelCode: string): void => {
    updateConfig(
      'members',
      config.members.map((member) =>
        member.modelCode === modelCode ? { ...member, enabled: !member.enabled } : member,
      ),
    )
  }

  const moveMember = (index: number, delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= config.members.length) return
    const next = [...config.members]
    const current = next[index]!
    next[index] = next[target]!
    next[target] = current
    updateConfig('members', next)
  }

  const testMember = (member: RouteMember): void => {
    setTestingMember(member.modelCode)
    void (async () => {
      try {
        const providerCode = member.modelCode.split('~')[0] ?? ''
        const upstreamId = member.modelCode.split('~')[1] ?? member.modelCode
        const res = await requestJson<{ ok: boolean; detail: string }>(
          `/api/d/providers/${encodeURIComponent(providerCode)}/models-check`,
          { method: 'POST', body: JSON.stringify({ modelId: upstreamId }) },
        )
        setTestedMembers((prev) => ({ ...prev, [member.modelCode]: { ok: res.ok, detail: res.detail } }))
      } catch (e) {
        setTestedMembers((prev) => ({
          ...prev,
          [member.modelCode]: { ok: false, detail: e instanceof Error ? e.message : String(e) },
        }))
      } finally {
        setTestingMember(null)
      }
    })()
  }

  const addRule = (): void => {
    const id = `rule-${Date.now()}-${config.rules.length + 1}`
    const firstTarget = config.members.find((member) => member.enabled)?.modelCode ?? config.members[0]?.modelCode ?? ''
    updateConfig('rules', [
      ...config.rules,
      {
        id,
        conditions: [
          { id: `cond-${Date.now()}-1`, type: 'intent', typeLabel: '意图是', value: '' },
        ],
        targetModelCodes: firstTarget === '' ? [] : [firstTarget],
      },
    ])
    if (config.members.length > 1 && config.intentModelCodes.length === 0 && firstTarget !== '') {
      updateConfig('intentModelCodes', [firstTarget])
    }
  }

  const addRuleTarget = (ruleId: string): void => {
    updateConfig(
      'rules',
      config.rules.map((rule) =>
        rule.id === ruleId ? { ...rule, targetModelCodes: [...rule.targetModelCodes, ''] } : rule,
      ),
    )
  }

  const updateRuleTarget = (ruleId: string, index: number, code: string): void => {
    updateConfig(
      'rules',
      config.rules.map((rule) =>
        rule.id === ruleId
          ? { ...rule, targetModelCodes: rule.targetModelCodes.map((item, i) => (i === index ? code : item)) }
          : rule,
      ),
    )
  }

  const removeRuleTarget = (ruleId: string, index: number): void => {
    updateConfig(
      'rules',
      config.rules.map((rule) =>
        rule.id === ruleId
          ? { ...rule, targetModelCodes: rule.targetModelCodes.filter((_, i) => i !== index) }
          : rule,
      ),
    )
  }

  const updateRule = (ruleId: string, patch: Partial<RouteRule>): void => {
    updateConfig('rules', config.rules.map((rule) => (rule.id === ruleId ? { ...rule, ...patch } : rule)))
  }

  const addCondition = (ruleId: string): void => {
    updateConfig(
      'rules',
      config.rules.map((rule) =>
        rule.id === ruleId
          ? {
              ...rule,
              conditions: [
                ...rule.conditions,
                { id: `cond-${Date.now()}-${rule.conditions.length + 1}`, type: 'intent', typeLabel: '意图是', value: '' },
              ],
            }
          : rule,
      ),
    )
  }

  const updateCondition = (ruleId: string, condId: string, patch: Partial<RuleCondition>): void => {
    updateConfig(
      'rules',
      config.rules.map((rule) =>
        rule.id === ruleId
          ? {
              ...rule,
              conditions: rule.conditions.map((cond) => (cond.id === condId ? { ...cond, ...patch } : cond)),
            }
          : rule,
      ),
    )
  }

  const removeCondition = (ruleId: string, condId: string): void => {
    updateConfig(
      'rules',
      config.rules.map((rule) =>
        rule.id === ruleId ? { ...rule, conditions: rule.conditions.filter((cond) => cond.id !== condId) } : rule,
      ),
    )
  }

  const removeRule = (ruleId: string): void => {
    updateConfig('rules', config.rules.filter((rule) => rule.id !== ruleId))
  }

  const save = (publish: boolean): void => {
    void (async () => {
      if (name.trim() === '') {
        setError('请填写名称')
        return
      }
      if (routeId.trim() === '') {
        setError('请填写 ID（作为对外模型 ID 使用）')
        return
      }
      if (config.members.length === 0) {
        setError('请至少添加一个模型成员')
        return
      }
      setBusy(publish ? 'publish' : 'save')
      setError('')
      setMessage('')
      try {
        const strategyMeta = STRATEGIES.find((item) => item.value === config.strategy)
        const members = config.members.map((member) => ({ ...member, id: member.modelCode }))
        const payload = {
          code: routeId.trim(),
          routeCode: routeId.trim(),
          alias: routeId.trim(),
          name: name.trim(),
          displayName: name.trim(),
          remark: remark.trim(),
          description: remark.trim(),
          candidates: members.map((member, index) => ({
            modelCode: member.modelCode,
            modelName: member.modelName,
            providerSummary: member.providerSummary,
            status: member.enabled ? 'enabled' : 'disabled',
            weight: Math.max(1, Math.round(100 / Math.max(1, members.length))),
            priority: `P${Math.min(index, 9)}`,
          })),
          groupConfig: {
            ...config,
            remark: remark.trim(),
            exposeMembers: config.exposeMembers,
            modelListMode: config.exposeMembers ? 'also_members' : 'group_only',
            patterns: patternsText
              .split(/[,，\n]/)
              .map((item) => item.trim())
              .filter(Boolean),
            members,
            strategy: config.strategy,
            strategyLabel: strategyMeta?.label ?? config.strategyLabel,
          },
        }
        const saved = await requestJson<{ code: string }>(
          isEdit
            ? `/api/d/ops/route-save?code=${encodeURIComponent(initialCode!)}`
            : '/api/d/ops/route-create',
          { method: 'POST', body: JSON.stringify(payload) },
        )
        const finalCode = saved.code || routeId.trim()
        if (publish) {
          await requestJson(`/api/d/ops/route-publish?code=${encodeURIComponent(finalCode)}`, {
            method: 'POST',
            body: '{}',
          })
        }
        setMessage(publish ? '路由已保存并启用。' : '路由草稿已保存。')
        navigate(`/routes/${encodeURIComponent(finalCode)}`)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy('')
      }
    })()
  }

  const strategyMeta = STRATEGIES.find((item) => item.value === config.strategy)

  return (
    <div className="rg-editor">
      {error !== '' ? <div className="rg-banner is-error">{error}</div> : null}
      {message !== '' ? <div className="rg-banner is-ok">{message}</div> : null}

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">基础信息</h3>
            <p className="rg-card-desc">ID 即对外模型 ID，用于 /v1/models 与模型调用；客户端看到的模型名就是该 ID。</p>
          </div>
        </div>
        <div className="rg-grid-2">
          <label className="rg-field">
            <span>名称</span>
            <input
              className="rg-input"
              value={name}
              placeholder="例如 DeepSeek V4.1 Flash 1214"
              onChange={(event) => handleNameChange(event.target.value)}
            />
          </label>
          <label className="rg-field">
            <span>备注</span>
            <input
              className="rg-input"
              value={remark}
              placeholder="可选，例如：给工作密钥用"
              onChange={(event) => setRemark(event.target.value)}
            />
          </label>
          <label className="rg-field rg-col-span">
            <span>
              ID <em>对外模型 ID</em>
            </span>
            <input
              className="rg-input rg-mono"
              value={routeId}
              placeholder="auto-deepseek-v4-1-flash-1214"
              onChange={(event) => {
                setRouteId(event.target.value)
                setIdTouched(true)
              }}
            />
            <small className="rg-hint">客户端调用时 model 字段填写该 ID；不填写时按名称自动生成。</small>
          </label>
        </div>
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">模型成员</h3>
            <p className="rg-card-desc">从已接入的模型列表中选择本路由的成员；排在第一位的模型决定本组对外的基础能力，按顺序模式下从上往下尝试。</p>
          </div>
          <span className="rg-count">{config.members.length} 个成员</span>
        </div>

        {config.members.length === 0 ? (
          <div className="rg-empty">还没有模型成员。请在下方选择模型并点击「添加模型」。</div>
        ) : (
          <div className="rg-member-list">
            {config.members.map((member, index) => {
              const check = testedMembers[member.modelCode]
              return (
                <div key={member.modelCode} className={`rg-member ${member.enabled ? '' : 'is-off'}`}>
                  <span className="rg-member-order">{index + 1}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={member.enabled}
                    aria-label={`${member.enabled ? '停用' : '启用'}成员 ${member.modelName}`}
                    className={`rg-switch ${member.enabled ? 'is-on' : ''}`}
                    onClick={() => toggleMember(member.modelCode)}
                  >
                    <span className="rg-switch-thumb" />
                  </button>
                  <div className="rg-member-main">
                    <div className="rg-member-name">{member.modelName}</div>
                    <div className="rg-member-provider">{member.providerSummary}</div>
                  </div>
                  <div className="rg-member-tags">
                    <span className="rg-tag">{member.reasoningMode}</span>
                    <span className="rg-tag">{member.contextLabel}</span>
                    <span className="rg-tag">{member.passthrough}</span>
                  </div>
                  <div className="rg-member-actions">
                    <button
                      type="button"
                      className={`rg-link ${check?.ok === true ? 'is-ok' : check?.ok === false ? 'is-fail' : ''}`}
                      disabled={testingMember === member.modelCode}
                      onClick={() => testMember(member)}
                    >
                      {testingMember === member.modelCode ? '测试中…' : check?.ok === true ? '✓ 可用' : check?.ok === false ? '✕ 不可用' : '测试'}
                    </button>
                    <button type="button" className="rg-icon-btn" aria-label="上移" disabled={index === 0} onClick={() => moveMember(index, -1)}>↑</button>
                    <button type="button" className="rg-icon-btn" aria-label="下移" disabled={index === config.members.length - 1} onClick={() => moveMember(index, 1)}>↓</button>
                    <button type="button" className="rg-link is-danger" onClick={() => removeMember(member.modelCode)}>移除</button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="rg-add-row">
          <select
            className="rg-select rg-grow"
            value={addModelCode}
            onChange={(event) => setAddModelCode(event.target.value)}
          >
            <option value="">{availableModels.length === 0 ? '没有更多可添加的模型' : '选择要添加的模型…'}</option>
            {availableModels.map((option) => (
              <option key={option.code} value={option.code}>
                {option.name}（{option.providerName} · {option.contextLabel}）
              </option>
            ))}
          </select>
          <button type="button" className="rg-btn rg-btn-ghost" onClick={addMember} disabled={availableModels.length === 0}>
            + 添加模型
          </button>
        </div>
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">分发规则</h3>
            <p className="rg-card-desc">按设定的条件匹配请求（支持请求体字段、系统提示词、最后一条用户消息、消息内容、Agent、时段等），命中后分发到指定模型。</p>
          </div>
          <span className="rg-count">{config.rules.length} 条规则</span>
        </div>
        {config.rules.length === 0 ? (
          <div className="rg-empty">暂无规则；未命中规则时按下方路由策略在成员中选择。</div>
        ) : (
          <div className="rg-rule-list">
            {config.rules.map((rule, ruleIndex) => (
              <div key={rule.id} className="rg-rule">
                <div className="rg-rule-index">{ruleIndex + 1}</div>
                <div className="rg-rule-body">
                  <div className="rg-rule-conditions">
                    {rule.conditions.map((cond) => {
                      const meta = CONDITION_TYPES.find((item) => item.type === cond.type)
                      return (
                        <div key={cond.id} className="rg-condition">
                          <select
                            className="rg-select rg-condition-type"
                            aria-label="条件类型"
                            value={cond.type}
                            onChange={(event) => {
                              const nextType = event.target.value
                              const nextMeta = CONDITION_TYPES.find((item) => item.type === nextType)
                              updateCondition(rule.id, cond.id, {
                                type: nextType,
                                typeLabel: nextMeta?.label ?? nextType,
                              })
                            }}
                          >
                            {CONDITION_TYPES.map((item) => (
                              <option key={item.type} value={item.type}>{item.label}</option>
                            ))}
                          </select>
                          <input
                            className="rg-input"
                            aria-label="条件值"
                            value={cond.value}
                            placeholder={meta?.placeholder ?? '输入条件值'}
                            onChange={(event) => updateCondition(rule.id, cond.id, { value: event.target.value })}
                          />
                          {rule.conditions.length > 1 ? (
                            <button type="button" className="rg-icon-btn" aria-label="删除条件" onClick={() => removeCondition(rule.id, cond.id)}>×</button>
                          ) : null}
                        </div>
                      )
                    })}
                    <button type="button" className="rg-link rg-rule-add" onClick={() => addCondition(rule.id)}>+ 添加条件</button>
                  </div>

                  <span className="rg-rule-arrow" aria-hidden="true">→</span>

                  <div className="rg-rule-targets">
                    {rule.targetModelCodes.length === 0 ? (
                      <div className="rg-rule-target-empty">尚未选择目标模型</div>
                    ) : (
                      rule.targetModelCodes.map((targetCode, targetIndex) => (
                        <div key={`${rule.id}-target-${targetIndex}`} className="rg-rule-target-row">
                          <select
                            className="rg-select rg-rule-target"
                            aria-label="目标模型"
                            value={targetCode}
                            onChange={(event) => updateRuleTarget(rule.id, targetIndex, event.target.value)}
                          >
                            <option value="">选择目标模型</option>
                            {config.members.map((member) => (
                              <option key={member.modelCode} value={member.modelCode}>
                                {member.modelName}
                              </option>
                            ))}
                          </select>
                          {rule.targetModelCodes.length > 1 ? (
                            <button
                              type="button"
                              className="rg-icon-btn"
                              aria-label="删除目标模型"
                              onClick={() => removeRuleTarget(rule.id, targetIndex)}
                            >
                              ×
                            </button>
                          ) : null}
                        </div>
                      ))
                    )}
                    <button type="button" className="rg-link rg-rule-add" onClick={() => addRuleTarget(rule.id)}>
                      + 添加目标模型
                    </button>
                  </div>

                  <button type="button" className="rg-icon-btn rg-rule-remove" aria-label="删除规则" onClick={() => removeRule(rule.id)}>×</button>
                </div>
              </div>
            ))}
          </div>
        )}
        <button type="button" className="rg-btn rg-btn-ghost rg-mt-sm" onClick={addRule}>+ 添加规则</button>

        {config.members.length > 1 && config.rules.length > 0 ? (
          <div className="rg-intent-models">
            <div className="rg-intent-label">意图判断模型</div>
            <div className="rg-intent-control">
              <div className="rg-intent-chips">
                {config.intentModelCodes.map((code) => {
                  const member = config.members.find((item) => item.modelCode === code)
                  if (!member) return null
                  return (
                    <span key={code} className="rg-intent-chip">
                      <span className="rg-intent-chip-dot" />
                      <span>{member.modelName}</span>
                      <button
                        type="button"
                        aria-label={`移除意图判断模型 ${member.modelName}`}
                        onClick={() =>
                          updateConfig('intentModelCodes', config.intentModelCodes.filter((item) => item !== code))
                        }
                      >
                        ×
                      </button>
                    </span>
                  )
                })}
                <button
                  type="button"
                  className="rg-intent-add"
                  aria-label="添加意图判断模型"
                  title="添加意图判断模型"
                  onClick={() => setIntentPickerOpen((prev) => !prev)}
                >
                  +
                </button>
              </div>
              <span className="rg-hint">
                仅当存在多个成员且添加规则时可用；可添加多个模型，用于规则路由时的意图判断。
              </span>
            </div>
            {intentPickerOpen ? (
              <div className="rg-intent-picker">
                {config.members.filter((member) => !config.intentModelCodes.includes(member.modelCode)).length === 0 ? (
                  <span className="rg-hint">当前所有成员都已加入意图判断模型</span>
                ) : (
                  config.members
                    .filter((member) => !config.intentModelCodes.includes(member.modelCode))
                    .map((member) => (
                      <button
                        key={member.modelCode}
                        type="button"
                        className="rg-intent-option"
                        onClick={() => {
                          updateConfig('intentModelCodes', [...config.intentModelCodes, member.modelCode])
                          setIntentPickerOpen(false)
                        }}
                      >
                        {member.modelName}
                        <small>{member.providerSummary}</small>
                      </button>
                    ))
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">路由策略</h3>
            <p className="rg-card-desc">决定请求在成员之间的选择顺序、限流暂停、失败转移等行为；下方的列表为策略对应的成员顺序。</p>
          </div>
        </div>

        <div className="rg-strategies">
          {STRATEGIES.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`rg-strategy-chip ${config.strategy === item.value ? 'is-active' : ''}`}
              onClick={() => updateConfig('strategy', item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className="rg-strategy-desc">{strategyMeta?.desc}</p>

        {config.members.length > 0 ? (
          <div className="rg-strategy-preview">
            {config.members.map((member, index) => (
              <span key={member.modelCode} className="rg-preview-item">
                <span className="rg-preview-dot" />
                {index + 1}. {member.modelName} · {member.providerSummary}
              </span>
            ))}
          </div>
        ) : null}
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">请求调度与容错</h3>
            <p className="rg-card-desc">限流、成员繁忙、首字超时与并发控制。</p>
          </div>
        </div>
        <div className="rg-settings-grid">
          <Setting
            label="被限流时"
            description="按列表下方为所有组的设置：保持原位。仍有额度却被限流的账号按厂商要求休息，之后回到原位继续使用。"
          >
            <OptionGroup
              value={config.rateLimitBehavior}
              options={['默认', '保持原位', '排到最后']}
              onChange={(value) => updateConfig('rateLimitBehavior', value)}
            />
          </Setting>

          <Setting
            label="成员请求数已满"
            description="成员的同时请求数都占满时，请求换到下一个有空位的成员。"
          >
            <OptionGroup
              value={config.memberFullBehavior}
              options={['换下一个成员', '排队等它']}
              onChange={(value) => updateConfig('memberFullBehavior', value)}
            />
          </Setting>

          <Setting
            label="首字超时"
            description="按列表下方为所有组的设置：一直等。每个成员都会一直等到它开始回答，不论多久。"
          >
            <OptionGroup
              value={config.firstTokenTimeout}
              options={['默认', '一直等', '30 秒', '1 分钟', '2 分钟', '自定义']}
              onChange={(value) => updateConfig('firstTokenTimeout', value)}
            />
            {config.firstTokenTimeout === '自定义' ? (
              <input
                className="rg-input rg-custom-input"
                value={config.firstTokenTimeoutCustom}
                placeholder="手动输入首字超时，如 90 秒或 3 分钟"
                onChange={(event) => updateConfig('firstTokenTimeoutCustom', event.target.value)}
              />
            ) : null}
          </Setting>

          <Setting
            label="成员全都忙"
            description="每个成员都因暂时性错误（过载、暂不可用、短暂限流）失败，而回复还一点都没到 Agent 时，过一会儿依次再问一遍，间隔逐次变长，最多等待所设置的时长。"
          >
            <OptionGroup
              value={config.allBusyWait}
              options={['默认', '关闭', '1 分钟', '2 分钟', '4 分钟']}
              onChange={(value) => updateConfig('allBusyWait', value)}
            />
          </Setting>

          <Setting
            label="同时请求数"
            description="同时发给该组的请求数上限；留空或「不限制」表示不限制并发。"
          >
            <input
              className="rg-input"
              value={config.maxConcurrent}
              placeholder="不限制"
              onChange={(event) => updateConfig('maxConcurrent', event.target.value)}
            />
          </Setting>
        </div>
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">上下文与输出</h3>
            <p className="rg-card-desc">控制 Agent 可见上下文、压缩阈值与最大输出长度。</p>
          </div>
        </div>
        <div className="rg-settings-grid">
          <Setting
            label="上下文窗口"
            description="Agent 看到组中最大模型的上下文；成员无法容纳的会话交给能容纳的成员。"
          >
            <OptionGroup
              value={config.contextWindowMode}
              options={['最大模型的', '最小模型的', '自定义']}
              onChange={(value) => updateConfig('contextWindowMode', value)}
            />
            {config.contextWindowMode === '自定义' ? (
              <input
                className="rg-input rg-custom-input"
                value={config.contextWindowCustom}
                inputMode="numeric"
                placeholder="手动输入上下文窗口，如 200000"
                onChange={(event) => updateConfig('contextWindowCustom', event.target.value)}
              />
            ) : null}
          </Setting>

          <Setting
            label="压缩阈值"
            description="默认使用成员中最低的压缩阈值，没有则跟随「长对话」；在此填写则只对本组生效。"
          >
            <input
              className="rg-input"
              value={config.compressionThreshold}
              placeholder="默认"
              onChange={(event) => updateConfig('compressionThreshold', event.target.value)}
            />
          </Setting>

          <Setting
            label="最大输出"
            description="默认跟随成员的最大输出设置；在此填写则只对本组生效。"
          >
            <input
              className="rg-input"
              value={config.maxOutput}
              placeholder="默认"
              onChange={(event) => updateConfig('maxOutput', event.target.value)}
            />
          </Setting>
        </div>
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">会话与推理</h3>
            <p className="rg-card-desc">会话粘性、审查开关、推理强度与可选推理档位。</p>
          </div>
        </div>
        <div className="rg-settings-grid">
          <Setting
            label="会话保持"
            description="厂商缓存仍有价值时，会话留在回答过它的账号或密钥上：一轮之内始终保持，跨轮则在缓存新鲜时保持。"
          >
            <OptionGroup
              value={config.sessionStickiness}
              options={['自动', '整个会话', '一轮之内', '关闭', '严格']}
              onChange={(value) => updateConfig('sessionStickiness', value)}
            />
          </Setting>

          <Setting
            label="审查"
            description="开启后记录路由决策的审查信息，便于排查请求为什么被分配到当前成员。"
          >
            <OptionGroup
              value={config.audit ? '开启' : '关闭'}
              options={['关闭', '开启']}
              onChange={(value) => updateConfig('audit', value === '开启')}
            />
          </Setting>

          <Setting
            label="推理强度"
            description="按 Agent 请求里的推理强度设置执行，或每轮由路由根据请求内容重新判断。"
          >
            <OptionGroup
              value={config.reasoningEffort}
              options={['按 Agent', '每轮判断']}
              onChange={(value) => updateConfig('reasoningEffort', value)}
            />
          </Setting>

          <Setting
            label="可选档位"
            description="可提供给 Agent 的推理档位列：成员共有（low、high、max 等）或自定义档位。"
          >
            <OptionGroup
              value={config.tierMode}
              options={['成员共有', '自定']}
              onChange={(value) => updateConfig('tierMode', value)}
            />
            {config.tierMode === '自定' ? (
              <input
                className="rg-input rg-custom-input"
                value={config.tierModeCustom}
                placeholder="手动输入可选档位，如 low, high, max"
                onChange={(event) => updateConfig('tierModeCustom', event.target.value)}
              />
            ) : null}
          </Setting>
        </div>
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">模型列表与匹配</h3>
            <p className="rg-card-desc">控制对外模型列表展示方式，以及按模式动态纳入成员。</p>
          </div>
        </div>
        <div className="rg-settings-grid">
          <Setting
            label="模型列表展示"
            description={
              config.exposeMembers
                ? `网关 /v1/models 同时返回本路由 ID（${routeId || '当前 ID'}）和成员模型 ID；直接请求成员模型仍会响应。`
                : `网关 /v1/models 仅返回本路由 ID（${routeId || '当前 ID'}）；成员模型不对外展示，直接请求成员模型仍会响应。`
            }
          >
            <OptionGroup
              value={config.exposeMembers ? '也列出成员模型' : '只列出本组'}
              options={['只列出本组', '也列出成员模型']}
              onChange={(value) => updateConfig('exposeMembers', value === '也列出成员模型')}
            />
          </Setting>

          <Setting
            label="模式（动态纳入成员）"
            description="匹配到的模型都加入此组（含以后新增的），排在成员之后；* 匹配 model 任意字符，re: 开头为正则表达式。"
          >
            <input
              className="rg-input"
              value={patternsText}
              placeholder="例如 openrouter/*:free 或 re:..."
              onChange={(event) => setPatternsText(event.target.value)}
            />
          </Setting>
        </div>
      </section>

      <section className="rg-card">
        <div className="rg-card-head">
          <div>
            <h3 className="rg-card-title">内容处理</h3>
            <p className="rg-card-desc">脱敏、图片处理方式与意图判断置信度。</p>
          </div>
        </div>
        <div className="rg-settings-grid">
          <Setting
            label="脱敏"
            description="对请求内容中的敏感信息做脱敏处理：跟随各供应商时使用各供应商自己的脱敏配置；始终脱敏会在发往上游前替换敏感信息；按原样发送则不做脱敏。"
          >
            <OptionGroup
              value={config.privacy}
              options={['跟随各供应商', '始终脱敏', '按原样发送']}
              onChange={(value) => updateConfig('privacy', value)}
            />
          </Setting>

          <Setting
            label="图像"
            description="图片请求向成员传达图片信息的方式：只告诉图片张数，或附带一张缩小后的图片。"
          >
            <OptionGroup
              value={config.imageMode}
              options={['只告诉张数', '附一张小图']}
              onChange={(value) => updateConfig('imageMode', value)}
            />
          </Setting>

          <Setting
            label="意图置信度（%）"
            description="规则使用意图判断时，推理结果的置信度低于该百分比则不命中该规则。"
          >
            <input
              className="rg-input"
              value={config.intentConfidence}
              inputMode="numeric"
              placeholder="40"
              onChange={(event) => updateConfig('intentConfidence', event.target.value)}
            />
          </Setting>
        </div>
      </section>

      <div className="rg-actions">
        <button type="button" className="rg-btn" onClick={() => navigate('/routes')}>取消</button>
        <button type="button" className="rg-btn" disabled={busy !== ''} onClick={() => save(false)}>
          {busy === 'save' ? '保存中…' : '保存草稿'}
        </button>
        <button type="button" className="rg-btn rg-btn-primary" disabled={busy !== ''} onClick={() => save(true)}>
          {busy === 'publish' ? '保存并启用中…' : '保存并启用'}
        </button>
      </div>
    </div>
  )
}
