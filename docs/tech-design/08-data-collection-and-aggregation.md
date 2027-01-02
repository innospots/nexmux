# 08 数据采集与聚合设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段 Mock 端点直接生成用量/监控/成本数据） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型与实体](./02-data-model-and-entity-design.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [模型调用](./09-model-invocation-design.md) |

## 1. 目标与数据流

1. 将模型调用产生的用量、延迟、状态、尝试、路由决策、成本/计费数据可靠采集、聚合、存储并可追溯。
2. 同时服务四类消费方：
   - **实时监控**：`/api/d/route-monitor-live`（`MEMORY_FIRST` 默认优先读 Runtime 内存实时快照，内存不可用/无数据时回退查询 `nm_request_log` 最近窗口聚合；`DATABASE_ONLY` 直接查库；不使用 Redis）；
   - **Prometheus 指标**：`/metrics`（prom-client，用于外部监控/告警）；
   - **历史看板/用量页面**：Dashboard、模型/供应商/网关/会话用量、可用性（`nm_metric_aggregate` + 明细表）；
   - **账务与成本明细**：`nm_request_log` 的成本标量 + `cost_json.pricingSnapshot`（精确到单次请求的定价快照与拆分）。
3. 采集与聚合对请求响应链路 **不引入阻塞**；允许背压丢弃非关键遥测，但账务/审计关键数据需高可靠。

```text
Gateway 请求完成（成功/失败/取消/流中断）
   │
   ├─ RequestContext 生成 UsageRow / Attempt[] / Decision / Billing（nm-core 类型）
   │
   ├─▶ Runtime LiveTelemetry（内存，仅 MEMORY_FIRST）
   │      ├─ 最近 60s 5s 桶 / 路由实时统计 / 最近 N 条事件环
   │      └─ 快照 → Console /api/d/route-monitor-live（同进程/internal API）
   │            └─ 内存不可用/无数据 → 回退查询 nm_request_log 聚合；DATABASE_ONLY 直接查 DB
   │
   ├─▶ MetricRegistry（prom-client）
   │      └─ /metrics ← Prometheus scrape
   │
   ├─▶ ObserverDispatcher（有界队列）
   │      ├─ 内置 Observer：写库 Writer（`nm_request_log` 标量 + trace/cost/meta JSON + detailRef）
   │      ├─ 内置 Observer：本地明细 Writer（仅 `logContentPolicy=FULL`：写 Runtime 本地明细日志文件）
   │      ├─ 内置 Observer：日志 Pino 摘要（可选）
   │      └─ 插件 Observer：导出/第三方监控（异步、丢弃可计数）
   │
   ├─▶ Console / 管理查询（不阻塞请求，不使用 Redis）
   │      ├─ 实时监控：`liveMonitorMode=MEMORY_FIRST` 优先查 Runtime 内存快照（失败/无数据回退 DB）；`DATABASE_ONLY` 直接查询 `nm_request_log` 最近窗口聚合
   │      ├─ 历史看板：查询 `nm_metric_aggregate`（Croner rollup）或回退 `nm_request_log`
   │      └─ 明细：按 `detail_ref_json` 从 Runtime 本地明细日志按需拉取
   │
   └─▶ Croner 定时任务（后台）
          ├─ 分钟/小时/日 rollup → nm_metric_aggregate
          ├─ 配额窗口快照/对账
          ├─ `retention-cleanup`：清理过期 `nm_request_log` / `nm_metric_aggregate` / 运行日志
          ├─ `detail-log-cleanup`：按 `detailLogRetentionDays` 独立清理过期本地明细日志文件
          └─ 告警评估
```

## 2. 采集事件模型

事件均定义在 `nm-core`（不可变、transport-neutral），Runtime 产生，Observer/Writer 消费。字段与 02 文档表结构对齐。

### 2.1 `UsageEvent`（请求级汇总）

| 字段 | 说明 |
| --- | --- |
| `requestId` / `traceId` | 关联标识 |
| `timestamp` / `requestedAt` / `completedAt` | UTC 时间 |
| `source` | `GATEWAY` / `DEBUG` / `SIMULATE` |
| `nm_client` | `clientId/clientCode/appKeyId`（无网关调用可为空） |
| `nm_route` | `routeId/routeCode/routeName/routeAlias/routeVersionId` |
| `requestedModel` / `resolvedProviderModel` | 对外模型 ID（route alias）/ 实际命中的供应商模型实例（`providerModelId/providerCode/upstreamModelId/modelFamily`） |
| `nm_provider` | 最终 `providerId/providerCode/providerName` |
| `protocol` | `protocolIn/protocolOut/operation/stream` |
| `status` / `httpStatus` | `SUCCESS/ERROR/UNFINISHED/CANCELLED` + HTTP 状态 |
| `error` | `errorCode/errorType/errorMessage`（脱敏） |
| `latencyMs` / `ttftMs` / `upstreamLatencyMs` | 耗时 |
| `attempts` / `failover` | 尝试次数/是否发生切换 |
| `tokens` | `input/output/cacheRead/cacheWrite/total` + `source: UPSTREAM|ESTIMATED` |
| `cost` / `billed` / `margin` / `currency` / `priced` / `costPriceBookVersion` / `sellPriceBookVersion` | 来自计费引擎（成本/售价方案版本分别记录） |
| `clientIp` / `userAgent` / `agent` / `sessionId` / `project` | 会话/审计维度（按策略脱敏） |
| `meta` | 小型扩展摘要（不含正文/密钥） |

