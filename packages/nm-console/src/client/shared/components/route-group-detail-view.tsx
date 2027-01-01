import React, { useEffect, useState } from 'react'
import { useOptionalRenderer } from '@pactor-app/ui'
import { csrfFetch } from '../http.js'

interface Envelope<T> {
  success?: boolean
  data?: T
  message?: string
}

interface RouteMember {
  modelCode: string
  modelName: string
  providerSummary: string
  enabled: boolean
  reasoningMode: string
  contextLabel: string
  passthrough: string
}

interface RuleCondition {
  typeLabel: string
  value: string
}

interface RouteRule {
  id: string
  conditions: RuleCondition[]
  targetModelCode?: string
  targetModelCodes?: string[]
}

interface RouteDetail {
  id: string
  code: string
  name: string
  remark?: string
  description: string
  alias: string
  status: 'enabled' | 'disabled' | 'draft'
  strategyLabel: string
  enabledModelCount: number
  models: Array<{ modelCode: string; modelName: string; status: string }>
  groupConfig?: {
    remark: string
    exposeMembers: boolean
    patterns: string[]
    members: RouteMember[]
    rules: RouteRule[]
    intentModelCodes?: string[]
    strategy: string
    strategyLabel: string
    rateLimitBehavior: string
    memberFullBehavior: string
    firstTokenTimeout: string
    firstTokenTimeoutCustom?: string
    allBusyWait: string
    maxConcurrent: string
    contextWindowMode: string
    contextWindowCustom?: string
    compressionThreshold: string
    maxOutput: string
    sessionStickiness: string
    audit: boolean
    privacy: string
    reasoningEffort: string
    imageMode: string
    intentConfidence: string
    tierMode: string
    tierModeCustom?: string
  }
}

const MODULE_BASE = '/console'

const STRATEGY_DESCRIPTIONS: Record<string, string> = {
  FIXED: '始终使用当前成员处理请求，不进行额外切换。',
  fixed: '始终使用当前成员处理请求，不进行额外切换。',
  WEIGHTED: '按成员权重比例分配请求流量。',
  weighted: '按成员权重比例分配请求流量。',
  ROUND_ROBIN: '每次请求按成员顺序轮流分发到下一个可用成员。',
  round_robin: '每次请求按成员顺序轮流分发到下一个可用成员。',
  PRIORITY: '按成员顺序依次尝试，前序成员不可用时切换到下一个。',
  priority: '按成员顺序依次尝试，前序成员不可用时切换到下一个。',
  HASH: '按请求特征稳定分配到固定成员。',
  hash: '按请求特征稳定分配到固定成员。',
  RANDOM: '在可用成员中随机选择处理请求。',
  random: '在可用成员中随机选择处理请求。',
  quota_first: '优先使用仍有免费额度或剩余额度充足的成员。',
  sequential: '按成员列表从上到下依次尝试，第一个可用即返回。',
  use_then_switch: '当前成员额度用完后，再切换到下一个成员。',
  use_until_expire: '在额度到期前逐个使用成员，到期后才切换。',
  least_used: '优先选择当前周期内用量最少的成员。',
  expire_first: '优先使用即将到期的额度，减少浪费。',
  free_first: '优先使用免费模型或免费额度，再使用付费成员。',
  speed_first: '优先选择近期响应延迟最低的成员。',
  cheapest_first: '优先选择单价与成本最低的成员。',
  free_expire_first: '免费额度按到期时间先后优先消耗。',
  free_then_cheapest: '先消耗免费额度，付费部分选择最便宜的成员。',
  small_context_first: '优先选择上下文窗口较小的成员，控制成本与延迟。',
  manual: '仅按成员顺序手动指定的成员处理请求。'
}

const STRATEGY_LABEL_DESCRIPTIONS: Record<string, string> = {
  固定: STRATEGY_DESCRIPTIONS.FIXED!,
  按权重: STRATEGY_DESCRIPTIONS.WEIGHTED!,
  加权: STRATEGY_DESCRIPTIONS.WEIGHTED!,
  轮流: STRATEGY_DESCRIPTIONS.ROUND_ROBIN!,
  轮询: STRATEGY_DESCRIPTIONS.ROUND_ROBIN!,
  按顺序: STRATEGY_DESCRIPTIONS.PRIORITY!,
  优先级: STRATEGY_DESCRIPTIONS.PRIORITY!,
  哈希: STRATEGY_DESCRIPTIONS.HASH!,
  随机: STRATEGY_DESCRIPTIONS.RANDOM!,
  额度优先: STRATEGY_DESCRIPTIONS.quota_first!,
  用完再换: STRATEGY_DESCRIPTIONS.use_then_switch!,
  到期前逐个用完: STRATEGY_DESCRIPTIONS.use_until_expire!,
  用量少的优先: STRATEGY_DESCRIPTIONS.least_used!,
  到期前用完: STRATEGY_DESCRIPTIONS.expire_first!,
  免费优先: STRATEGY_DESCRIPTIONS.free_first!,
  速度优先: STRATEGY_DESCRIPTIONS.speed_first!,
  最便宜优先: STRATEGY_DESCRIPTIONS.cheapest_first!,
  免费额度先到期先用: STRATEGY_DESCRIPTIONS.free_expire_first!,
  '先免费，再最便宜': STRATEGY_DESCRIPTIONS.free_then_cheapest!,
  小上下文优先: STRATEGY_DESCRIPTIONS.small_context_first!,
  手动: STRATEGY_DESCRIPTIONS.manual!
}

