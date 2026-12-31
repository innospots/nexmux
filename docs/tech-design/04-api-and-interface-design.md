# 04 接口与契约设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产契约；当前 `/api/d/**` 仍由第一阶段 mock 实现，路径/字段以本文为演进基准） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [安全与权限](./10-security-and-permissions.md) · [熔断限流](./11-circuit-breaker-and-rate-limiting.md) |

## 1. 接口分层与通用约定

### 1.1 API 分区

| 分区 | 前缀 | 调用方 | 说明 |
| --- | --- | --- | --- |
| 管理面 API（Console API） | `/api/d/**`（保持现有页面契约路径） | 管理控制台（Comlino Admin 会话）、内部调用 | CRUD、查询、配置发布、观测查询、I/O（SSE/长轮询） |
| 数据面 API（Gateway API） | `/v1/**` | 外部应用（AppKey） | OpenAI/Responses/Anthropic 兼容协议、`/v1/models` |
| 内部/运维接口 | `/healthz`、`/readyz`、`/metrics` | 运维/K8s/Prometheus | 仅内网/受控访问；不对外暴露 |
| IAM 复用接口 | `/api/iam/users`、`/api/iam/roles`、`/api/iam/roles/options` 等 | 控制台用户/角色页面 | 复用 Comlino Admin IAM 能力（用户/角色/绑定/选项），Nexmux 不重复造账号接口 |

### 1.2 通用 HTTP 约定

- 协议： HTTPS（生产）；JSON UTF-8；流式接口 `text/event-stream`。
- 请求头：
  - `Content-Type: application/json`（GET 除外）
  - `X-Request-Id`（可选，客户端传入；服务端未传时生成 ULID，响应回传）
  - `traceparent`（W3C Trace Context，OTel 兼容）
  - `Idempotency-Key`（写操作可选，用于重试幂等，保留 24h）
  - `If-Match` / `version`（配置写操作乐观锁，可选字段）
- 响应头：
  - `X-Request-Id`、`traceparent`
  - Console API 响应 JSON；Gateway API 按 OpenAI 协议响应，附加 `x-nexmux-request-id`、`x-nexmux-route`（可选）、`x-nexmux-config-revision`
- 状态码：遵循 HTTP 语义 + Comlino `StatusCode`（`RESOURCE.NOT_FOUND`→404、`RESOURCE.CONFLICT`→409、`COMMON.VALIDATION_FAILED`→400、`BUSINESS.RULE_VIOLATION`→422、`AUTH.*`→401/403、`SERVICE.RATE_LIMITED`→429、5xx 服务错误）。
- 时间：所有时间字段 ISO 8601 UTC（如 `2026-12-31T08:30:00.000Z`）；页面按 `service_setting.timezone` 本地化展示；日期范围筛选 query 使用 `start`/`end`（`YYYY-MM-DD`，含端点）。
- 分页：
  - 请求：`pageNo`（默认 1）、`pageSize`（默认 20，最大 200；用量明细可用 50/100）；
  - 响应：`{ items: T[], total: number, pageNo: number, pageSize: number }`；当前 mock 返回 `total/page/pageSize`（`page` 保留兼容，目标统一 `pageNo`，旧字段过渡期内同时返回）。
- 错误响应（Comlino Result 封装）：

```json
{
  "success": false,
  "code": "BUSINESS.RULE_VIOLATION",
  "message": "存在 2 个关联模型，不可删除",
  "requestId": "req_01J...",
  "details": [{ "field": "code", "code": "DUPLICATE", "message": "供应商标识已存在" }]
}
```

- 成功响应：`{ "success": true, "code": "OK", "data": ..., "requestId": "..." }`（列表 `data` 为分页对象/数组按约定）。
- 幂等与并发：配置更新（如启用/停用/发布/保存）支持 `version`（或 `updatedAt`）乐观锁，冲突返回 409 `RESOURCE.VERSION_CONFLICT`；发布路由/配置变更附带 `changeSummary` 写入审计与 revision 摘要。
- 内容类型与大小限制：JSON body 默认 ≤1MB（图片/多模态走上传或 base64 限制单请求 ≤20MB，按部署配置）；拒绝未知 Content-Type。

### 1.3 资源命名与访问声明