### 2.2 `AttemptEvent`（单次上游尝试）

`requestId`, `attemptIndex`, `provider / providerModelId / upstreamModel / modelFamily`, `credentialId`（仅 id/名称，不含密钥）, `status`, `httpStatus`, `errorCode/errorMessage`（脱敏）, `latencyMs`, `ttftMs`, `upstreamRequestId`, `startedAt/finishedAt`, `meta`（仅诊断元数据）。

### 2.3 `RouteDecisionEvent`（路由决策）

`requestId`, `routeId/routeCode/routeName/routeGroupCode/routeGroupName/routeVersionId`, `gatewayEntrance`, `strategy`, `ruleCode/ruleName/ruleSummary/ruleDetail`, `steps[]`, `matchedRuleId`, `candidates[]`（摘要：providerModelId/provider/modelFamily）, `selectedProviderModel`, `fallbackChain[]`, `outcome`, `httpStatus`, `latencyMs`, `ttftMs`, `summary`, `createdAt`。

- 实时流水所需规则字段（ruleName/ruleSummary/ruleDetail/steps）在请求执行时由路由引擎与策略确定（不事后推断）；持久化到 `nm_request_log.trace_json.decision`，同时写入 Runtime 内存事件环。`liveMonitorMode=MEMORY_FIRST` 优先读内存快照；`DATABASE_ONLY` 或内存不可用/无数据时直接查询 `nm_request_log` 最近记录。

### 2.4 `BillingEvent`（计费）

字段对应 `nm_request_log.cost_json` 与成本标量（见 02 文档）：`requestId`, `priceDomain`, `costPriceBookCode/costPriceVersion`, `sellPriceBookCode/sellPriceVersion`, `currency`, token 分项, `tierIndex/tierPrices`, `timeMultiplier`, 分项成本/总成本/计费/毛利, `priced`, `pricingSnapshot`, `formulaVersion`；标量 `cost/billed/margin/currency/priced` 同步写入 `nm_request_log` 便于汇总。

### 2.5 `DetailLogEvent`（明细日志，按策略写本地文件）

仅当 `logContentPolicy = FULL` 时生成；字段：`requestId`, `requestedAt`, `nodeId`/`instanceId`, `source`, `prompt`（JSON）, `response`（JSON；流式为聚合后的最终响应，未完成时标注 partial）, `redaction` 规则标记, `truncated`（超限截断标记）, `size`, `expiresAt`（按 `detailLogRetentionDays` 计算）。由本地明细 Writer 写入 Runtime 本地明细日志文件（不写 MySQL 正文表），并在 `nm_request_log.detail_ref_json` 保存来源引用（`storage/file/locator/size/sha256/expiresAt/status`）；`METADATA_ONLY` 时不产生/不存正文。

## 3. 采集管线与背压

### 3.1 Observer / Writer 管线

- **Dispatcher**：`nm-runtime/src/telemetry/observer.ts` 实现有界队列（内存，容量按部署配置，如 10k 条或按字节）；异步批量消费。
- **内置 Writer**（实现 Observer 契约，优先于插件）：
  - **写库 Writer**：批量写 `nm_request_log`（标量 + `subject_json`/`usage_json`/`cost_json`/`trace_json`/`meta_json`/`detail_ref_json`）（使用 `nm-core` 服务/仓储，保留 `request_id` 幂等 upsert）；**不再写任何 MySQL 正文大字段表**。
  - **本地明细 Writer**：仅 `logContentPolicy=FULL` 时把 `DetailLogEvent` 写入 Runtime 本地明细日志文件（JSONL/NDJSON，按天/实例分区、按小时或大小滚动、压缩，后台批量 append，见 7.2）；写成功后生成 `detailRef` 供 `nm_request_log.detail_ref_json` 记录。明细写失败只记指标/日志并在引用中标记 `FAILED`（摘要/计费照常写入），不阻塞请求日志写入。
  - 批大小/刷新间隔可配置（如 100 条或 200ms）；失败指数退避重试（如 3 次），之后写 Pino error + 指标 `write_failed_total`；账务关键记录可落本地/磁盘 spill 或重试队列（目标，见 7.2）。
