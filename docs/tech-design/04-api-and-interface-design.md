# 04 接口与契约设计

| 项 | 内容 |
| --- | --- |
| 状态 | 已落地（第二阶段）：`/api/d/**` 真实数据库实现，`/api/internal/config/snapshot` 与 `/v1/**` Gateway 路由已启用；旧 mock 端点已删除 |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [安全与权限](./10-security-and-permissions.md) · [熔断限流](./11-circuit-breaker-and-rate-limiting.md) |


> **实现状态（2027-01-01）**：
> - 管理端 `/api/d/**` 全部经 `ApiRegistry` 注册并改为 `resource`（`nexmux.console.*:view|manage|publish|rotate-secret|invoke`）或 `internal`（`/api/internal/config/snapshot` + `nexmux.console.internal:read`），所有路由显式声明 `access/schema/dataScope/id/summary/tags`，写操作声明 `audit`。
> - 页面 `access` 同步迁移为 resource 并引用真实资源码；`/console/users`、`/console/roles`、`/console/login-logs`、`/console/audit` 复用 `@comlino/ui-admin` 的 `comlino.console.*` 页面与 `/api/iam/*`、`/api/identity/*`、`/api/audit/*` 框架接口；`/console/profile` 使用 `/api/auth/me`、`/api/auth/password`；`/api/d/iam-*`、`/api/d/audit-*`、`/api/d/profile*` 与 `/api/d/route-groups*` 模拟端点已删除。
> - 新增/真实化端点：`/api/d/model-catalog`、`/api/d/price-books*`、`/api/d/route-monitor(-live)`、`/api/d/alert-rules*`、`/api/d/alert-events`、`/api/d/alert-evaluate`、`/api/d/cost-reconciliation`、`/api/d/plugins*`、`/api/d/tools*`、`/api/d/debug/*`（走 Runtime 内部调试通道）；旧 `/api/d/models*` 保留兼容映射到 ProviderModel 目录聚合（不再有逻辑模型资产语义）。
> - 运行时数据面（受控例外，经 `ApiRegistry.registerSystem` 注册为系统路由，AppKey 鉴权）：`POST /v1/chat/completions`、`POST /v1/responses`、`GET /v1/models`，以及按网关限定的 `/gw/:clientCode/v1/chat/completions`、`/gw/:clientCode/v1/responses`、`/gw/:clientCode/v1/models`；错误统一为 OpenAI 兼容 `{ error: { message, type, param, code } }`。`GET /metrics` 暴露 Prometheus 指标。
> - 内部快照接口支持 `ETag: "<snapshotHash>"`、`If-None-Match` 304、原子替换与失败保留旧快照；Runtime 进程可通过 `HttpSnapshotSource` 条件拉取，内嵌挂载通过进程内快照源并在配置写后失效刷新。
> - 兼容说明：列表/监控 DTO 在第二阶段保持旧 VO 字段（`page` 同时存在，目标 `pageNo` 仍按兼容策略输出 `total/page/pageSize`）；SQLite 测试与 MySQL/PostgreSQL live 方言集成测试已于 2027-01-02 执行通过（见 `docs/superpowers/plans/2027-01-01-nexmux-phase3-production-plan.md`）。


## 1. 接口分层与通用约定

### 1.1 API 分区

| 分区 | 前缀 | 调用方 | 说明 |
| --- | --- | --- | --- |
| 管理面 API（Console API） | `/api/d/**`（保持现有页面契约路径） | 管理控制台（Comlino Admin 会话） | CRUD、查询、配置发布、观测查询、I/O（SSE/长轮询）；全部经 `ApiRegistry` 注册并声明 `access`/`schema`/`dataScope` |
| 内部接口（Internal API） | `/api/internal/**` | Console ↔ Runtime（服务身份） | 配置快照、实时监控内存快照、明细日志拉取等；走 `ApiRegistry`，`access: internal`（service 主体 + 资源码 + 网络策略），不对外暴露（详见 2.9） |
| 数据面 API（Gateway API） | `/v1/**` | 外部应用（AppKey） | OpenAI/Responses/Anthropic 兼容协议、`/v1/models`；由 `nm-runtime` 提供，可通过 `apps/gateway` 或 `apps/console`（单应用内嵌 runtime）对外暴露，路径/契约完全一致；因前缀非 `/api/`，采用 `nm-runtime` 声明式 `GatewayRouteRegistry`（受控例外，见 §3 与 12 §4.3），仍禁止散落裸 Fastify 路由 |
| 运维/系统接口 | `/healthz`、`/readyz`、`/metrics` | 运维/K8s/Prometheus | 由宿主系统路由或 `ApiRegistry` 显式 `system` 路由注册；`/metrics` 仅内网/服务身份；不对外暴露 |
| IAM 复用接口 | `/api/iam/users`、`/api/iam/roles`、`/api/iam/roles/options` 等 | 控制台用户/角色页面 | 复用 Comlino Admin IAM 能力（用户/角色/绑定/选项），Nexmux 不重复造账号接口 |

> **运行时 API 双挂载**：`/v1/**`（以及 `/metrics`、`/healthz`、`/readyz`）由 `nm-runtime` 组件提供；`apps/gateway` 只是超轻量壳，`apps/console` 也可在同一应用内装配 `nm-runtime`（单应用部署，不部署 gateway），两者使用同一实现与同一 API 契约。Console 单应用形态下 `/api/d/**` 仍按管理面访问策略保护，`/v1/**` 作为外部运行时接口按网关鉴权（AppKey/限流/配额）工作，部署层按路径/端口/Ingress 规则隔离管理面与数据面访问。

### 1.2 通用 HTTP 约定

- 协议： HTTPS（生产）；JSON UTF-8；流式接口 `text/event-stream`。
- 请求头：
  - `Content-Type: application/json`（GET 除外）
  - `X-Request-Id`（可选，客户端传入；服务端未传时生成 ULID，响应回传）
  - `traceparent`（W3C Trace Context，OTel 兼容）
  - `Idempotency-Key`（写操作可选，用于重试幂等，保留 24h）
  - `If-Match: <updatedAt>`（配置写操作 `updated_at` 乐观锁，条件更新；冲突返回 409）
- 响应头：
  - `X-Request-Id`、`traceparent`
  - Console API 响应 JSON；Gateway API 按 OpenAI 协议响应，附加 `x-nexmux-request-id`、`x-nexmux-route`（可选）、`x-nexmux-config-hash`（可选，当前快照 hash）