- 端点通过 `ApiRegistry` 注册，`id` 命名 `<extension>.<feature>.<action>`（如 `nexmux.console.provider.list`、`nexmux.console.route.publish`、`nexmux.console.monitor.read-route-monitor-live`）。
- 每个端点必须声明 `access`（`public` / `authenticated` / `resource` / `service` / `internal`）；管理页面多数接口为 `resource`（登录 + 资源码）；健康检查/`/metrics` 可用 `service`/内网保护；公开页面仅登录等显式 `public`。
- 路由声明 `dataScope: { require: 'none', reason: 'Nexmux platform global table' }` 的场景按 Comlino 规范显式标注，并使用 `globalRepository` 显式过滤。

## 2. 管理面接口设计（`/api/d/**`）

> 第一阶段 mock 端点已实现页面所需契约（下表“现状”多数可由当前 `packages/nm-console/src/server` 找到对应 mock），目标阶段由 `nm-console` 调用 `nm-core` Service 实现；路径保持兼容或显式版本迁移。所有 `/api/d/**` 列表默认支持统一分页与排序参数（`sortBy`/`sortOrder` 可选）。

### 2.1 概览与统计（Stats）

| 方法 | 路径 | 说明 | 主要参数/响应 | 资源码 |
| --- | --- | --- | --- | --- |
| GET | `/api/d/stats-dashboard` | 监控概览聚合 | query: `start,end`；响应 `range, stats, trend, trendSummary, models, providers, gateways`（与 02 文档实体聚合口径一致） | `nexmux.console.ops:view` |
| GET | `/api/d/stats-model-usage` | 模型用量 | `start,end`；响应 `items,total,summary,trend,trendSeries,distribution` | `nexmux.console.ops:view` |
| GET | `/api/d/stats-provider-usage` | 供应商用量 | 同上 | 同上 |
| GET | `/api/d/stats-client-usage` | 网关用量 | 同上 | 同上 |
| GET | `/api/d/stats-provider-availability` | 可用性监控 | `start,end`；响应 `providers,compare,errors,summary` | 同上 |
| GET | `/api/d/stats-session-usage` | 会话用量 | `start,end,agent,model,gateway,provider,route`；响应 `items,summary,trend,modelDistribution,agentDistribution,projectDistribution,toolUsage,options...` | 同上 |

### 2.2 供应商与模型（Provider / Model）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/provider-templates` | 供应商库模板列表 | 分类筛选/搜索/已接入状态；资源 `provider:view` |
| GET | `/api/d/provider-templates/:code` | 模板详情 | 预置配置、模型、能力、协议 |
| GET | `/api/d/providers` | 供应商列表 | 搜索 `keyword`、分页；卡片聚合可用模型数/状态（`provider:view`） |
| POST | `/api/d/providers` | 创建供应商（自定义/快速接入） | body：基础信息+协议+凭证+模型/高级参数；凭证只写不回显；`provider:manage` |
| POST | `/api/d/providers/:code/toggle` 或 `PATCH /api/d/providers/:code` | 启停/更新 | 启停影响模型可用性；冲突/引用校验；写审计与 revision |
| GET | `/api/d/providers/:code` | 供应商详情 | 返回 `detail`（含凭证掩码/key_status、模型数量、advanced 各分组配置）；敏感字段仅掩码 |
| PUT | `/api/d/providers/:code` | 编辑供应商 | 更新基础/连接/高级配置；写审计+revision |
| DELETE | `/api/d/providers/:code` | 删除供应商 | 存在关联模型时 422 `BUSINESS.RULE_VIOLATION` |
| POST | `/api/d/providers/:code/pull-models` | 拉取上游模型目录 | 调用 ProviderAdapter.listModels（Undici）；失败保留旧目录；返回模型目录/缓存时间 |
| POST | `/api/d/providers/:code/connection-test` | 连接测试/校验密钥 | 不返回密钥；超时/错误脱敏摘要 |
| POST | `/api/d/providers/:code/models/:modelId/enable|disable` | 模型目录条目启用/选用 | 与 `provider_model.enabled` 对应 |
| GET | `/api/d/models` | 模型列表（隐藏路由页面） | `keyword,typeChip,provChips,pageNo,pageSize`；返回分页+筛选项 |
| POST | `/api/d/models` | 新增模型 | 基本信息+默认参数+定价；`model:manage` |
| GET | `/api/d/models/:code` | 模型详情 | 基本信息/默认参数/定价/供应商绑定/路由引用 |
| PUT | `/api/d/models/:code` | 编辑模型 | 同上；校验版本/引用 |
| DELETE | `/api/d/models/:code` | 删除模型 | 校验路由引用/活跃引用提示 |
| POST | `/api/d/models/:code/invoke-test` | 模型调用测试 | 发送测试请求（Mock 阶段模拟；真实阶段走 Runtime 内部调用/调试通道），返回状态与回复摘要，不暴露凭证 |
| GET/POST/PUT/DELETE | `/api/d/models/:code/suppliers[/:bindingId]` | 模型供应商绑定管理 | 绑定 provider/provider_model、倍率、时段等；更新 revision |
| POST | `/api/d/models/:code/price-versions` / `GET .../price-versions` | 定价版本管理（目标扩展，产品页面已展示版本历史） | 与 `model_price_version` 对应，接口可先保留 mock 占位 |
| GET | `/api/d/provider-options`、`/api/d/route-member-options` | 选项数据源 | 页面下拉/成员选择使用 |