- **插件 Observer**：各自独立异步调用（超时如 1s，失败/超时计数；不重试阻塞其他观察者）；`ObserverRegistry` 可按 name 启用/禁用。
- **阶段 3E-1 已落地**：`nm-runtime/telemetry/observer.ts` 提供 `ObserverDispatcher`：每 observer 独立有界 FIFO 队列（默认容量 1000，可配 `observerQueueCapacity`/`NEXMUX_OBSERVER_QUEUE_CAPACITY`），`publish` O(1) 入队并异步消费；队满丢弃计 `queue_full`，handler 超时（默认 5s，可配 `observerTimeoutMs`/`NEXMUX_OBSERVER_TIMEOUT_MS`）计 `timeout`，同步/异步异常计 `error`，均递增 Prometheus 指标 `observer_dropped_total{observer,reason}`，成功计 `observer_processed_total{observer,outcome=success}`；正常完成 `drain(timeoutMs)` 等待队列与在途任务完成，`dispose()` 停止接收、丢弃未处理事件（计 `disposed`）并等待在途 handler，Runtime 插件 disposer 先 `dispatcher.dispose(gracefulShutdownMs=5000)` 再关闭上游 transport；`RuntimeTelemetry.record` 将网关事件发布到 dispatcher sink。
- **丢弃策略**：队列满时优先丢弃 `DetailLogEvent`/非关键诊断，其次策略按配置（账务/成本类不可丢弃时应阻塞小批量等待或落盘重试，保证不丢 nm_request_log 计费记录；可监控队列高水位告警）。`observer_dropped_total{observer,reason}` 计数；明细丢弃/截断/写失败分别计数，不影响 `nm_request_log` 摘要记录。
- **不要阻塞响应**：所有 enqueue 操作 O(1) 非阻塞；写库由后台消费者执行；流式请求完成/取消时同样生成事件。

### 3.2 热路径与后台职责

| 位置 | 做 | 不做 |
| --- | --- | --- |
| 请求处理线程（热路径） | 记录 O(1) 指标/直方图采样、事件入队（内存）；计费公式计算（Decimal，纯内存价格快照） | 写数据库、等网络 IO、写日志文件、调用插件同步慢操作 |
| 后台 Writer（同进程异步）/ 外部 Collector | 批量持久化 `nm_request_log`、写本地明细日志文件（FULL）、Observer 插件派发 | 影响客户端响应 |
| Croner 任务 | 定期聚合、清理、对账、探测、告警评估 | 参与请求同步路径 |

## 4. 实时监控查询设计（Runtime 内存优先、数据库回退、不使用 Redis）

实时路由监控（`/api/d/route-monitor-live` 的 `streamRange=live` 实时看板与实时流水）按配置开关 `nexmux.service.liveMonitorMode` 选择数据源：

| 模式 | 适用部署 | 数据源策略 |
| --- | --- | --- |
| `MEMORY_FIRST`（默认） | 单实例/单 Runtime 部署 | 优先读 Runtime 进程内 `LiveTelemetry` 内存快照；内存不可用/无数据时回退查询数据库 `nm_request_log` 最近窗口聚合 |
| `DATABASE_ONLY` | 分布式多实例部署（必须开启） | Console 始终直接查询中心库 `nm_request_log` 最近窗口/日期流水聚合，**不再请求 Runtime 内存**；多副本 Gateway 共享 MySQL，结果覆盖全部实例 |

- **不使用 Redis**：实时监控的数据源、聚合、缓存均不使用 Redis；可选性能优化仅限 Console 进程内短 TTL 缓存（1~3s，回源内存/DB）、DB 覆盖索引或只读副本。
- **日期流水与历史计数始终查 DB**：`streamRange=YYYY-MM-DD` 始终查 `nm_request_log`（计数用 `nm_metric_aggregate(DAY)`），不依赖内存。
- **响应标识**：`LiveSnapshot` 可带 `source: 'MEMORY' | 'DATABASE'`（及可选 `fallback: boolean`、`generatedAt`）便于前端/排障识别当前来源；数据延迟：内存路径为实时（请求完成即更新），DB 路径为写库 Writer 批量延迟（约 100~200ms）。

### 4.1 Runtime 内存快照（`MEMORY_FIRST` 优先路径）

`nm-runtime/src/telemetry/live-buffer.ts`（内存，单实例有效）：

- **全局窗口**：当前 5s 桶 + 最近 12 桶（60s）；每桶统计 `requests/errors/latency`；延迟直方图可用 HdrHistogramJS（或桶内样本近似）计算 P95。
- **路由实时表**：`routeCode -> { rolling window (requests/success/failover/latency histogram/token), last update }`。
- **事件环**：容量 N=200，存储 `RouteDecisionEvent` 精简对象（rule/steps/ttft/fallbackLabel 等）；按秒清理过期，实时模式保留最近 60s。
- **5s 桶**：`bucketStart = floor(epochMs / 5000) * 5000`；查询最近 12 桶，不足补 0。
- **线程安全**：Node 单线程事件循环，入队/聚合同步更新（避免异步竞态）；多实例场景不使用本路径，改用 `DATABASE_ONLY`。
- **读取方式**：Console 与 Runtime 同进程时直接调用 Runtime `LiveTelemetry` 服务；分离部署（单实例）时由 Console 调用 Gateway 内部只读快照接口 `GET /api/internal/live/route-monitor`（`internal` access + `nexmux.runtime.internal:read` + service 身份/网络策略；短超时 500ms、不重试、不经过 Redis）。返回 `summary/buckets/routes/events` 与 `streamRanges`（live 无计数）。
- **回退条件**：Runtime 服务不存在/未初始化、调用超时/失败、开关非 `MEMORY_FIRST`，或内存快照在窗口内无数据（如刚重启）→ 走 4.2 数据库查询；查询结果标记 `source='DATABASE'`（`fallback=true` 若因内存失败/无数据回退）。