function strategyDescription(strategy?: string, label?: string): string {
  const key = (strategy ?? '').trim()
  const text = (label ?? '').trim()
  return (
    STRATEGY_DESCRIPTIONS[key] ??
    STRATEGY_DESCRIPTIONS[key.toLowerCase()] ??
    STRATEGY_LABEL_DESCRIPTIONS[text] ??
    (text !== '' ? '按当前成员顺序与可用状态处理请求。' : '')
  )
}

function withModuleBase(href: string): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  if (href === MODULE_BASE || href.startsWith(`${MODULE_BASE}/`)) return href
  return `${MODULE_BASE}${href}`
}

async function requestJson<T>(url: string): Promise<T> {
  const response = await csrfFetch(url, { credentials: 'include', headers: { 'content-type': 'application/json' } })
  const payload = (await response.json().catch(() => ({}))) as Envelope<T>
  if (!response.ok || payload.success === false) {
    throw new Error(payload.message ?? `请求失败（HTTP ${response.status}）`)
  }
  return payload.data as T
}

function ParamRow({ label, value }: { label: string; value?: string }) {
  const text = (value ?? '').trim()
  return (
    <div className="rg-detail-row">
      <span>{label}</span>
      {text === '' ? (
        <em className="rg-detail-empty-value">未配置</em>
      ) : (
        <strong>{text}</strong>
      )}
    </div>
  )
}

/** Unified empty / default state used inside detail cards. */
function EmptyHint({
  badge = '默认',
  title,
  description
}: {
  badge?: string
  title: string
  description: string
}) {
  return (
    <div className="rg-detail-empty">
      <span className="rg-detail-empty-badge">{badge}</span>
      <div className="rg-detail-empty-body">
        <span className="rg-detail-empty-title">{title}</span>
        <p className="rg-detail-empty-desc">{description}</p>
      </div>
    </div>
  )
}