### 2.3 路由（Route）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/routes` | 路由列表（卡片） | `keyword`、`model`（模型过滤）、`pageNo/pageSize`；返回列表 + 路由组/策略/摘要 | 
| GET | `/api/d/routes/:code` | 路由详情 | 元信息、成员、规则、意图模型、策略/调度/上下文/内容处理完整配置、版本摘要 |
| POST | `/api/d/routes` | 新建路由 | 支持模板/智能创建后保存草稿；`route:manage` |
| PUT | `/api/d/routes/:code` | 更新路由 | 保存草稿（版本递增或新 draft）；校验模型成员引用与规则结构 |
| POST | `/api/d/routes/:code/publish` | 发布路由 | 生成新 `route_version`、更新状态 `ENABLED`、revision、审计；`route:publish` |
| POST | `/api/d/routes/:code/enable` / `disable` | 启停路由 | 停用后 Runtime 不再匹配；写审计/revision |
| POST | `/api/d/routes/:code/rollback` | 回滚到历史版本 | 复制历史版本为新 revision/version，保留历史；`route:publish` |
| POST | `/api/d/routes/:code/simulate` | 模拟路由/决策 | 输入样例请求摘要，返回匹配规则/候选/策略/预计模型（不实际调用上游） |
| GET | `/api/d/routes/:code/versions` | 路由版本列表/详情 | 版本、状态、变更摘要、时间 |
| GET | `/api/d/routes/:code/decisions` 或 `/api/d/route-monitor` | 路由决策/监控数据 | 实时数据见 2.5；历史决策可查询 `route_decision` |
| GET | `/api/d/route-templates`、`/api/d/route-smart-create`（POST `/api/d/ops/route-smart-create`） | 模板/智能创建 | 智能创建入参 `{ prompt, modelCode }`，返回草稿；需校验模型可用 |

### 2.4 网关（Client / Gateway）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/clients` | 网关列表（卡片） | `keyword,pageNo,pageSize`；返回状态/协议/授权路由数/有效期/AppKey 摘要 |
| POST | `/api/d/clients` | 新建网关 | 基础/对外访问/路由授权/配额/限流；返回一次性 AppKey Secret（仅创建响应） |
| GET | `/api/d/clients/:code` | 网关详情 | 含 AppKeys 摘要、授权路由、配额/限流规则、接入信息（不返回 Secret） |
| PUT | `/api/d/clients/:code` | 编辑网关 | 基础配置+规则数组更新（或拆子资源接口）；写审计/revision |
| DELETE | `/api/d/clients/:code` | 删除网关 | 确认后删除；写审计/revision |
| POST | `/api/d/clients/:code/enable` / `disable` | 启停网关 | 停用后 AppKey 调用被拒绝；写审计/revision |
| POST | `/api/d/clients/:code/app-keys` | 新建 AppKey | 返回 AppKey ID + Secret（仅一次）；写审计/revision |
| POST | `/api/d/clients/:code/app-keys/:appKeyId/rotate` | 轮换 Secret | 旧 Secret 立即失效；返回新 Secret（仅一次）；写审计/revision |
| PATCH/DELETE | `/api/d/clients/:code/app-keys/:appKeyId` | 更新/吊销 AppKey | 吊销后不可用 |
| POST | `/api/d/clients/:code/route-grants` / `DELETE .../route-grants/:routeCode` | 路由授权增删 | 校验路由存在；写审计/revision |
| GET/POST/PUT/DELETE | `/api/d/clients/:code/quota-rules[/:ruleId]`、`/rate-limit-rules[/:ruleId]` | 配额/限流规则 CRUD | 支持启用/停用；写审计/revision |
| GET/POST/DELETE | `/api/d/client-templates[/:code]` | 网关模板 | 另存为模板/从模板创建/删除模板；模板不含密钥明文 |
| GET | `/api/d/clients/:code/access-guide` | 接入信息（Base URL、协议示例、AppKey ID 提示） | 不返回 Secret；可供页面 GatewayAccess 组件消费 |
| POST | `/api/d/clients/:code/chat`（或 WebSocket/SSE 经网关） | 网关对话测试（目标） | 真实阶段可走 `/v1/**` 携带测试 AppKey；Mock 阶段由客户端 actions 模拟流式 |