### 4.2 数据库聚合查询（回退路径 / `DATABASE_ONLY`）

`MEMORY_FIRST` 回退或 `DATABASE_ONLY` 时，Console 直接查询中心数据库 `nm_request_log` 并聚合：

1. **最近窗口聚合**：查询 `nm_request_log` 中 `requested_at ∈ [now-60s, now]` 的记录（走 `idx_rlog_time` 时间索引/分区裁剪；按需评估覆盖索引如 `(requested_at, route_code, status, latency_ms, failover)` 或只读副本）：
   - `summary`：总请求数、RPM、成功率、`latency_ms` 样本 P95（样本排序或近似计算，SQLite/MySQL/PostgreSQL 语义一致）、failover 数、Token/成本汇总（可选）；
   - `buckets`：按 `requested_at` 对齐 5s 桶（`floor(epoch/5000)*5000`）聚合 12 个桶的 `requests/errors/latency`，无数据补 0；
   - `routes`：按 `route_code` 聚合窗口内请求数/失败数/成功率/P95/failover/平均延迟等；路由基础信息、策略、规则、模型权重仍从 ConfigSnapshot 取；health 由窗口成功率/最近错误/状态推导；
   - `events`：按 `requested_at DESC` 查询最近 `N=200` 条 `nm_request_log` 记录；事件 `ruleName/ruleSummary/ruleDetail/steps/ttft/fallback` 取自 `trace_json.decision` 与标量列（查询先按时间+limit 裁剪，避免解析大量 JSON）。
2. **日期流水与计数**：`streamRange=YYYY-MM-DD` 查询该日期范围 `nm_request_log`（按 `requested_at` 日期过滤、倒序 LIMIT N）并转换为同一 DTO，规则/步骤取 `trace_json.decision`；`streamRanges` 日期胶囊计数来自 `nm_metric_aggregate(DAY)` 的请求数（或 `nm_request_log` 索引 COUNT，按数据量评估）。
3. **输出**：`generatedAt`、`windowSeconds=60`、`streamRange`、`streamRanges`、`summary`、`buckets`、`routes`、`events`、`source`。

### 4.3 查询服务、配置开关与多实例

- **配置开关**：框架 Settings `nexmux.service.liveMonitorMode` = `MEMORY_FIRST`（默认） | `DATABASE_ONLY`。分布式多实例部署必须设为 `DATABASE_ONLY`（部署配置/设置校验提示或强制；`DATABASE_ONLY` 下任何实时查询都不会请求 Runtime 内存）。
- **`MEMORY_FIRST` 查询流程**：Console monitor feature 先取 Runtime 内存快照（同进程服务/internal HTTP，超时短）；成功且有数据 → 直接返回 `source='MEMORY'`；服务不可用/超时/异常/无数据 → 查询 `nm_request_log` 聚合返回 `source='DATABASE'`（不缓存失败状态）。
- **`DATABASE_ONLY` 查询流程**：Console 直接查询 DB，`nm_request_log` 最近 60s/日期窗口聚合 + ConfigSnapshot；多副本 Gateway 共享中心 MySQL，天然覆盖全部实例，无需 Redis/Collector/跨实例调用。
- **性能保护**：只扫描最近 60s/指定日期窗口（索引/分区裁剪、先 LIMIT 再解析 JSON）；查询可加 Console 进程内短 TTL 缓存（1~3s，key 含 `liveMonitorMode`/`streamRange`/5s 桶对齐值/快照版本），不持久化、不使用 Redis；高吞吐按压测增加覆盖索引、只读副本（可选）。
- **时间与一致性**：统一 UTC、5s 桶对齐；内存路径单实例数据，DB 路径为最近已落库数据（批量写延迟约 100~200ms）；`generatedAt` 标注生成时间，前端可展示来源/延迟状态。
- **目标 SSE 模式（可选）**：`GET /api/d/route-monitor/stream` 由 Console 周期按当前模式执行同一查询/内存读取并推送 `snapshot`/增量事件，schema 与轮询一致；不使用 Redis。

### 4.4 与历史指标/聚合的关系

- 实时监控（最近 60s / 最近 N 条流水）数据源为 Runtime 内存（`MEMORY_FIRST` 优先）或 `nm_request_log` 最近窗口聚合（回退/`DATABASE_ONLY`）；不依赖 `nm_metric_aggregate` 的分钟级延迟。
- 历史看板/Dashboard/用量/可用性优先查询 `nm_metric_aggregate`（由 Croner rollup-minute/hour/day 生成）；自定义长区间精度不足时回退 `nm_request_log`。
- 日期流水胶囊（今天/昨天/近 5 天）直接查询 `nm_request_log`（事件含 `trace_json.decision`），计数可用 `nm_metric_aggregate(DAY)`。

## 5. 用量与成本核算

### 5.1 定价快照与计算流程