- 状态码：遵循 HTTP 语义 + Comlino `StatusCode`（`RESOURCE.NOT_FOUND`→404、`RESOURCE.CONFLICT`→409、`COMMON.VALIDATION_FAILED`→400、`BUSINESS.RULE_VIOLATION`→422、`AUTH.*`→401/403、`SERVICE.RATE_LIMITED`→429、5xx 服务错误）。
- 时间：所有时间字段 ISO 8601 UTC（如 `2026-12-31T08:30:00.000Z`）；页面按框架 Settings 中 `nexmux.service.timezone`（快照内设置）本地化展示；日期范围筛选 query 使用 `start`/`end`（`YYYY-MM-DD`，含端点）。
- 分页与排序：
  - 请求：`pageNo`（默认 1）、`pageSize`（默认 20，最大 200；用量明细可用 50/100）；`sortBy`/`sortOrder` 仅在端点白名单内允许，未列入白名单直接 400，并追加稳定 tie-breaker（如 `requested_at DESC, request_log_id DESC`）保证分页稳定；
  - 响应：`{ items: T[], total: number, pageNo: number, pageSize: number }`；当前 mock 返回 `total/page/pageSize`（`page` 保留兼容，目标统一 `pageNo`，旧字段过渡期内同时返回）。
- 错误响应（Comlino Result 封装）：

```json
{
  "success": false,
  "code": "NEXMUX_PROVIDER.IN_USE",
  "message": "存在 2 个关联模型，不可删除",
  "requestId": "req_01J...",
  "details": [{ "field": "code", "code": "DUPLICATE", "message": "供应商标识已存在" }]
}
```

- 成功响应：`{ "success": true, "code": "OK", "data": ..., "requestId": "..." }`（列表 `data` 为分页对象/数组按约定）。`/api/d/**` 业务接口使用 Result 封装；`/api/sitemap`、`/api/pages/:id`、`/api/fragments/:id` 为 Pactor 宿主原生响应，不使用 Result 封装。
- 幂等与并发：配置更新（如启用/停用/发布/保存）使用 `updated_at` 乐观锁（`If-Match` 或请求体携带旧 `updatedAt`，服务端条件更新；不另加通用 `version` 列），影响 0 行返回 409 `RESOURCE.VERSION_CONFLICT`；发布路由/配置变更附带 `changeSummary` 写入框架审计，并在写成功后使配置快照缓存失效（快照以 `snapshotHash` 标识，无全局修订号）。
- 内容类型与大小限制：JSON body 默认 ≤1MB（图片/多模态走上传或 base64 限制单请求 ≤20MB，按部署配置）；拒绝未知 Content-Type。

### 1.3 资源命名与访问声明

- 端点通过 `ApiRegistry` 注册，`id` 命名 `<extension>.<feature>.<action>`（如 `nexmux.console.provider.list`、`nexmux.console.route.publish`、`nexmux.console.monitor.read-route-monitor-live`）。
- 每个端点必须声明 `access`（`public` / `authenticated` / `resource` / `service` / `internal`）；管理面业务接口默认 `resource`（登录 + 资源码）；`authenticated` 仅表示已登录、不代表业务授权；`public` 仅显式匿名场景（如 OAuth 回调依赖签名 state）；健康检查/`/metrics` 用 `service`/`internal`/系统路由 + 内网策略；Console↔Runtime 内部接口使用 `internal`（service 主体 + 资源码 + 网络策略），不得使用 `authenticated` 代替。
- 路由声明 `dataScope: { require: 'none', reason: 'Nexmux platform global table' }` 的场景按 Comlino 规范显式标注，并使用 `globalRepository` 显式过滤。

## 2. 管理面接口设计（`/api/d/**`）

> 第一阶段 mock 端点已实现页面所需契约（下表“现状”多数可由当前 `packages/nm-console/src/server` 找到对应 mock），目标阶段由 `nm-console` 调用 `nm-core` Service 实现；路径保持兼容或显式版本迁移。所有 `/api/d/**` 列表默认支持统一分页与排序参数（`sortBy`/`sortOrder` 可选，白名单）。下表资源码中 `provider:view` 等简写均指 `nexmux.console.<entity>:<action>` 完整资源码（如 `nexmux.console.provider:view`）。所有 `/api/d/**` 路由声明 `dataScope: { require: 'none', reason }`（平台全局表）并使用 `globalRepository`。

### 2.1 概览与统计（Stats）

| 方法 | 路径 | 说明 | 主要参数/响应 | 资源码 |
| --- | --- | --- | --- | --- |
| GET | `/api/d/call-logs-export` | 导出调用日志 CSV | query `start,end`（最大 31 天，最多 5000 行）；返回 `{ filename, mimeType:'text/csv; charset=utf-8', content, rowCount, columns, redacted:true }`；仅导出标量列（时间/requestId/状态/HTTP/路由/供应商/模型/延迟/TTFT/Token/成本/错误码），不含 Prompt/响应/密钥/主体 JSON；按 `authorization.fields`（字段键 `callLog.time|cost|model|provider|...`，`omit` 删列 / `mask` 值替换 `***`）应用字段级权限；CSV 公式注入防护；资源 `nexmux.console.ops:export` + 审计 `nexmux.call-log.export` |
| GET | `/api/d/stats-dashboard` | 监控概览聚合 | query: `start,end`；响应 `range, stats, trend, trendSummary, models, providers, gateways`（与 02 文档实体聚合口径一致） | `nexmux.console.ops:view` |
| GET | `/api/d/stats-model-usage` | 模型用量 | `start,end`；响应 `items,total,summary,trend,trendSeries,distribution` | `nexmux.console.ops:view` |
| GET | `/api/d/stats-provider-usage` | 供应商用量 | 同上 | 同上 |
| GET | `/api/d/stats-client-usage` | 网关用量 | 同上 | 同上 |
| GET | `/api/d/stats-provider-availability` | 可用性监控 | `start,end`；响应 `providers,compare,errors,summary` | 同上 |
| GET | `/api/d/stats-session-usage` | 会话用量 | `start,end,agent,model,gateway,provider,route`；响应 `items,summary,trend,modelDistribution,agentDistribution,projectDistribution,toolUsage,options...` | 同上 |

### 2.2 供应商、供应商模型与模型目录（Provider / ProviderModel / ModelCatalog / Pricing）