### 2.5 监控、日志与观测（Ops / Monitor）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/route-monitor` | 路由执行状态/历史汇总（保留第一阶段契约） | `start,end,route`；返回 `summary,groups,routes,focusRoute,focusDecisions,routeOptions,decisions`；目标由 `request_log`/`metric_aggregate` 聚合 |
| GET | `/api/d/route-monitor-live` | 实时路由监控快照 | query `streamRange=live|YYYY-MM-DD`；返回 `generatedAt,windowSeconds,streamRange,streamRanges,summary,buckets(12×5s),routes(实时状态+规则+模型权重),events(带规则/步骤)`；数据来自 Runtime LiveTelemetry + 历史 buckets；详见 06/08 |
| GET | `/api/d/route-monitor/stream`（目标） | 实时 SSE 推送（可选替代轮询） | `text/event-stream`；事件 `snapshot`/`event`/`heartbeat`；与轮询接口共享快照 schema |
| GET | `/api/d/route-monitor/:routeCode/rules`（或直接随 live 返回） | 路由决策规则 | `strategy/strategySummary/decisionRules/models`；从快照读取 |
| GET | `/api/d/call-logs` | 调用日志列表 | `start,end,status,gateway,model,provider,route,pageNo,pageSize,email,appKey`；返回 `items,total,filteredText,retentionDays` |
| GET | `/api/d/call-logs/:id` | 调用日志详情 | 返回基础信息、trace 步骤、用量/计费、成本明细、网关用量、错误、prompt/response（按留存策略）、`retentionDays`/`retentionUntil` |
| GET | `/api/d/request-log-model-options` | 日志筛选项 | models/providers/protocols/routeGroups/gateways/routes |
| GET | `/api/d/costs`、`/api/d/costs/:id` | 成本明细列表/详情 | 时间/模型过滤；证据链字段（pricing_snapshot、usage 拆分、计算过程） |
| GET | `/api/d/audit-operations` | 访问日志列表 | `actorId,action,success,start,end,pageNo,pageSize`；响应含 item 摘要 + detailId |
| GET | `/api/d/audit-operations/:id`（或 `/api/d/audit-logs/:id`） | 访问日志详情 | 基本信息/变更前/变更后/差异/上下文（脱敏） |
| GET | `/api/d/audit-operators`、`/api/d/audit-actions` | 审计筛选项 | 供页面筛选 |
| GET | `/api/d/audit-logins` | 登录日志 | `userId,success,start,end,pageNo,pageSize` |
| GET | `/api/d/audit-logs`、`/api/d/audit-logs/:id` | 旧审计详情兼容路由 | 保留兼容或重定向至新审计模型 |
| GET | `/api/d/monitor/alerts`（目标扩展） | 告警列表/事件 | 供插件/运维；见 06 |