1. **请求开始**：按命中的 `providerModelId` 解析成本方案（`nm_provider_model.cost_price_book_code` 在 `price_domain=MODEL_GATEWAY`、`purpose=COST` 下的 ACTIVE 版本 + `cost_rate`）；售价方案按优先级解析 `nm_client.config_json.billingPolicy.sellPriceBookCode`（网关级覆盖）> 命中路由成员的 `sellPriceBookCode` > 路由 `config_json.pricing.sellPriceBookCode`（均为 `price_domain=MODEL_GATEWAY`、`purpose=SELL` 的 ACTIVE 版本），并读取网关 `billingPolicy.billingMultiplier`（默认 `1`）；固化 `priceDomain`、code、版本、来源 `sellPriceBookSource`、计费单位 `pricingUnit/billingUnit`、`billingMultiplier`、币种、档位表、时段倍率（当前星期/时间）为 `PricingSnapshot`。领域/用途不匹配、成本/售价缺失、金额模式币种不一致或换算比例非法则 `priced=false`（不按 0 计费）。
2. **请求完成**：采集 usage tokens（优先上游 `usage` 字段；缺失时按估算器估算并标记 `usage_source=ESTIMATED`；流式从最终 chunk/累计事件提取，取消/中断时按已产生 usage 或估算）。
3. **计费计算**（Decimal.js，禁止浮点直接算金额）：
   - 按 `input_tokens` 落入 `UPTO` 档位（多档累计规则需与产品定价语义一致；当前产品定价表按 `UPTO` 分档、最后一行 ∞，实现按对应档位单价乘用量；若采用分段累计需在 formulaVersion 固定并测试）。
   - 成本（始终按 `COST` 金额方案）：`input_cost = input_tokens / 1e6 * costTierPrice * costTimeMultiplier`（输出/缓存读写同理）；`standardCost = 分项合计`；`cost = standardCost * costRate`；
   - 售价-金额模式（`SELL` 方案 `pricing_unit=CURRENCY`）：`input_sell = input_tokens / 1e6 * sellTierPrice * sellTimeMultiplier`（输出/缓存读写同理）；`billed = 分项合计 * billingMultiplier`；`margin = billed - cost`；
   - 售价-积分模式（`SELL` 方案 `pricing_unit=CREDIT`，档位值 = 每 1 积分可兑换的 Token 数 `tokensPerCredit`）：`input_credits = input_tokens / tokensPerCredit.input`（输出/缓存读写同理，按各自兑换比例）；`credits = Σ 分项积分 * sellTimeMultiplier`；`billed = credits * billingMultiplier`（单位：积分），同时写入 `billedCredits`；`tokensPerCredit` 与各分项积分写入 `cost_json`；此时 `margin = null`（成本为币种、对外计费为积分，不做跨单位相减）；`formulaVersion = v2-credit`（金额模式为 `v2`）；
   - 币种与精度：金额模式要求成本方案与售价方案同币种，不同币种则 `priced=false`（`unpricedReason=currency_mismatch`，不做隐式换汇）；积分模式成本仍按 `COST` 方案的币种核算，`billed` 为积分数值；按框架 Settings `nexmux.service`（currency/currencyDecimals）的展示与舍入规则，计算保留高精度 decimal，落库按 DECIMAL(20,8)（金额与积分均 8 位小数）；聚合不跨币种混算，展示层按 `currency` 分列，积分请求在调用日志/成本明细按 `billingUnit=CREDIT` 显示“积分”。
4. **快照固化**：`nm_request_log.cost_json.pricingSnapshot` 保存请求开始时的完整价格依据；后续改价不影响历史成本。
5. **未定价**：`priced=false` 记录照常写入，成本/收入报表单列或剔除并告警（不能当成 $0）。

### 5.2 成本与用量聚合口径

| 指标 | 定义/来源 |
| --- | --- |
| 标准成本（standard） | 使用成本方案原价（未乘 `costRate`）计算的成本；`cost` 为乘 `costRate` 后的实际成本；`billed` 为售价方案计算结果（产品用量页标准/成本/计费口径以 `nm_request_log.cost_json` 与定价快照为准） |
| 计费成本（cost/billed） | 按实际生效价格/倍率计算的成本与对外计费：金额模式 `billed = 售价 × billingMultiplier`、`margin = billed - cost`；积分模式 `billed` 为积分数量（`cost_json.billingUnit=CREDIT`，`margin=null`），成本仍为 `COST` 方案币种金额 |
| 请求数 | `nm_request_log` 记录数（请求量包含成功/失败/取消/未完成全部已处理请求，按状态分列；成功率 = SUCCESS 数 / 请求数） |
| Token | 上游 usage 优先；估算标记；输入/输出/缓存分项；页面紧凑/完整显示仅格式化，聚合始终用原始整数 |
| 成功率 | `success_count / total_requests * 100`（与 06 文档一致） |
| 平均延迟 | 请求级 `latency_ms` 加权均值；实时 P95 由 `nm_request_log` 最近窗口样本聚合，历史来自 `nm_metric_aggregate` 预聚合分位数（或近似） |
| Failover/重试 | `failover=true` 请求占比 / `attempts` 平均；失败重试由 attempt 记录统计 |
| 缓存命中率 | `cache_read_tokens / (input_tokens + cache_read_tokens)`；约定 `input_tokens` 为不含 cache_read 的输入 token，适配器归一化时如上游把 cache 计入 prompt/input，则拆出 `input_tokens = prompt_tokens - cache_read_tokens`，三协议统一口径 |
| 会话指标 | 从 `nm_request_log.session_id/agent/project` 聚合；会话数为 distinct session_id；平均会话时长按会话首末请求时间差均值；模型/Agent/项目分布按 Token/会话计数（与会话用量页面对应） |