> **模型目录口径**：`nm_provider_model` 即供应商的模型目录条目（实际可调用实例），不建 `model`/`model_catalog` 表。路由成员直接引用 `providerModelId`。ModelCatalog 是按 `model_family` 聚合 `nm_provider_model` 的**只读视图**，不提供模型资产 CRUD/供应商绑定接口。

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/provider-templates` | 供应商库模板列表（来自已启用供应商插件，如 `default-providers`） | 分类筛选/搜索/已接入状态（按 `source_template` 统计）/所属插件；初始系统无预置供应商时按已启用插件模板展示；资源 `provider:view` |
| GET | `/api/d/provider-templates/:code` | 模板详情 | 预置配置、默认模型预设、能力、协议、`adapterId`、授权方式；只读（模板不落库）；资源 `provider:view` |
| GET | `/api/d/provider-diagnostics` | 供应商适配器诊断 | 对已创建供应商逐一检查内置协议或插件适配器是否可用；插件停用/卸载后引用其 `advanced.adapterId` 的供应商标记 `available=false`、`source=missing` 并汇总 `missingProviders/missingProtocols`；资源 `provider:view` |
| GET | `/api/d/providers` | 供应商列表 | 搜索 `keyword`、分页；卡片聚合可用模型数/状态（`provider:view`）；全新安装为空，不预置数据 |
| POST | `/api/d/providers` | 创建供应商（从模板快速接入/自定义） | body 可含 `templateCode`（从插件模板注册表复制默认值写入 `nm_provider`，记录 `source_template`，可覆盖 baseUrl/协议/默认模型/高级配置；不回写模板）+ 基础信息+协议+凭证+模型/高级参数；凭证只写不回显；`provider:manage` |
| POST | `/api/d/providers/:code/toggle` 或 `PATCH /api/d/providers/:code` | 启停/更新 | 启停影响模型可用性；冲突/引用校验；记录框架审计并触发配置快照刷新 |
| GET | `/api/d/providers/:code` | 供应商详情 | 返回 `detail`（含凭证掩码/key_status、模型数量、`advanced` 各分组配置）；敏感字段仅掩码 |
| PUT | `/api/d/providers/:code` | 编辑供应商 | 更新基础/连接/高级配置；提交框架审计并触发配置快照刷新 |
| DELETE | `/api/d/providers/:code` | 删除供应商 | 存在关联模型时 422 `NEXMUX_PROVIDER.IN_USE`（业务状态码） |
| POST | `/api/d/providers/:code/pull-models` | 拉取上游模型目录 | 调用 ProviderAdapter.listModels，写入/刷新 `nm_provider_model`（`model_family` 按约定归一）；失败保留旧目录；返回目录/缓存时间；`provider:manage` |
| GET | `/api/d/providers/:code/models` | 供应商模型目录条目列表 | 返回 `nm_provider_model` 条目（目录元数据、成本方案 code、启用状态）；`provider:view` |
| POST | `/api/d/providers/:code/models` | 手动添加供应商模型 | 自定义模型；`upstreamModelId`、`modelFamily`、展示/上下文/能力/默认参数、成本方案 code/倍率；`provider:manage`；提交审计并触发快照刷新 |
| PUT | `/api/d/providers/:code/models/:modelId` | 编辑供应商模型条目 | 目录元数据、默认参数/能力、成本价格方案 code、`costRate`、`modelFamily`；`provider:manage`；提交审计并触发快照刷新 |
| POST | `/api/d/providers/:code/models/:modelId/enable` / `disable` | 模型目录条目启用/停用 | 与 `nm_provider_model.enabled` 对应；被路由引用时停用提示/校验引用；提交审计并触发快照刷新 |
| POST | `/api/d/providers/:code/models/:modelId/invoke-test` | 供应商模型调用测试 | 发送测试请求（Mock 阶段模拟；真实阶段走 Runtime 内部调试通道），返回状态与回复摘要，不暴露凭证 |
| POST | `/api/d/providers/:code/connection-test` | 连接测试/校验密钥 | 不返回密钥；超时/错误脱敏摘要 |
| GET | `/api/d/model-catalog` | 模型目录（只读聚合） | 按 `model_family` 聚合 `nm_provider_model`；`keyword,typeChip,provChips,pageNo,pageSize`；返回分页+筛选项（型号、供应商实例数、能力、路由引用摘要） |
| GET | `/api/d/model-catalog/:family` | 型号目录详情（只读） | 列出各供应商的 `nm_provider_model` 实例、默认参数/能力、成本方案引用、被哪些路由/成员引用；不提供写操作 |
| GET/POST | `/api/d/price-books` | 价格方案列表/新建 | 按 `priceDomain`（当前 `MODEL_GATEWAY`，预留 `TOOL_INVOKE`/`PLUGIN_SERVICE`）+ `purpose=COST|SELL` 筛选；新建必须指定 `priceDomain/purpose/code` 并生成初始 DRAFT 版本；支持 `pricingUnit=CURRENCY|CREDIT`（缺省 `CURRENCY`；`CREDIT` 仅 `SELL` 允许，档位值为每 1 积分可兑换的 Token 数且必须 > 0）；`code` 全局唯一；资源 `pricing:view` / `pricing:manage` |
| GET | `/api/d/price-books/:code` | 价格方案详情/版本历史 | 返回 `priceDomain`、`purpose`、各版本档位/时段/状态/生效时间与当前 ACTIVE 版本 |
| POST | `/api/d/price-books/:code/versions` | 新建价格版本 | 已发布版本不可修改；创建 DRAFT；可传 `pricingUnit`（缺省沿用上一版本）与 `tiers`；提交审计 |
| POST | `/api/d/price-books/:code/versions/:version/activate` | 激活价格版本 | 校验 `priceDomain + purpose` 与引用方兼容（nm_provider_model 仅 `MODEL_GATEWAY/COST`、路由/成员仅 `MODEL_GATEWAY/SELL`）；旧 ACTIVE → ARCHIVED；写框架审计并触发配置快照刷新；`pricing:manage` |
| POST | `/api/d/price-books/:code/versions/:version/archive` | 归档版本 | 不可归档唯一 ACTIVE（需先激活新版本）；写审计 |
| GET | `/api/d/provider-options`、`/api/d/route-member-options` | 选项数据源 | `route-member-options` 直接返回供应商模型实例（`providerModelId`、provider、`modelFamily`、`upstreamModelId`、启用状态、可选售价方案），不经过逻辑模型 |

> 旧 `/api/d/models*`（模型资产 CRUD、`:code/suppliers` 绑定、`:code/price-versions`）随产品页面迁移移除：读接口可临时映射到 `/api/d/model-catalog`，写接口返回 405/410；不再保留“逻辑模型资产”语义。

> **供应商初始状态与模板来源**：全新安装/初始化不创建任何 `nm_provider`/`nm_provider_model`/`nm_provider_credential` 记录，也没有模板表；`/api/d/provider-templates*` 的数据来自已安装启用的供应商插件在 `providerTemplates` 注册表中的声明（官方常用供应商定义由 `default-providers` 插件提供，一个插件可含多个供应商）。插件停用/卸载后其模板下架，已创建供应商实例保留但 `source_template` 维持逻辑引用；模板的 `adapterId`（缺省为 `protocol`）在创建供应商时写入 `nm_provider.advanced_json.adapterId`；若实例引用的 `adapterId` 缺失（插件停用/卸载），网关跳过该候选不静默降级，并由 `/api/d/provider-diagnostics` 报告。第三方供应商插件可注册自有命名空间前缀的模板与适配器。

### 2.3 路由（Route）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/routes` | 路由列表（卡片） | `keyword`、`model`（按模型/型号过滤）、`pageNo/pageSize`；返回列表 + 路由组/策略/摘要 |
| GET | `/api/d/routes/:code` | 路由详情 | 元信息、成员（含 `providerModelId/modelFamily`）、售价方案引用、规则、意图模型、策略/调度/上下文/内容处理完整配置、版本摘要 |
| POST | `/api/d/routes` | 新建路由 | 支持模板/智能创建后保存草稿；`route:manage` |
| PUT | `/api/d/routes/:code` | 更新路由 | 保存草稿：只更新 `nm_route.config_json` 并置 `has_unpublished_changes=true`（不新建 `nm_route_version`；版本只在发布/回滚时生成）；校验 `providerModelId` 成员引用存在/启用、售价方案引用与规则结构 |
| POST | `/api/d/routes/:code/publish` | 发布路由 | 生成新 `nm_route_version`、更新状态 `ENABLED`，提交框架审计并触发配置快照刷新；`route:publish` |
| POST | `/api/d/routes/:code/enable` / `disable` | 启停路由 | 停用后 Runtime 不再匹配；提交框架审计并触发快照刷新 |
| POST | `/api/d/routes/:code/rollback` | 回滚到历史版本 | 复制历史版本为新的 `nm_route_version`，保留历史；提交审计并触发快照刷新；`route:publish` |
| POST | `/api/d/routes/:code/simulate` | 模拟路由/决策 | 输入样例请求摘要，返回匹配规则/候选/策略/预计命中的供应商模型（不实际调用上游） |
| GET | `/api/d/routes/:code/versions` | 路由版本列表/详情 | 版本、状态、变更摘要、时间 |
| GET | `/api/d/routes/:code/decisions` 或 `/api/d/route-monitor` | 路由决策/监控数据 | 实时数据见 2.5；决策记录读写 `nm_request_log.trace_json.decision`（实时流水：内存优先/DB 回退或 `DATABASE_ONLY` 查最近 `nm_request_log` 记录） |
| GET | `/api/d/route-templates`、`/api/d/route-smart-create`（POST `/api/d/ops/route-smart-create`） | 模板/智能创建 | 智能创建入参 `{ prompt, modelFamily, providerModelId? }`，返回草稿；需校验模型/供应商模型可用 |