### 2.6 系统管理与设置（IAM / Settings / Profile）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET/POST | `/api/iam/users`、`GET /api/iam/users/:id`、`POST /api/iam/users/:id/reset-password`、`POST /api/iam/users/:id/disable` | 用户管理（复用 Comlino Admin IAM 接口） | 产品页面「系统 → 用户」对齐该接口组；密码/角色分配校验按 IAM 规则；资源 `admin.iam.user:*`（由 IAM 资源目录提供） |
| GET/POST/PATCH/DELETE | `/api/iam/roles`、`GET /api/iam/roles/options`、`GET /api/iam/roles/:id`、`GET/PUT /api/iam/roles/:id/grants`、`GET /api/iam/bindings`、`DELETE /api/iam/bindings/:id`、`GET /api/iam/resources/catalog` | 角色与权限管理 | 角色详情 Tabs（基本信息/权限设置/成员列表）、系统角色保护、全量授权保存校验委派 |
| GET | `/api/d/service-settings` / `PUT /api/d/service-settings`（或按项 PATCH） | 服务设置读写 | 按项更新校验（超时≥1000ms、保留天数≥1 等）；写审计 + revision |
| GET | `/api/d/appearance-settings` / `POST /api/d/appearance-settings` | 外观与导航读写 | 全局/用户作用域；实时保存；写审计（可选） |
| GET | `/api/d/profile` / `PUT /api/d/profile` / `PUT /api/d/profile/password` | 个人资料 | 昵称/邮箱与密码修改（校验当前密码、新密码≥8位、二次确认）；复用 IAM 身份 |
| GET | `/api/d/plugins`、`/api/d/plugins/:id/diagnostics`（目标扩展） | 插件列表/诊断 | 只读；来自扩展 lock + 运行时 registry；不提供热装 |

### 2.7 页面数据源契约

- 每个 Pactor 页面 YAML `dataSources` 引用的 `/api/d/**` 路径必须在 `ApiRegistry` 注册（`contract.test.ts` 扫描页面 YAML 校验）；新增/修改页面时同步更新契约测试。
- 页面查询参数命名与端点对齐（`start/end/pageNo/pageSize/keyword` 等）；隐藏详情页参数通过 `route.params`/`route.query` 传递（如 `roleId`、`:id`）。
- 页面动作 `request/util.request` 的响应解包沿用 Comlino envelope（`success/data/code/message`）；失败时 `actions.<id>.error` 处理，成功时 `actions.<id>.data`（注意 Pactor 动作 `id` 记录语义：成功为 `result.data`，失败为 `{ok:false,error}`）。

## 3. 数据面接口设计（`/v1/**`）

### 3.1 鉴权与请求头

- `Authorization: Bearer <AppKeySecret>` 或 `x-api-key: <AppKeySecret>`；服务端从 `client_app_key` 定位 AppKey（哈希校验 + 状态/过期校验）→ 绑定 `client`。
- 其余协议头透传/按 OpenAI 规范；`X-Session-Id` / `X-Agent`（可选，写入 request_log 的 session/agent 维度，用于会话用量）。
- 请求 ID：优先 `X-Request-Id`（校验安全字符与长度 ≤64），否则服务端生成 `req_<ULID>`；响应头必回。
- 错误统一 OpenAI 兼容格式：

```json
{
  "error": {
    "message": "Rate limit exceeded for client mobile-app",
    "type": "rate_limit_error",
    "param": null,
    "code": "NMX_RATE_LIMITED"
  }
}
```

### 3.2 端点

| 方法 | 路径 | 说明 | 备注 |
| --- | --- | --- | --- |
| POST | `/v1/chat/completions` | OpenAI Chat Completions | `model` 为对外模型 ID（route.alias / code）；支持 `stream: true` SSE |
| POST | `/v1/responses` | OpenAI Responses API | 支持 `stream` 事件（`response.created`/`response.output_text.delta`/`response.completed` 等映射） |
| POST | `/v1/embeddings` | Embeddings | 未来协议适配；`model` 同样按路由/模型映射 |
| GET | `/v1/models` | 模型列表 | 需网关允许 `allow_model_list`；返回该网关授权路由对应的对外模型 ID 列表（不暴露内部供应商/模型路径） |
| POST | `/v1/messages`（可选） | Anthropic 协议入口 | 如网关对外协议包含 Anthropic 时启用；内部统一 IR 转上游 |

请求体校验（Zod/JSON Schema）：
- `model` 必填、长度限制；`messages`/`input` 结构校验；`stream` 布尔；`temperature/top_p/max_tokens` 范围；超出上限/类型错误返回 400 `invalid_request_error`。
- 协议能力差异（如 `reasoning_effort`、tool calls）按适配器支持矩阵检查，不支持时返回 400/422 明确错误码。