### 5.3 聚合层级与查询路由

| 查询场景 | 数据来源 | 说明 |
| --- | --- | --- |
| 实时监控（最近 60s） | `MEMORY_FIRST`：优先 Runtime 内存快照，不可用/无数据回退 DB；`DATABASE_ONLY`：`nm_request_log` 最近窗口聚合 | 不使用 Redis；内存路径单实例有效，分布式多实例设 `DATABASE_ONLY`；Console 进程内短 TTL 缓存可选 |
| Dashboard / 用量页（按周期：今天/昨日/7/14/30/自定义） | `nm_metric_aggregate(DAY)` 优先；缺失完整日窗口按需 `rollupWindow(DAY)` 回补；仅当前未结束日查 `nm_request_log`；聚合异常时回退全量请求日志 | 阶段 3B-1 已实现：完整 UTC 日按 `TOTAL/ROUTE/MODEL/CLIENT/PROVIDER/MODEL_PROVIDER` 桶读取，不再全表扫描请求日志 JSON；`metrics_json` schemaVersion 2 保留计数/延迟和/Token/成本/standard/billed/appKeys/labels；查询结果短 TTL 缓存见 3B-2 |
| 调用日志/成本明细/详情 | `nm_request_log`（标量 + `trace_json`/`cost_json`） | 精确明细/分页；索引按时间+过滤维度；无独立 billing/attempt/decision 表 |
| 可用性监控 | `nm_metric_aggregate(DAY)`（PROVIDER + MODEL_PROVIDER 桶）+ `nm_request_log` 最近 50 条错误明细（按 `requested_at` 倒序过滤非 SUCCESS，不扫全量 JSON） | 供应商/模型对比维度聚合 + 最近错误 |
| 账单/对账 | `nm_request_log` 成本标量 + `cost_json` | 与聚合结果做校验，差异告警 |

## 6. 定时任务（Croner）与聚合调度

### 6.1 任务清单

| 任务 | 频率（建议） | 逻辑 | 幂等/锁 |
| --- | --- | --- | --- |
| `rollup-minute` | 每分钟 | 聚合上一分钟 `nm_request_log`（标量 + `cost_json`）→ `nm_metric_aggregate(MINUTE)`（TOTAL/ROUTE/MODEL/CLIENT/PROVIDER/MODEL_PROVIDER） | 按 bucket_start + 维度唯一键幂等 upsert；空窗口写 TOTAL 零值标记；多实例可重复执行 |
| `rollup-hour` | 每小时整点（延迟 1 个窗口） | 聚合上一小时 `nm_request_log` → `nm_metric_aggregate(HOUR)` | 幂等 upsert，可多实例重复执行 |
| `rollup-day` | 每日 UTC 零点 | 聚合上一 UTC 日 `nm_request_log` → `nm_metric_aggregate(DAY)`（Dashboard/用量/可用性读取） | 幂等 upsert；`rollupMissing` 按缺失 TOTAL 标记补跑 |
| `rollup-reconcile` | 每 15 分钟 | 补偿任务：检查最近 24 个 HOUR 与最近 7 个 DAY 窗口，仅对缺失 TOTAL 标记的窗口重算（进程重启/任务失败后回填） | 仅补缺失窗口；幂等；已有窗口不重算 |
| `retention-cleanup` | 每日低峰（+ 可选按小时分批） | 按框架 Settings `nexmux.service.logRetentionDays` 清理过期 `nm_request_log`（其 trace/cost/meta/detailRef JSON 随行删除；不影响本地明细文件，明细由独立任务清理）与过期 `nm_metric_aggregate` 旧分钟/桶（按策略）、过期 `nm_limit_counter`（`expires_at < now`）、过期插件授权临时状态（`nm_plugin_instance.auth_json.pendingAuth` 超 `expiresAt` 清除）；不删除任何本地明细文件 | 分批 + 断点；条件删除幂等可多实例重复执行；记录清理指标 |
| `detail-log-cleanup` | 每日低峰（建议每日一次，可选按小时分批） | **独立的本地明细日志清理任务**：扫描 Runtime 本地明细目录，按 `nexmux.service.detailLogRetentionDays`（最大归档清理天数）删除过期日期分区/文件；过期判定优先按日期分区/文件名（UTC 日期），辅以 mtime 兜底；同时检查磁盘配额/水位；只删本地明细文件，不删除/不改写 `nm_request_log`（数据库仍保留来源记录、摘要、成本与聚合）；分批、可重跑、幂等，拒绝删除根目录/非明细目录；记录清理文件数/字节/失败数/最老文件年龄指标 | 各 Gateway 节点只清理自己的本地目录（无需跨节点 leader/锁）；幂等；失败只影响明细清理不影响核心链路 |
| `quota-counter-reconcile` | 每 1~5 分钟/每日 | 从 `nm_request_log`（按规则窗口与维度）重算核对配额用量，用于校验/重建单实例内存或 `nm_limit_counter` 多实例计数或报表；不落独立窗口快照表 | 只读重算/按需修复计数器；幂等 |
| `provider-health-probe` | 每 30~60s | 对启用供应商做轻量连接/健康探测/Key 有效检查（可配置；失败更新 health/last_checked） | 每 provider 单飞；超时/熔断 |
| `alert-evaluate` | 每 30s | 读取指标（Prometheus/内存）评估 `nm_alert_rule` → `nm_alert_event` + 宿主内置 Notifier | 规则指纹去重/幂等 upsert，可多实例重复执行 |
| `snapshot-sync`（Gateway） | 每 2s | 条件请求 `GET /api/internal/config/snapshot`（`internal` access + service 身份；ETag=`snapshotHash`；也可由事件唤醒；内嵌 runtime 用进程内快照源抽象） | hash 未变 304 保持；变化则校验后原子切换，失败保留旧快照 |
| `journal/cleanup plugins` | 按需 | 清理临时缓存/过期诊断（可选） | — |