### 2.4 网关（Client / Gateway）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/clients` | 网关列表（卡片） | `keyword,pageNo,pageSize`；返回状态/协议/授权路由数/有效期/AppKey 摘要 |
| POST | `/api/d/clients` | 新建网关 | 基础/对外访问/路由授权/配额/限流/`billingPolicy`（`sellPriceBookCode`+`billingMultiplier`，可选）；`sellPriceBookCode` 必须指向存在的 `SELL` 方案，`billingMultiplier` 必须 > 0；返回一次性 AppKey Secret（仅创建响应） |
| GET | `/api/d/clients/:code` | 网关详情 | 含 AppKeys 摘要、授权路由、配额/限流规则、`billingPolicy`（`sellPriceBookCode`/`billingMultiplier`）、接入信息（不返回 Secret） |
| PUT | `/api/d/clients/:code` | 编辑网关 | 基础配置+规则数组+`billingPolicy` 更新（部分字段更新保留未提交字段）；提交框架审计并触发快照刷新 |
| DELETE | `/api/d/clients/:code` | 删除网关 | 确认后删除；提交框架审计并触发快照刷新 |
| POST | `/api/d/clients/:code/enable` / `disable` | 启停网关 | 停用后 AppKey 调用被拒绝；提交框架审计并触发快照刷新 |
| POST | `/api/d/clients/:code/app-keys` | 新建 AppKey | 返回 AppKey ID + Secret（仅一次）；提交框架审计并触发快照刷新 |
| POST | `/api/d/clients/:code/app-keys/:appKeyId/rotate` | 轮换 Secret | 旧 Secret 立即失效；返回新 Secret（仅一次）；提交框架审计并触发快照刷新 |
| PATCH/DELETE | `/api/d/clients/:code/app-keys/:appKeyId` | 更新/吊销 AppKey | 吊销后不可用 |
| PUT（或子资源快捷操作） | `/api/d/clients/:code` 的 `config_json.routeGrants` | 路由授权增删 | 路由授权作为网关配置的一部分随网关保存；校验路由存在；提交框架审计并触发快照刷新 |
| PUT（或子资源快捷操作） | `/api/d/clients/:code` 的 `config_json.quotaRules` / `rateLimitRules` | 配额/限流规则增删改/启停 | 规则带内部 id/status 存在网关 `config_json`；整体保存或薄子资源操作改写同一 JSON；提交框架审计并触发快照刷新 |
| PUT（或子资源快捷操作） | `/api/d/clients/:code` 的 `billingPolicy` | 网关级定价与计费策略 | `{ sellPriceBookCode, billingMultiplier }` 存入 `config_json.billingPolicy`；`sellPriceBookCode` 为空串=继承路由/成员售价方案，非空必须为存在的 `SELL` 价格方案；`billingMultiplier` 正数（默认 `1`）；优先级：网关 `sellPriceBookCode` > 路由成员 `sellPriceBookCode` > 路由 `pricing.sellPriceBookCode`；提交框架审计并触发快照刷新 |
| GET/POST/DELETE | `/api/d/client-templates[/:code]` | 网关模板 | 另存为模板/从模板创建/删除模板；模板不含密钥明文 |
| GET | `/api/d/clients/:code/access-guide` | 接入信息（Base URL、协议示例、AppKey ID 提示） | 不返回 Secret；可供页面 GatewayAccess 组件消费 |
| POST | `/api/d/clients/:code/chat`（或 WebSocket/SSE 经网关） | 网关对话测试（目标） | 真实阶段可走 `/v1/**` 携带测试 AppKey；Mock 阶段由客户端 actions 模拟流式 |