### 3.3 SSE 流式响应契约

- 响应头：`Content-Type: text/event-stream`、`Cache-Control: no-cache`、`Connection: keep-alive`、`X-Accel-Buffering: no`、`x-nexmux-request-id`。
- 事件格式：`data: <JSON>\n\n`（OpenAI 协议按既有 `data: {...}` + `data: [DONE]`；Responses 事件按 `event: <type>\ndata: {...}\n\n`）；心跳注释 `: ping` 每 15s（无业务事件时）。
- 首 token 之前失败：可尝试 Failover/重试，最终失败返回 HTTP 错误 JSON（尚未发送 SSE 头）。
- 首 token 之后失败：不能再切换上游；发送协议内 error 事件（如 `{"error":{...}}`）并结束流；记录 `UNFINISHED`/`ERROR`（含已产生 usage）。
- 客户端断开：立即 `AbortController.abort()` 取消上游请求；记录 `CANCELLED`、已产生 usage/attempt。
- 超时：路由/Provider 首 token 超时（配置）与总时长超时；以协议错误事件/HTTP 504 返回。

### 3.4 响应头与可观测

- 可选用量头（非流式响应末尾/流式 `[DONE]` 前由上游 usage 汇总）：`x-nexmux-usage-input-tokens`、`x-nexmux-usage-output-tokens`、`x-nexmux-usage-total-tokens`、`x-nexmux-cost`（受安全策略限制是否暴露给客户端；默认仅内部日志/未定价时省略）。
- 每次请求生成 `request_log`、`request_attempt[]`、`route_decision`、`billing_record` 事件，异步写入与观测（见 06/07/08）。

## 4. 请求/响应 Schema 与共享契约

- 所有外部输入在 `nm-core` 定义 Zod schema 或 JSON Schema（请求 DTO 与 `ApiRegistry` schema 保持一致），由端点层校验；服务层再做业务校验。TypeScript 类型由 schema 派生（`z.infer`）或手工保持同步，避免多处漂移。
- VO 仅包含传输安全字段：`ProviderVo` 不含 `secret_cipher` 明文；`CredentialVo` 仅 `id/name/hint/status/lastUsedAt`；`ClientVo` 不含 AppKey 明文（创建/轮换响应单独返回一次性 `secret`）。
- 错误码命名：领域业务码放 `nm-core` `<Feature>Codes`（如 `ProviderCodes`、`RouteCodes`、`ClientCodes`、`SettingsCodes`），框架/通用错误用 Comlino 标准码；网关对外错误映射表 `NMX_AUTH_* / NMX_RATE_LIMITED / NMX_QUOTA_EXCEEDED / NMX_ROUTE_NOT_FOUND / NMX_UPSTREAM_* / NMX_TIMEOUT / NMX_NO_AVAILABLE_MEMBER`；映射关系在 `09`/`11`/`10` 文档维护。
- 版本与兼容：管理面 `/api/d/**` 以页面契约为准，字段新增保持向后兼容（新增字段不破坏旧前端；破坏性变更需升级页面与契约测试）；数据面 `/v1/**` 遵循 OpenAI 兼容性并保留 `x-nexmux-*` 扩展；废弃字段至少保留一个发布周期并在文档标注。

## 5. OpenAPI 与契约测试

- `nm-console` 端点的 `ApiRegistry` 元数据（`id/method/path/access/schema`）作为 OpenAPI 生成来源；`/v1/**` 在 `nm-runtime` 维护独立 OpenAPI 片段（按协议适配器生成/手写 schema），统一汇总到 `docs` 或运行时 `/openapi.json`（生产环境受控）。
- 现有契约测试：
  - `packages/nm-console/test/contract.test.ts`：页面 YAML 引用的 `/api/d/**` 必须匹配已注册端点、页面/资源/模块/打包一致性；
  - `mock-endpoints.test.ts`：端点行为、过滤、错误码、分页、成本/监控 DTO 断言；
  - 目标新增：路由/配置快照发布一致性测试、事件/流式契约测试、权限矩阵测试（每端点/资源码）、OpenAPI schema 校验。
- 页面与 API 权限分别校验：页面 `access`（Pactor 层）不等于 API 资源授权；同一操作必须两端都声明对应资源码。

## 6. 关联文档

- [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [安全与权限](./10-security-and-permissions.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