### 6.2 调度与多实例

- 所有 Croner 任务在组件 `apply` 中创建，在 disposer 中停止；`protect: true` 防止重入（或自行加锁）；错过的任务（进程重启）通过 `missed` 策略或启动时补跑（按最后成功水位）。
- **无分布式锁设计（避免复杂化）**：任务设计为**幂等、可重复执行**，多实例同时运行结果一致——rollup 使用唯一键 upsert 覆盖写；`retention-cleanup` 按条件幂等删除；`alert-evaluate` 通过 fingerprint 去重；`quota-counter-reconcile` 只读重算/幂等回写；`detail-log-cleanup` 每个 Gateway 只清理自己的本地目录；不需要 Redis/leader 选举/额外锁表。`detail-log-cleanup` 每个 Gateway 节点本地执行，清理各自实例目录，Console 不写本地明细。
- **水位/重算**：聚合任务记录 `last_bucket` 水位（可放框架 Settings key 或 `nm_metric_aggregate` 元数据），支持手动/自动补跑指定时间区间；回填仅 upsert，可重复执行。
- **性能**：按时间索引分页扫描（每批如 5000 行），避免长事务；聚合写入批量 UPSERT；对于超大表按分区裁剪查询（只扫相关时间桶）。

### 6.3 对账与数据质量

- 每日对账：`sum(nm_request_log.cost)` vs `nm_metric_aggregate` 成本汇总，差异阈值告警；缺失/重复 request_id 检查；`usage_json.usageSource=ESTIMATED` 占比监控；未定价（`priced=false`）请求计数告警。
- 采集丢失检测：请求总计数（网关完成事件） vs `nm_request_log` 写入数（通过内部计数器/对账任务），丢失率指标告警；Writer 写入失败重试/补偿。
- 时区/日界：聚合桶 `bucket_start` 统一存 UTC 时间；`DAY` 桶按框架 Settings `nexmux.service.timezone` 的日界切分（跨时区/夏令时按 IANA 时区规则计算，不按固定 UTC 偏移）；日期范围参数 `start/end`（`YYYY-MM-DD`，含起止日）按 `nexmux.service.timezone` 解释为自然日并换算为 UTC `[start, end+1day)` 查询区间；页面只展示不重算日界；跨日界/时区切换/夏令时必须有测试覆盖。

## 7. 存储、明细日志与容量设计

### 7.1 数据库存储（权威数据）

- **`nm_request_log`**：请求级一行，保留来源记录与摘要：标量（时间/状态/延迟/TTFT/Token/成本/计费/维度）+ `subject_json`/`usage_json`/`cost_json`/`trace_json`/`meta_json` + `detail_ref_json`（明细来源引用，仅 FULL 时非空）。不保存 Prompt/Response 正文大字段；估算约 1.5KB/请求，100 QPS ≈ 13GB/天，需按月分区/归档并按 `logRetentionDays` 清理；`trace_json` 大小上限 32KB，超限截断并标记 `truncated=true`。
- **`nm_metric_aggregate`**：指标预聚合（指标本身），数据量小（维度 × 时间桶），保留长期（分钟桶如 7~30 天，小时桶 90~180 天，日桶长期），由 `retention-cleanup` 按策略清理。
- **不再保留 `nm_request_payload` 表**：Prompt/Response 明细正文不落 MySQL；数据库只保留来源记录（`detail_ref_json`）、聚合与摘要信息，明细过期/节点不可用后数据库记录仍可查询摘要与成本。
- 实时监控使用 Runtime 内存快照（`MEMORY_FIRST`，容量固定、按时间清理）或 `nm_request_log` 最近窗口聚合（回退/`DATABASE_ONLY`）；不使用 Redis；Console 进程内短 TTL 缓存有上限、不长期存储。
- 写入压力：批量写入、连接池限流、失败重试；高峰期可降级非关键遥测（明细日志/插件 observer）而不影响 `nm_request_log` 计费记录。

### 7.2 Runtime 本地明细日志（非权威、可清理）