### 2.5 监控、日志与观测（Ops / Monitor）

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/route-monitor` | 路由执行状态/历史汇总（保留第一阶段契约） | `start,end,route`；返回 `summary,groups,routes,focusRoute,focusDecisions,routeOptions,decisions`；目标由 `nm_request_log`/`nm_metric_aggregate` 聚合；历史决策读取 `nm_request_log.trace_json.decision` |
| GET | `/api/d/route-monitor-live` | 实时路由监控快照 | query `streamRange=live|YYYY-MM-DD`；返回 `generatedAt,windowSeconds,streamRange,streamRanges,summary,buckets(12×5s),routes(实时状态+规则+模型权重),events(带规则/步骤),source(MEMORY|DATABASE),fallback?`；按 `liveMonitorMode`：`MEMORY_FIRST` 默认优先读 Runtime 内存快照（同进程，或分离部署经 `/api/internal/live/route-monitor` 短超时读取；不可用/超时/无数据回退 DB）；`DATABASE_ONLY` 直接查询 `nm_request_log` 最近 60s/日期范围聚合（日期计数用 `nm_metric_aggregate(DAY)`）；不使用 Redis；详见 06/08 |
| GET | `/api/d/route-monitor/stream`（目标） | 实时 SSE 推送（可选替代轮询） | `text/event-stream`；事件 `snapshot`/`event`/`heartbeat`；与轮询接口共享快照 schema |
| GET | `/api/d/route-monitor/:routeCode/rules`（或直接随 live 返回） | 路由决策规则 | `strategy/strategySummary/decisionRules/models`；从快照读取 |
| GET | `/api/d/call-logs` | 调用日志列表 | `start,end,status,gateway,model`（按 `model_family`）,`provider,route,pageNo,pageSize,email,appKey`；返回 `items,total,filteredText,retentionDays,detailRetentionDays`（数据库摘要留存 vs 本地明细最大归档天数） |
| GET | `/api/d/call-logs/:id` | 调用日志详情 | 返回基础信息、trace 步骤、用量/计费、成本明细、网关用量、错误、`detailAvailable`/`detailExpiresAt`、prompt/response 明细（仅 `FULL` 且本地文件未过期时按 `detail_ref_json` 的 nodeId/file 经内部接口 `GET /api/internal/request-details/:requestId` 向对应 Runtime 节点拉取；已过期/节点不可用或 `METADATA_ONLY` 返回明细不可用/未留存说明，摘要照常返回）、`retentionDays`/`retentionUntil` |
| GET | `/api/d/request-log-model-options` | 日志筛选项 | models（`model_family` 列表）/providers/protocols/routeGroups/gateways/routes |
| GET | `/api/d/costs`、`/api/d/costs/:id` | 成本明细列表/详情 | 时间/模型（`model_family`）过滤；证据链字段（成本/售价方案 code+version、pricingSnapshot、usage 拆分、计算过程） |
| — | **框架能力复用** | 登录日志 / 操作审计（访问日志） | **不新增 Nexmux 接口/表**：直接使用 Comlino Admin LoginAudit / Audit 的查询 API 与页面能力；Nexmux 写操作通过框架审计服务提交事件（见 [07](./07-logging-and-audit.md)）。当前 mock 的 `/api/d/audit-*` 仅在第一阶段页面原型中使用 |
| GET | `/api/d/monitor/alerts`（目标扩展） | 告警列表/事件 | 供插件/运维；见 06 |

### 2.6 基础框架能力复用与设置（Settings）

**不新增用户/角色/登录日志/操作审计接口与表**：这些由 Comlino Admin 框架提供，Nexmux 不重复定义、不代理重写：

| 能力 | 提供方 | Nexmux 的接入方式 |
| --- | --- | --- |
| 用户管理（创建/详情/启停/重置密码/角色分配） | Comlino Admin IAM（`/api/iam/users/**` 等框架接口） | 控制台「系统 → 用户」页面直接绑定/复用框架接口与组件；不新增业务表/端点 |
| 角色与权限（角色、授权、成员、资源目录） | Comlino Admin IAM（`/api/iam/roles/**`、`/api/iam/resources/catalog` 等） | 「系统 → 角色 / 角色详情」复用框架接口；Nexmux 仅向资源目录注册自身资源码 |
| 登录日志 | Comlino LoginAudit | 「系统 → 登录日志」复用框架日志查询/页面 |
| 操作审计（访问日志） | Comlino Audit | 「系统 → 访问日志」复用框架查询/详情 UI；Nexmux 写操作调用框架审计服务（before/after/diff 脱敏后提交） |
| 个人资料与密码修改 | Comlino Identity | 「个人资料」页复用框架资料/改密接口，不建业务 profile 表 |
| 资源与页面权限 | Comlino Resource/页面鉴权 | Nexmux 资源码经 `resource-catalog.yaml`/贡献注册；页面声明 `access` |

平台设置直接使用框架 Settings 服务/表（无重复的用户/审计/设置表）：

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET/PUT | 框架 Settings API（可经 `/api/d/service-settings` 薄适配层转发，key=`nexmux.service` / `nexmux.service.*`） | 服务设置读写 | **复用 Comlino Settings 表/服务**（不建 Nexmux 设置表）；按项更新校验（超时≥1000ms、`logRetentionDays`≥1、`detailLogRetentionDays` 1~90、`liveMonitorMode`∈`MEMORY_FIRST|DATABASE_ONLY` 等）；提交框架审计；影响运行时的项触发配置快照刷新 |
| GET/POST | 框架 Settings API（可经 `/api/d/appearance-settings` 薄适配层转发，key=`nexmux.appearance`） | 外观与导航读写 | **复用 Comlino Settings 表/服务**（不建 Nexmux 设置表）；全局/用户作用域按框架 Settings；实时保存；提交框架审计（可选） |
| — | `/api/iam/**`、框架 Audit/LoginAudit API、个人资料接口 | 框架内置 API | 不作为 Nexmux 自研端点/表重复实现；页面数据源直接引用框架接口或由框架页面承载 |

### 2.7 插件、工具与页面扩展接口（目标）

插件中心/配置/授权接口统一服务于供应商（含订阅授权）、工具/技能、监控、中间件四类后端能力插件（**v1 不含插件 UI/页面/插槽扩展，v2 规划**）。插件包为函数式契约（`manifest.yaml`（含 `targets`，由版本化 meta-schema 校验）+ 标准函数 + 标准 Schema（JSON Schema 语义、YAML 表达）；宿主内部用 Cordis Adapter 包装）；安装/启停由宿主 PluginManager 管理并受 `config/plugins.lock.yaml` 摘要校验，管理接口负责安装、配置、授权、查询、诊断与工具调用；配置校验使用标准 Schema（宿主内部可用 Zod 辅助，插件不依赖 Zod/SDK）。插件权限使用宿主固定静态资源码（`nexmux.console.plugin:view` / `nexmux.console.plugin:manage` / `nexmux.console.tool:view` / `nexmux.console.tool:invoke`），不按插件动态生成资源码（Comlino 资源目录启动期冻结）。

| 方法 | 路径 | 说明 | 关键点 |
| --- | --- | --- | --- |
| GET | `/api/d/plugins` | 插件列表 | 按类型（provider/tool-skill/monitor/middleware）/状态（READY/NEEDS_CONFIG/NEEDS_AUTH/ERROR/DISABLED）/官方或第三方/target 筛选；返回名称、版本、digest、状态、摘要、能力摘要、节点一致性诊断摘要；资源 `nexmux.console.plugin:view` |
| GET | `/api/d/plugins/:id` | 插件详情/设置元数据 | 返回 `manifest` 摘要（含 `targets`/版本/digest）、`setup` 表单 schema（字段/类型/校验，secret 字段不返回值）、`auth` 定义与授权状态、实例列表、能力注册摘要、诊断；secret 只返回是否已配置与掩码；资源 `nexmux.console.plugin:view` |
| POST | `/api/d/plugins/install` | 安装/升级插件 | 来源本地目录限定宿主白名单路径（仅单机/运维窗口），或 NPM/Git 固定 tag/tgz；校验 manifest meta-schema、`targets`、入口导出、标准 Schema、摘要/可选签名；写入内容摘要寻址的不可变插件目录并更新 `config/plugins.lock.yaml`（多副本部署以同一 lock + 插件制品由部署流水线分发，各节点校验一致；单副本 API 安装不热替换已加载代码，重启/重载适配器生效）；写框架审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/enable` / `disable` / `uninstall` | 插件启停/卸载 | 状态迁移写 `nm_plugin_instance`；卸载清理注册项（保留业务数据策略按插件声明）；写框架审计；资源 `nexmux.console.plugin:manage` |
| GET/POST/PUT | `/api/d/plugins/:id/instances[/:instanceKey]` | 插件实例配置读写/创建 | 非敏感配置写入 `nm_plugin_instance.config_json`；secret 字段加密/存引用（响应不回显明文）；按 `manifest.yaml` 的 `configSchema`/`setup`（标准 Schema）校验；状态更新（NEEDS_CONFIG/READY）；写框架审计；写后刷新插件适配器配置或提示重启（不热替换插件代码）；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/instances/:instanceKey/test` | 配置/连接校验 | 调用插件 `verify`/`testConnection`；超时限制；返回成功/失败摘要（不泄露密钥/内部敏感信息）；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/instances/:instanceKey/authorize` | 发起授权 | 按 `auth.type` 返回 `{ kind:'redirect', url }` / `{ kind:'device_code', userCode, verificationUri, interval }` / 本地校验结果；生成一次性签名 `state` 与 PKCE verifier，临时状态加密存 `nm_plugin_instance.auth_json.pendingAuth`（TTL 10 分钟、每实例仅一个进行中流程、新授权覆盖旧流程；多实例共享 DB）；状态置 `AUTHORIZING`；资源 `nexmux.console.plugin:manage` |
| GET | `/api/d/plugins/:id/auth/callback` | OAuth2 授权回调（浏览器跳转） | `access: public`（依赖一次性签名 state + 绑定 operator/实例 + 过期校验，非匿名业务）；从 `auth_json.pendingAuth` 校验并事务性消费 state/nonce、解密 PKCE verifier（单次使用），调用插件 `exchange` 换取 Token（加密保存）；失败记录脱敏错误；只允许回调白名单重定向回插件详情页（带状态）；写框架审计 |
| POST | `/api/d/plugins/:id/instances/:instanceKey/auth/poll` | 设备码/异步授权轮询 | 返回 pending/success/error；成功后保存 Token、状态 `READY`、记录账号/过期时间；超时/取消；限流轮询频率；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/instances/:instanceKey/refresh` | 手动刷新授权 | 调用插件 `refresh`/`status`（供应商 `refreshCredential`/`quotaProbe`）更新 Token/订阅状态；过期/失败置 ERROR/提示重新授权；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/instances/:instanceKey/revoke` | 断开授权/吊销 | 调用插件 `revoke`（尽力）、清除/失效 Token、状态回 `NEEDS_AUTH`；写框架审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/oauth/start` | 发起 OAuth2 授权 | body `{ method?: oauth2|device_code, redirectUri?, scopes?, clientId?, clientSecret? }`；`oauth2` 生成一次性 state、PKCE S256 code_verifier/challenge 与非 sensitive 元数据，加密写入 `nm_plugin_instance.auth_json.pendingAuth`（`{ cipher, expiresAt, method }`，TTL 10 分钟）并置状态 `AUTHORIZING`，返回 `{ kind:'redirect', url, state, redirectUri, expiresAt }`；`device_code` 调用设备授权端点，保存加密 device_code 并返回 `{ kind:'device_code', userCode, verificationUri, interval, expiresAt }`；写审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/oauth/callback` | OAuth2 授权码回调 | body `{ code, state }`；从共享 DB 解密 `pendingAuth`，校验 state/PKCE/过期（10 分钟）；state 不匹配不消费，过期清除并报错，成功则单次消费（清除 pendingAuth）后以 code_verifier 换 token；Token 加密存储，写审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/oauth/poll` | 设备码轮询 | 读取共享 DB 加密 pendingAuth（过期即清除），调用设备 token 端点：返回 `{ status:'pending', interval, expiresAt }` / `{ status:'authorized', plugin }` / `expired` / `denied` / `invalid`；`slow_down` 增加 interval；成功后清除 pendingAuth 并加密保存 Token；写审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/refresh` | 刷新 OAuth Token | 使用加密保存的 refreshToken 调用 `refreshUrl/tokenUrl`（grant_type=refresh_token），更新 accessToken/refreshToken 与 `expiresAt/refreshedAt`；失败置 `ERROR` 并提示重新授权；写审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/revoke` | 吊销授权 | 尽力调用 `revokeUrl`（refresh/access token，失败忽略），清除 Token 密钥（保留 clientSecret 等非 Token secret）与 auth 元数据，状态置 `NEEDS_AUTH` 并注销运行时能力；写审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/api-key/rotate` | 轮换 API Key | body `{ apiKey }`；加密覆盖保存新密钥，`auth.hint` 仅保留后 4 位；响应/日志不返回明文；写审计；资源 `nexmux.console.plugin:manage` |
| GET | `/api/d/plugins/lock` | 插件 lock 漂移诊断 | 对比已加载插件实际 digest/version 与 `plugins.lock.yaml`，返回 `{ registryAvailable, verified, entries[{id, lockedDigest, actualDigest, status: MATCH|MISMATCH|MISSING|UNLOCKED}], drift[], lockError? }`；多节点制品不一致/缺失/未入锁时 `verified=false`；资源 `nexmux.console.plugin:view` |
| POST | `/api/d/plugins/install` | 安装/升级插件 | body `{ source: { type: local|npm|git, path?/package+version?/url+ref+subdir? } }`（也接受扁平字段）；local 仅允许白名单根目录（`installRoots` 或 env `NEXMUX_PLUGIN_INSTALL_ROOTS`，默认 pluginsDir，realpath 越界拒绝）；npm 需精确 `x.y.z`，git 需固定 commit sha/版本 tag；制品复制到 `pluginsDir/.artifacts/<sha256>/` 内容寻址目录并更新 `plugins.lock.yaml`；当前进程不热替换已加载代码，`restartRequired=true`；写框架审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/upgrade` | 升级已安装插件 | 校验新制品 manifest.id 与被升级 id 一致；替换活动目录并保留 `.artifacts` 内容寻址副本，旧无引用制品清理；更新 lock；审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/:id/uninstall` | 卸载插件 | 删除活动目录、清理未引用制品、更新 lock，并清理 `nm_plugin_instance` 中该插件全部实例配置/密钥/授权记录；审计；资源 `nexmux.console.plugin:manage` |
| POST | `/api/d/plugins/reload` | 重载插件 | 重新扫描 `pluginsDir` 加载 lock 校验后的插件（对应 install/upgrade/uninstall 后重启/重载生效）；审计；资源 `nexmux.console.plugin:manage` |
| GET | `/api/d/plugins/:id/diagnostics` | 插件诊断 | 注册能力摘要、target/版本/digest 与节点一致性、`hooks[]` 与逐 hook `hookStats`（invocations/failures/timeouts/rejections/consecutiveFailures/circuitOpen/openedAt/lastError 脱敏）、工具/供应商订阅/监控调用统计、最近错误；不返回配置密钥/Token；资源 `nexmux.console.plugin:view`；页面 `/console/plugins/:id`（固定资源码 `nexmux.console.plugin:view`） |
| GET | `/api/d/tools` | 工具与 Prompt 技能目录 | 工具 id、名称、描述、输入/输出 schema 摘要、类别（tool/promptSkill）、所需资源、所属插件/目标；数据全部来自已启用插件注册表（核心不内置具体工具/技能/提示词/MCP 实现），无插件时为空；只读；资源 `nexmux.console.tool:view` |
| POST | `/api/d/tools/:toolId/invoke` | 调用工具（控制台/模型调试） | 按插件函数契约的 `inputSchema`/`outputSchema`（标准 Schema）校验、资源 `nexmux.console.tool:invoke`、超时/取消、权限/配额、输出大小限制；错误统一映射；不泄露内部凭据；记录 `nm_request_log`（模型调试 source=DEBUG；控制台工具调用 source=PLUGIN）与框架审计（敏感操作） |
| POST | `/api/d/prompt-skills/:name/render` | 渲染 Prompt 技能 | body `{ variables: {...} }`；按插件 `promptSkills` 的 `inputSchema` 校验变量后渲染 `{{var}}` 模板或调用动态 `render`（MCP prompts/get）；返回 `{ name, qualifiedName, pluginId, text, variables }`；未知技能 404、变量不合法 422；资源 `nexmux.console.tool:view` |
| GET | `/api/sitemap`、`/api/pages/:id`、`/api/fragments/:id` | 页面与导航（Pactor 宿主原生响应，非 Result 封装） | Console 壳合并内置页面（v1 无插件页面贡献）；按访问权限/资源裁剪菜单；DSL 页面服务端存储；`/api/pages/:id` 独立重新授权（匿名非 public→401、无资源→403、未知页面→404）；`/api/fragments/:id` 仅返回被 public 页面引用的片段（匿名）或按节点过滤后的片段 |
| — | 插件页面/插槽（**v2 规划，不在 v1 契约**） | 宿主 + 插件前端模块 | 后续版本再定义静态资源托管、页面/插槽注册、权限与错误边界；v1 manifest 不接受 `ui` 字段 |

> 插件运行配置/授权状态落 `nm_plugin_instance`（非敏感配置、secret 引用/密文、auth 元数据、`pendingAuth` 临时状态、插件版本/digest、状态），Token/密钥明文存框架 SecretStore（或加密列）；不新建各插件独立配置/授权表。OAuth 授权临时状态过期由 `retention-cleanup` 清理。运行时工具/中间件执行入口还包括数据面工具调用通道（按插件定义与 AppKey/client 授权，不直接暴露管理 API）。**MCP 不是独立插件类型**：MCP 接入插件在插件列表中以 `tool-skill` 类型出现，不新增核心表/接口，其 Server 配置走插件 `setup`，MCP tools/prompts 映射到同一工具/技能目录（`kind=promptSkill` 区分）；搜索类插件同样是普通 tool-skill 插件。插件全部停用或移除后 `/api/d/tools` 返回空集合，插件列表为空，系统其余管理与调用接口不受影响。

### 2.8 页面数据源契约

- 每个 Pactor 页面 YAML `dataSources` 引用的 `/api/d/**` 路径必须在 `ApiRegistry` 注册（`contract.test.ts` 扫描页面 YAML 校验）；新增/修改页面时同步更新契约测试。
- 页面查询参数命名与端点对齐（`start/end/pageNo/pageSize/keyword` 等）；隐藏详情页参数通过 `route.params`/`route.query` 传递（如 `roleId`、`:id`）。
- 页面动作 `request/util.request` 的响应解包沿用 Comlino envelope（`success/data/code/message`）；失败时 `actions.<id>.error` 处理，成功时 `actions.<id>.data`（注意 Pactor 动作 `id` 记录语义：成功为 `result.data`，失败为 `{ok:false,error}`）。

### 2.9 内部接口（`/api/internal/**`，非管理面公开 API）

内部接口统一经 Comlino `ApiRegistry` 注册（路径符合 `/api/` 业务前缀），访问策略固定 `internal`（service/system 主体 + 资源码 + 网络策略），路由声明 `dataScope: { require: 'none', reason }`；不暴露公网，服务身份凭据由框架安全配置/密钥注入并轮换，调用日志不记录密钥与正文。内部接口资源码由所属扩展静态声明（`nexmux.console.internal:read` / `nexmux.runtime.internal:read`），仅授予服务主体，不下发给普通用户角色。

| 方法 | 路径 | 调用方 → 提供方 | 说明 | 认证/超时/失败降级 |
| --- | --- | --- | --- | --- |
| GET | `/api/internal/config/snapshot` | Gateway/Runtime → Console（内嵌时走进程内快照源抽象，不经 HTTP） | 返回当前有效 ConfigSnapshot（`snapshotHash/generatedAt/providers/credentials/providerModels/routes/modelAliases/clients/appKeys/serviceSettings/priceBooks`，不含明文密钥）；响应 `ETag: "<snapshotHash>"`，请求带 `If-None-Match` 且一致返回 304 | `internal` + `nexmux.console.internal:read` + service 身份/网络策略；超时默认 2s（轮询间隔 2s 可配）；构建/校验失败返回 5xx 且不覆盖旧快照；Runtime 拉取失败保留当前快照并记录 `nexmux_config_snapshot_refresh_failures_total`，不阻塞请求 |
| GET | `/api/internal/live/route-monitor` | Console → 单个 Gateway（`MEMORY_FIRST` 且分离部署时） | 读取 Runtime `LiveTelemetry` 内存实时快照（`summary/buckets/routes/events`，`source=MEMORY`）；`DATABASE_ONLY` 时 Console 不调用；同进程内嵌时直接调用服务不经 HTTP | `internal` + `nexmux.runtime.internal:read`；短超时 500ms、不重试；Runtime 不存在/未初始化/超时/异常/窗口无数据时 Console 回退查询 `nm_request_log` 最近窗口聚合，返回 `source=DATABASE`、`fallback=true`；不缓存失败状态 |
| GET | `/api/internal/request-details/:requestId` | Console → 对应 Runtime 节点（详情页按需拉取明细） | 按 `detail_ref_json` 的 `nodeId/file/locator` 读取 Runtime 本地明细日志文件，返回受限大小（单条 ≤2MB，超限截断标记）的 prompt/response 明细；文件不存在/已过期返回 410，请求不存在 404 | `internal` + `nexmux.runtime.internal:read`；超时 2s、响应大小上限；Console 通过 `nexmux.internal.gatewayNodes` 配置的 `nodeId → internalBaseUrl` 定向访问对应节点（分离部署多 Gateway）；映射缺失/节点不可达/超时映射为“明细不可用”，摘要/成本照常返回；查看完整正文需 Console 侧资源码/字段策略并写框架审计 |
| GET | `/metrics`、`/healthz`、`/readyz` | 运维/Prometheus/K8s | 进程存活/就绪/Prometheus 指标；不作为管理面业务 API | 宿主系统路由或 `ApiRegistry` 显式 `system` 路由注册（禁止裸 Fastify 路由）；`/metrics` 仅内网/服务身份；`/healthz` 不访问 DB；`/readyz` 按部署检查 DB/快照/扩展状态 |

> 不设 `config_revision` 表/全局修订号：快照身份是内容哈希；条件请求（ETag/If-None-Match）避免重复传输，Runtime 轮询/事件唤醒后用 hash 判断是否原子切换。内部接口由 `nm-console`/`nm-runtime` 各自贡献静态资源码与 `internal` 路由，跨实例访问需网络策略与服务身份配置，不依赖 Redis 等中间件。

## 3. 数据面接口设计（`/v1/**`）

> 以下接口由 `nm-runtime` 实现；可在 `apps/gateway` 独立数据面或 `apps/console` 内嵌 runtime 中对外提供，协议兼容、错误码、流式行为、鉴权/限流/计费/观测完全一致；不因部署形态不同出现两套实现。契约/测试需覆盖两种挂载形态（同一套用例）。
>
> **路由注册约定（显式受控例外）**：Comlino `ApiRegistry` 要求业务路由以 `/api/` 开头，`/v1/**` 是 OpenAI/Responses/Anthropic 协议兼容的外部运行时入口，因此由 `nm-runtime` 的声明式 `GatewayRouteRegistry` 统一登记路由元数据（id/method/path/access/responseMode/schema/契约测试），禁止在 feature 中散落裸 Fastify 路由；`/api/d/**` 与 `/api/internal/**` 仍全部走 `ApiRegistry`。Gateway 路由的认证由 gateway 管线 AppKey 鉴权完成（`Authorization`/`x-api-key`），与 Comlino Admin 会话完全分离。

### 3.1 鉴权与请求头

- `Authorization: Bearer <AppKeySecret>` 或 `x-api-key: <AppKeySecret>`；服务端从 `nm_client_app_key` 定位 AppKey（哈希校验 + 状态/过期校验）→ 绑定 `nm_client`。
- 其余协议头透传/按 OpenAI 规范；`X-Session-Id` / `X-Agent`（可选，写入 nm_request_log 的 session/agent 维度，用于会话用量）。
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
| POST | `/v1/embeddings` | Embeddings | 已实现：`model` 同样按路由/模型映射；上游支持 OpenAI-compatible `/embeddings` 与 Gemini `batchEmbedContents`；请求/响应经策略、计费与 `nm_request_log`（`operation=embeddings`） |
| GET | `/v1/models` | 模型列表 | 需网关允许 `allow_model_list`；返回该网关授权路由对应的对外模型 ID 列表（不暴露内部供应商/模型路径） |
| POST | `/v1/messages`（可选） | Anthropic 协议入口 | 已实现：网关对外协议包含 `anthropic-messages` 时启用；请求/响应与 tools/tool_use 经 IR 转换，支持流式 SSE |
| POST | `/v1/tools/:toolId/invoke`（可选目标） | 运行时工具调用入口（给模型/工作流） | 已实现：需 AppKey 鉴权与客户端工具授权（`nm_client.config_json.toolGrants` 白名单，支持 `*`/`pluginId:tool`/对象授权，默认拒绝）；按插件声明的标准 Schema 校验，错误脱敏并记录 `source=PLUGIN` 请求日志（不暴露内部密钥） |

请求体校验（Comlino ApiRegistry JSON Schema + 领域 Zod；插件入参出参用标准 Schema（YAML））：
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
- 每次请求生成 `nm_request_log` 记录（标量 + `subject_json`/`usage_json`/`cost_json`/`trace_json`/`meta_json`/`detail_ref_json`），异步写入与观测；`logContentPolicy=FULL` 时明细正文异步写入 Runtime 本地明细日志文件（不落 MySQL），数据库只保留来源引用、摘要与聚合依据；不另有 `request_attempt`/`route_decision`/`billing_record`/`request_payload` 表。

## 4. 请求/响应 Schema 与共享契约

- 所有外部输入在 `nm-core` 定义 Zod schema 或 JSON Schema（请求 DTO 与 `ApiRegistry` schema 保持一致），由端点层校验；服务层再做业务校验。TypeScript 类型由 schema 派生（`z.infer`）或手工保持同步，避免多处漂移。
- VO 仅包含传输安全字段：`ProviderVo` 不含 `secret_cipher` 明文；`CredentialVo` 仅 `id/name/hint/status/lastUsedAt`；`ClientVo` 不含 AppKey 明文（创建/轮换响应单独返回一次性 `secret`）。
- 错误码命名：领域业务码放 `nm-core` `<Feature>Codes`（`domain/status/<feature>.status.ts`，`defineCodes('NEXMUX_<FEATURE>', ...)`，如 `ProviderCodes`、`RouteCodes`、`ClientCodes`、`SettingsCodes`；每码含 `httpStatus`/`messageKey`/可选 `retryable`，全部语言文案齐备），框架/通用错误用 Comlino 标准码（`AUTH.*`/`RESOURCE.*`/`COMMON.*`/`SERVICE.*`/`SYSTEM.*`）；网关对外错误映射表 `NMX_AUTH_* / NMX_RATE_LIMITED / NMX_QUOTA_EXCEEDED / NMX_ROUTE_NOT_FOUND / NMX_UPSTREAM_* / NMX_TIMEOUT / NMX_NO_AVAILABLE_MEMBER`（保持 `NMX*` 语义兼容）；映射关系在 `09`/`11`/`10` 文档维护。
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