/** Read-only detail view for a route / model group configuration. */
export function RouteGroupDetailView({ code }: { code?: string }) {
  const renderer = useOptionalRenderer()
  const [detail, setDetail] = useState<RouteDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!code) return
    void (async () => {
      try {
        setDetail(await requestJson<RouteDetail>(`/api/d/routes/${encodeURIComponent(code)}`))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [code])

  const navigate = (href: string): void => {
    const to = withModuleBase(href)
    if (renderer === null) {
      window.location.assign(to)
      return
    }
    void renderer.engine.execute({ action: 'navigate', params: { to } })
  }

  if (error !== '') return <div className="rg-banner is-error">{error}</div>
  if (detail === null) return <div className="rg-empty">加载中…</div>

  const gc = detail.groupConfig
  const members = gc?.members ?? detail.models.map((model) => ({
    modelCode: model.modelCode,
    modelName: model.modelName,
    providerSummary: '',
    enabled: model.status === 'enabled',
    reasoningMode: '跟随路由组推理',
    contextLabel: '128K',
    passthrough: '任意账号'
  }))
  const memberName = (modelCode: string): string =>
    members.find((member) => member.modelCode === modelCode)?.modelName ?? modelCode
  const enabledCount = members.filter((member) => member.enabled).length
  const rules = gc?.rules ?? []
  const patterns = (gc?.patterns ?? []).join(', ')
  const intentModelCodes = gc?.intentModelCodes ?? []
  const ruleTargets = (rule: RouteRule): string[] =>
    rule.targetModelCodes && rule.targetModelCodes.length > 0
      ? rule.targetModelCodes
      : rule.targetModelCode
        ? [rule.targetModelCode]
        : []

  const strategyLabel = (gc?.strategyLabel ?? detail.strategyLabel ?? '').trim()
  const strategyDesc = strategyDescription(gc?.strategy, strategyLabel)
  const firstTokenTimeout = `${gc?.firstTokenTimeout ?? '默认'}${gc?.firstTokenTimeout === '自定义' && gc?.firstTokenTimeoutCustom ? ` · ${gc.firstTokenTimeoutCustom}` : ''}`
  const contextWindow = `${gc?.contextWindowMode ?? '最大模型的'}${gc?.contextWindowMode === '自定义' && gc?.contextWindowCustom ? ` · ${gc.contextWindowCustom}` : ''}`
  const tierMode = `${gc?.tierMode ?? '成员共有'}${gc?.tierMode === '自定' && gc?.tierModeCustom ? ` · ${gc.tierModeCustom}` : ''}`
  const memberModelIds = members.map((member) => member.modelCode.replace('~', '/')).join('、')

  return (
    <div className="rg-editor rg-detail-page">
      <section className="rg-card rg-detail-hero">
        <div className="rg-detail-head">
          <div>
            <div className="rg-detail-title-row">
              <h2 className="rg-detail-title">{detail.name}</h2>
              <span className={`rg-status ${detail.status}`}>
                {detail.status === 'enabled' ? '启用' : detail.status === 'draft' ? '草稿' : '停用'}
              </span>
              {strategyLabel !== '' ? (
                <span className="rg-tag rg-detail-strategy-tag">{strategyLabel}</span>
              ) : null}
            </div>
            <p className="rg-detail-sub">{gc?.remark || detail.description || '未填写备注说明'}</p>
          </div>
          <div className="rg-detail-actions">
            <button type="button" className="rg-btn rg-btn-primary" onClick={() => navigate(`/routes/${detail.code}/edit`)}>
              编辑配置
            </button>
          </div>
        </div>
        <div className="rg-detail-summary">
          <div className="rg-detail-id-box">
            <span>对外模型 ID</span>
            <code>{detail.alias || detail.code}</code>
          </div>
          <div className="rg-detail-id-box">
            <span>内部标识</span>
            <code>{detail.code}</code>
          </div>
          <div className="rg-detail-id-box">
            <span>模型成员</span>
            <strong>{members.length} 个（启用 {enabledCount} 个）</strong>
          </div>
          <div className="rg-detail-id-box">
            <span>模型列表展示</span>
            <strong>{gc?.exposeMembers ? '也列出成员模型' : '只列出本组'}</strong>
          </div>
        </div>
      </section>

      <div className="rg-detail-two-col">
        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">模型成员</h3>
              <p className="rg-card-desc">成员顺序即策略默认尝试顺序；仅启用的成员参与调度。</p>
            </div>
          </div>
          {members.length === 0 ? (
            <EmptyHint
              badge="未配置"
              title="暂无成员模型"
              description="添加至少一个模型成员后，路由才能按策略进行调度。"
            />
          ) : (
            <div className="rg-member-list">
              {members.map((member, index) => (
                <div key={member.modelCode} className={`rg-member ${member.enabled ? '' : 'is-off'}`}>
                  <span className="rg-member-order">{index + 1}</span>
                  <div className="rg-member-main">
                    <div className="rg-member-name">{member.modelName}</div>
                    <div className="rg-member-provider">{member.providerSummary || member.modelCode}</div>
                  </div>
                  <div className="rg-member-tags">
                    <span className="rg-tag">{member.reasoningMode}</span>
                    <span className="rg-tag">{member.contextLabel}</span>
                    <span className={`rg-status ${member.enabled ? 'enabled' : 'disabled'}`}>
                      {member.enabled ? '启用' : '停用'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">分发规则</h3>
              <p className="rg-card-desc">命中条件时将请求分发到指定模型；未配置时按路由策略选择成员。</p>
            </div>
          </div>
          {rules.length === 0 ? (
            <EmptyHint
              badge="默认"
              title="未配置分发规则"
              description="请求将直接按当前路由策略在成员中选择模型。"
            />
          ) : (
            <>
              <div className="rg-rule-list">
                {rules.map((rule, index) => (
                  <div key={rule.id} className="rg-rule">
                    <div className="rg-rule-index">{index + 1}</div>
                    <div className="rg-rule-conditions">
                      {rule.conditions.map((cond, condIndex) => (
                        <div key={condIndex} className="rg-condition">
                          <span className="rg-rule-pill">{cond.typeLabel}</span>
                          <span className="rg-rule-value">{cond.value || '—'}</span>
                        </div>
                      ))}
                    </div>
                    <span className="rg-rule-arrow">→</span>
                    <div className="rg-rule-targets-inline">
                      {ruleTargets(rule).map((targetCode) => (
                        <span key={targetCode} className="rg-rule-pill is-target">
                          {memberName(targetCode)}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {members.length > 1 ? (
                <div className="rg-intent-detail">
                  <span className="rg-intent-label">意图判断模型</span>
                  <div className="rg-rule-targets-inline">
                    {intentModelCodes.length === 0 ? (
                      <span className="rg-detail-empty-inline">未配置</span>
                    ) : (
                      intentModelCodes.map((modelCode) => (
                        <span key={modelCode} className="rg-rule-pill is-target">{memberName(modelCode)}</span>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">路由策略</h3>
              <p className="rg-card-desc">当前路由采用的成员选择与失败切换策略。</p>
            </div>
          </div>
          {strategyLabel === '' ? (
            <EmptyHint
              badge="默认"
              title="未配置路由策略"
              description="未指定策略时，默认按模型成员顺序尝试可用成员。"
            />
          ) : (
            <div className="rg-strategy-detail">
              <div className="rg-strategy-detail-head">
                <span className="rg-strategy-pill">{strategyLabel}</span>
                <p className="rg-strategy-detail-desc">{strategyDesc}</p>
              </div>
              {members.length > 0 ? (
                <div className="rg-strategy-order">
                  <span className="rg-strategy-order-label">成员尝试顺序</span>
                  <div className="rg-strategy-order-list">
                    {members.map((member, index) => (
                      <span key={member.modelCode} className={`rg-strategy-order-item ${member.enabled ? '' : 'is-off'}`}>
                        <span className="rg-strategy-order-index">{index + 1}</span>
                        {member.modelName}
                        {member.enabled ? null : <em className="rg-strategy-order-off">停用</em>}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <EmptyHint
                  badge="未配置"
                  title="暂无成员模型"
                  description="策略将在添加成员模型后按顺序生效。"
                />
              )}
            </div>
          )}
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">请求调度与容错</h3>
              <p className="rg-card-desc">限流、成员繁忙、首字超时与并发控制。</p>
            </div>
          </div>
          <div className="rg-detail-param-list">
            <ParamRow label="被限流时" value={gc?.rateLimitBehavior || '默认'} />
            <ParamRow label="成员请求数已满" value={gc?.memberFullBehavior || '换下一个成员'} />
            <ParamRow label="首字超时" value={firstTokenTimeout} />
            <ParamRow label="成员全都忙" value={gc?.allBusyWait || '默认'} />
            <ParamRow label="同时请求数" value={gc?.maxConcurrent || '不限制'} />
          </div>
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">上下文与输出</h3>
              <p className="rg-card-desc">控制 Agent 可见上下文、压缩阈值与最大输出长度。</p>
            </div>
          </div>
          <div className="rg-detail-param-list">
            <ParamRow label="上下文窗口" value={contextWindow} />
            <ParamRow label="压缩阈值" value={gc?.compressionThreshold || '默认'} />
            <ParamRow label="最大输出" value={gc?.maxOutput || '默认'} />
          </div>
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">会话与推理</h3>
              <p className="rg-card-desc">会话粘性、审查开关、推理强度与可选推理档位。</p>
            </div>
          </div>
          <div className="rg-detail-param-list">
            <ParamRow label="会话保持" value={gc?.sessionStickiness || '自动'} />
            <ParamRow label="审查" value={gc?.audit ? '开启' : '关闭'} />
            <ParamRow label="推理强度" value={gc?.reasoningEffort || '按 Agent'} />
            <ParamRow label="可选档位" value={tierMode} />
          </div>
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">模型列表与匹配</h3>
              <p className="rg-card-desc">对外展示的成员模型与动态匹配模式。</p>
            </div>
          </div>
          <div className="rg-detail-param-list">
            <ParamRow label="模型列表展示" value={gc?.exposeMembers ? '也列出成员模型' : '只列出本组'} />
            <ParamRow label="成员模型 ID" value={memberModelIds} />
            <ParamRow label="模式匹配" value={patterns} />
          </div>
        </section>

        <section className="rg-card">
          <div className="rg-card-head">
            <div>
              <h3 className="rg-card-title">内容处理</h3>
              <p className="rg-card-desc">脱敏、图片处理方式与意图判断置信度。</p>
            </div>
          </div>
          <div className="rg-detail-param-list">
            <ParamRow label="脱敏" value={gc?.privacy || '跟随各供应商'} />
            <ParamRow label="图像" value={gc?.imageMode || '只告诉张数'} />
            <ParamRow label="意图置信度" value={`${gc?.intentConfidence || '40'}%`} />
          </div>
        </section>
      </div>
    </div>
  )
}