- **开关与策略**：`nexmux.service.logContentPolicy` 为 `METADATA_ONLY`（默认，不写正文）或 `FULL`（写本地明细日志文件）；`FULL` 切换需二次确认并写框架审计。`nexmux.service.detailLogRetentionDays` 为**最大归档清理天数**（默认 7 天，可配置范围 1~90，可按部署合规调整）。
- **目录与格式**（每个 Gateway/Runtime 节点本地数据目录）：
  ```text
  <runtimeDataDir>/request-details/
    2027-01-01/                                 # UTC 日期分区
      <instanceId>/
        10-<seq>.jsonl.gz                       # 按小时/大小滚动的压缩 JSONL
  ```
  每行一条请求明细：`requestId`、`requestedAt`、`source`、`prompt`、`response`（流式为聚合后的最终响应/部分结果，带 `partial`）、`redaction`、`truncated`、`sha256`、`size`。单条大小上限可配置（如 2MB，超限截断并记 `truncated=true`）；流式响应不逐 SSE chunk 写文件（仅聚合后写入）；原始事件流如需留存可另写压缩 NDJSON 并同样受 TTL/大小限制。
- **写入**：本地明细 Writer 异步批量 append，按小时或大小滚动并压缩；磁盘水位/配额达到阈值时停止写明细并告警（丢弃明细优先，不阻塞请求与计费日志）；崩溃时允许最后几行不完整/缺失（明细非权威）。
- **数据库引用**：`nm_request_log.detail_ref_json` 保存 `{ storage:'LOCAL_FILE', nodeId, file, locator, size, sha256, expiresAt, status }`；不保存正文本身。引用是“来源记录”，文件被清理/节点丢失后保留但不代表明细可读。
- **查询/拉取**：`GET /api/d/call-logs/:id`（及详情页）先读 `nm_request_log` 摘要；若 `FULL` 且引用未过期：同进程直接读本地明细文件；Console/Gateway 分离部署时通过内部接口 `GET /api/internal/request-details/:requestId`（`internal` access、超时 2s、单条 ≤2MB、`dataScope: none`；Console 按 `nexmux.internal.gatewayNodes` 的 `nodeId → internalBaseUrl` 映射定向到对应 Gateway 节点，缺失映射/不可达映射为“明细不可用”）按 `nodeId` 拉取；文件不存在/已过期/节点不可用返回明确的“明细已过期/不可用”，摘要与费用照常展示。完整正文查看受资源码与字段策略控制并写框架审计。
- **生命周期与清理**：
  - 本地明细由**独立定时任务 `detail-log-cleanup`**（Croner）按 `detailLogRetentionDays` 每日低峰清理过期日期分区/文件（按日期分区/文件名判定，mtime 兜底；分批、可重跑、幂等）；
  - 与数据库 `retention-cleanup` 解耦：数据库按 `logRetentionDays` 清理 `nm_request_log`/`nm_metric_aggregate`，不触碰本地明细；明细清理不删除 `nm_request_log` 来源记录/摘要/聚合；
  - 每节点清理自己的本地目录；节点故障/重建本地盘丢失只影响该节点明细可用性，不影响计费、聚合与摘要。
- **容量估算**：本地明细占用 ≈ 单请求压缩后平均大小 × 日均请求数 × `detailLogRetentionDays`。示例：1 QPS、压缩后 20KB/请求、保留 7 天 ≈ 12GB/节点（未含余量与压缩率差异）；需按压测/实际流量配置磁盘与水位。
- **扩展演进**：需要集中长期保存或跨节点统一查询时，可把明细存储扩展为 `OBJECT_STORAGE`（DB 引用改为对象 key，本地文件仅作短期缓存）；当前阶段先落地本地文件 + 独立清理任务。

## 8. 阶段落地

| 阶段 | 数据采集与聚合 |
| --- | --- |
| 第一阶段（当前） | MockStore 统计 fixtures 直接生成 dashboard/usage/availability/route-monitor-live 数据，无真实采集；页面/接口形态已定型 |
| 第二阶段 | 请求管线产生 UsageRow/Attempt/Decision/Billing/DetailLog 事件；内置 Writer 合并写入 `nm_request_log`（含 trace/cost/meta/detailRef JSON）与 FULL 时写 Runtime 本地明细日志文件；Runtime `LiveTelemetry` 与 `liveMonitorMode` 开关、`route-monitor-live` 内存优先/DB 回退真实数据；Pino/prom-client 基础采集 |
| 第三阶段 | Croner 聚合任务（minute/hour/day）、nm_metric_aggregate 查询替换 Mock 统计；计费 Decimal 与 `cost_json` 定价快照；`retention-cleanup` 与独立 `detail-log-cleanup` 任务（`detailLogRetentionDays` 最大归档清理天数）；分布式多实例 `DATABASE_ONLY` 查询验收；配额窗口同步；对账任务；告警评估 |
| 第四/五阶段 | 实时内存/DB 查询索引、只读副本与 SSE 优化（不使用 Redis）；Observer 插件接入；对象存储明细扩展/分区优化；容量压测与数据质量告警运营 |

## 9. 关联文档

- [数据模型与数据库实体设计](./02-data-model-and-entity-design.md) · [监控体系设计](./06-monitoring-design.md) · [日志与审计体系](./07-logging-and-audit.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md) · [接口与契约](./04-api-and-interface-design.md)
