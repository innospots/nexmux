# 06 监控体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段 `/api/d/route-monitor-live` 与 `/api/d/stats-*` 使用 Mock 数据，接口形态延续到真实实现） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [日志与审计](./07-logging-and-audit.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md) · [模型调用](./09-model-invocation-design.md) · [熔断限流](./11-circuit-breaker-and-rate-limiting.md) |

## 1. 目标与范围

1. 为 **概览（Dashboard）**、**路由监控（实时 + 历史）**、**调用日志**、**用量分析**、**可用性监控** 提供统一指标、Trace、事件与健康数据。
2. 以【Prometheus 指标（prom-client） + Runtime 内存实时快照（MEMORY_FIRST 优先）/ `nm_request_log` 数据库聚合回退 + Pino 结构化日志 + OpenTelemetry 兼容 Trace】为核心，满足：
   - 实时看板：每 3 秒可读的 RPM、成功率、P95 延迟、吞吐趋势、路由执行状态与实时流水；
   - 历史分析：按天/小时聚合的请求量、Token、成本、成功率、Failover；
   - 告警与排障：熔断/限流拒单、队列积压、上游错误、配置快照不一致；
   - 低开销：热路径只记录小对象/计数，不在响应线程做重 IO。
3. 指标、日志、Trace 三者通过 `requestId` / `traceId` / `routeCode` / `routeVersionId` 关联；当前配置快照以 `snapshotHash` 标识。

非目标：不引入独立 APM 厂商 SDK 绑定；不记录 Prompt/Response 正文到监控系统（正文仅在请求日志按策略留存）。

## 2. 遥测总体架构

```text
                 ┌────────────────────────── nm-runtime ──────────────────────────┐
  HTTP /v1/** ──▶│ RequestContext (requestId, traceparent, routeVersionId)            │
                 │   │                                                            │
                 │   ├─ metrics: prom-client counters/histograms (内置 Registry)   │
                 │   ├─ timers: HdrHistogramJS rolling window (内存实时统计用)      │
                 │   ├─ live ring: 60s buckets(5s) + route live stats + event ring │
                 │   ├─ spans: OTel API (noop / OTLP exporter)                     │
                 │   └─ events: UsageRow / Attempt / RouteDecision / Billing       │
                 └───────┬──────────────────┬──────────────────────┬───────────────┘
                         │ /metrics         │ LiveTelemetry 内存快照│ 异步批量写库（Writer）
                         │ (Prometheus scrape)│（MEMORY_FIRST 优先）  │
                         ▼                  ▼                      ▼
              Prometheus / OTLP    nm-console 同进程/internal    MySQL: nm_request_log / nm_metric_aggregate
                  collector         API：内存不可用/无数据时         │
                                    回退 DB；DATABASE_ONLY 直接查 DB  │
                                               └──────┬─────────────┘
                                                      ▼
                                              nm-console /api/d/route-monitor-live
                                              （按 liveMonitorMode 选择内存优先/DB 聚合；不使用 Redis）
                                                       │
                ┌──────────────────────────────────────┼────────────────────────────┐
                ▼                                      ▼                            ▼
          概览看板 / 用量页                      路由监控实时看板              调用日志 / 可用性
       （nm_metric_aggregate 历史）           （内存优先/DB 聚合 / SSE 或轮询）    （nm_request_log / decision）
```

### 2.1 组件职责

| 组件 | 包/目录 | 职责 |
| --- | --- | --- |
| Metrics Registry | `nm-runtime/src/telemetry/metrics.ts` | 定义并使用 prom-client 指标（Counter/Gauge/Histogram）、默认标签约束、`/metrics` 输出；进程内单例 Registry |
| Rolling Histogram | `nm-runtime/.../telemetry/histogram.ts` | HdrHistogramJS 记录延迟/TTFT/上游耗时，为 Runtime 内存实时窗口提供 P50/P95/P99；`DATABASE_ONLY` 时页面 P95 由 DB 窗口样本聚合 |
| Live Buffer | `nm-runtime/.../telemetry/live-buffer.ts` | 内存实时缓冲（单实例）：全局/路由/模型/供应商实时统计、5s 桶（12 个=60s）、最近 N 条执行事件；仅 `MEMORY_FIRST` 使用，按时间清理 |
| 实时监控查询 | `nm-console` monitor feature + `nm-core` 仓储 | `/api/d/route-monitor-live` 按 `liveMonitorMode`：`MEMORY_FIRST` 优先 Runtime 内存快照（同进程/internal API，失败/无数据回退 DB）；`DATABASE_ONLY` 直接查 `nm_request_log` 最近窗口聚合；不使用 Redis |
| Tracer | `nm-runtime/.../telemetry/tracing.ts` | W3C Trace Context 解析/注入；OTel API span（`gateway.request`、`route.resolve`、`policy.rate_limit`、`upstream.attempt` 等）；默认 noop，按部署启用 OTLP |
| System Metrics | `nm-runtime/.../telemetry/system.ts`（可选） | `systeminformation` 采集 CPU/内存/网络/事件循环延迟，低频率（如 15s）更新 Gauge |
| Event 查询 | `nm-console` + `nm-core` | 聚合 API `/api/d/route-monitor-live`、`/api/d/stats-*`、`/api/d/call-logs` 等；实时指标/流水直接聚合 `nm_request_log` 最近窗口，历史统计读 `nm_metric_aggregate`/`nm_request_log` |

## 3. 指标体系（Prometheus / prom-client）

### 3.1 命名与标签规范

- 前缀：`nexmux_`；单位后缀：`_total`（Counter）、`_seconds`（Histogram/Gauge 时间）、`_bytes`；标签小写 snake_case。
- **标签基数约束**：禁止把 `request_id`、`trace_id`、`prompt`、`api_key`、完整 URL、IP、用户输入放入标签；只允许受控枚举与业务编码（`nm_route`、`model`（统一取 `model_family`，跨供应商型号聚合）、`nm_provider`、`nm_client`、`status`、`http_status`、`error_code`、`protocol`、`stream`、`currency`）。
- 对可空维度使用固定值 `unknown`（不要空字符串），保证时间序列稳定。
- 指标注册在 `nm-runtime/.../metrics.ts` 唯一位置（或按 feature 文件导出后统一注册到同一 Registry），避免重复注册。

### 3.2 核心指标清单

| 指标 | 类型 | 标签 | 说明 |
| --- | --- | --- | --- |
| `nexmux_gateway_requests_total` | Counter | `route, model, provider, client, protocol, stream, status, http_status, error_code` | 请求计数；`status`∈success/error/unfinished/cancelled；失败原因在 `error_code`（基数受控枚举） |
| `nexmux_gateway_active_requests` | Gauge | `route, model, provider`（可选仅 `nm_route` 降基数） | 当前在途请求数（含流式） |
| `nexmux_gateway_request_duration_seconds` | Histogram | `route, model, provider, status` | 端到端耗时直方图（buckets：0.05~120s 对数分布） |
| `nexmux_gateway_ttft_seconds` | Histogram | `route, model, provider` | 流式首 token 时间（无流式不记录） |
| `nexmux_gateway_upstream_duration_seconds` | Histogram | `provider, model, credential, status` | 单次上游尝试耗时 |
| `nexmux_gateway_attempts_total` | Counter | `provider, model, status, retryable` | 上游尝试次数（区分重试/首次） |
| `nexmux_gateway_failover_total` | Counter | `route, from_provider, to_provider, reason` | Failover 次数（reason∈timeout/5xx/429/connect/health 等） |
| `nexmux_gateway_tokens_total` | Counter | `route, model, provider, client, type`（input/output/cache_read/cache_write） | Token 用量（估算/上游来源可由 `usage_source` 另计） |
| `nexmux_gateway_cost_total` | Counter | `route, model, provider, client, currency` | 成本（Decimal 计算后转浮点/字符串 exposed；浮点精度用于监控，账务以 `nm_request_log` 成本标量 + `cost_json` 为准） |
| `nexmux_gateway_billed_total` | Counter | `route, client, currency` | 对外计费金额 |
| `nexmux_rate_limit_rejections_total` | Counter | `scope(rate_limit|quota), dimension(client|route|model|provider|ip), rule_type(rpm|tpm|concurrency|quota), client` | 限流/配额拒单 |
| `nexmux_rate_limit_remaining` | Gauge | `dimension, rule_type, client`（仅当前窗口） | 剩余额度（可选，按规则高基数需裁剪） |
| `nexmux_circuit_breaker_state` | Gauge | `target_type(provider|nm_provider_model|credential), target, model`（`model` 为 `model_family`） | 0=closed 1=open 2=half_open（或 1=open/0=closed 并在日志描述）；`nm_provider_model` 熔断 target 为 `providerModelId` |
| `nexmux_circuit_breaker_transitions_total` | Counter | `target_type, target, to_state` | 熔断状态切换 |
| `nexmux_queue_depth` | Gauge | `queue(global|provider|route), provider` | P-Queue 等待队列长度 |
| `nexmux_queue_rejected_total` | Counter | `queue, reason(queue_full|timeout)` | 队列拒绝 |
| `nexmux_retry_total` | Counter | `provider, model, reason` | 重试次数（与 attempts 互补） |
| `nexmux_sse_connections` | Gauge | `protocol` | 当前 SSE 活跃连接数 |
| `nexmux_sse_events_total` | Counter | `protocol, type(delta|done|error|heartbeat)` | SSE 事件计数 |
| `nexmux_config_snapshot_loaded` | Gauge | `component(console|gateway)` | 是否已加载有效 ConfigSnapshot（1/0） |
| `nexmux_config_snapshot_generated_timestamp_seconds` | Gauge | `component(console|gateway)` | 当前快照生成时间（Unix 秒；长时间不更新可告警） |
| `nexmux_config_snapshot_refresh_failures_total` | Counter | `component(console|gateway), reason(build|fetch|validate)` | 快照构建/拉取/校验失败次数 |
| `nexmux_observer_events_total` | Counter | `observer, result(ok|dropped|error)` | Observer 派发结果 |
| `nexmux_observer_dropped_total` | Counter | `observer, reason(queue_full|timeout)` | 丢弃计数（严禁阻塞响应） |
| `nexmux_provider_health` | Gauge | `provider, status(healthy|degraded|down)`（可用 1/0 分指标） | 健康探测状态 |
| `nexmux_system_cpu_usage_percent`、`nexmux_system_memory_used_bytes`、`nexmux_system_network_rx_bytes_total` / `_tx_bytes_total` | Gauge/Counter | `instance`（由 Prometheus 采集标签提供，不写入业务标签） | 可选，`systeminformation` 周期采样 |
| `nexmux_http_requests_total`、`nexmux_http_request_duration_seconds`（Console API） | Counter/Histogram | `method, route, status`（路由模板，不含动态 id） | 管理面 API 基础监控（可由 Fastify/Comlino 中间件记录） |

> 业务日志/错误事件中携带 `requestId` 关联；Prometheus 指标不包含请求级 id。成本监控指标仅用于趋势告警，对账/账单以 `nm_request_log` 成本标量 + `cost_json` 为准。

### 3.3 HdrHistogramJS 滚动窗口

- 用途：Prometheus Histogram 是累积桶，难以在进程内快速得到最近窗口精确 P95；HdrHistogramJS 为 Runtime 内存实时窗口（`MEMORY_FIRST`）提供最近 60s 的 P50/P95/P99；`DATABASE_ONLY`/DB 回退路径的 P95 由 `nm_request_log` 窗口样本聚合（历史读 `nm_metric_aggregate`）。
- 实现（阶段 3B-2 已落地）：
  - `nm-core` 提供 `LatencyHistogram`（HdrHistogramJS 3.0.1：`lowestDiscernibleValue=1`、`highestTrackableValue=3_600_000`、`numberOfSignificantValueDigits=3`，值域钳制 `[1, 3_600_000]`ms），提供 `record/recordAll/percentile/summary/add/reset`。
  - `RuntimeTelemetry` 在请求完成时按 UTC 分钟维护全局与每路由的 HdrHistogram 分钟桶（保留最近 3 分钟自动裁剪）；60s 实时窗口另由窗口内事件构建直方图计算精确 `p50/p95/p99`。快照 `summary` 输出 `p50LatencyText/p95LatencyText/p99LatencyText`，`routes[]` 同样输出三项；新增 `histogram` 字段（`windowSeconds/samples/p50Ms/p95Ms/p99Ms/avgMs` + `minutes[]` 每分钟 `minute/samples/p50Ms/p95Ms/p99Ms/avgMs`）作为分钟直方图。
  - Console DB 回退/`DATABASE_ONLY`/日期范围路径（`RouteMonitorService.fromLogs`）与历史 `route-monitor` 使用同一 `LatencyHistogram` 计算百分位，保证实时与历史口径一致；同时输出同结构 `histogram`（按日志分钟分组）和 `p50/p95/p99` 文案。
  - 结合 `prom-client` Histogram 供 Prometheus 长期存储与 PromQL 聚合；请求完成回调 O(1) 记录，不阻塞响应。
- 测试：`latency-histogram.test.ts` 固定样本 1..100 验证 P50/P95/P99/均值/合并/钳制；`live-telemetry.test.ts` 验证 Runtime 快照 p50/p95/p99 与分钟直方图；Console 测试验证 DB 实时与历史区间 P95/成功率/请求数口径一致，以及 HdrHistogram 与原始延迟对照。

### 3.4 Trace（OpenTelemetry 兼容）

- 使用 W3C `traceparent`/`tracestate` 传播；网关读取入站 `traceparent`（校验格式）、生成缺失的 span；日志/事件带 `traceId`。
- Span 命名与属性（示例）：
  - `gateway.request`：`http.method`、`http.route`、`nexmux.client`、`nexmux.route`、`nexmux.model_family`、`nexmux.provider_model_id`、`nexmux.protocol`、`nexmux.stream`；
  - `gateway.auth`：结果、client；
  - `gateway.rate_limit`：规则维度、结果（仅元数据，不含 key）；
  - `gateway.route_resolve`：策略、候选数、命中规则名；
  - `gateway.upstream.attempt`：provider/providerModel/modelFamily/credential 名称、attempt、http status、是否重试；
  - `gateway.stream`：首 token、事件数、取消/错误；
  - `gateway.billing`：成本/售价方案 code+version、priced、currency（不记录金额？可记录 but 非敏感；可选）。
- 采样：默认 `parentbased_traceidratio`（生产建议 5%~20%，错误/慢请求 tail 采样可扩展）；不采集请求/响应正文，不记录密钥、Authorization、Prompt。
- 导出：通过 OTel SDK/OTLP exporter 可选启用；未启用时以 noop 保持零依赖/低开销；Prometheus 指标为必选。

## 4. 实时路由监控设计

对应产品页面「观测 → 路由监控」与接口 `/api/d/route-monitor-live`。

### 4.1 数据模型（实时监控快照）

```ts
interface LiveSnapshot {
  generatedAt: string              // ISO 或 HH:mm:ss（展示用）
  windowSeconds: 60
  streamRange: 'live' | string     // YYYY-MM-DD
  streamRanges: Array<{ value: string; label: string; countText: string; live: boolean }>
  summary: { rpm: number; successRateText: string; p50LatencyText: string; p95LatencyText: string; p99LatencyText: string; ... }
  buckets: Array<{ time: string; label: string; requests: number; errors: number; latencyMs: number }> // 12×5s
  histogram: { windowSeconds: 60; samples: number; p50Ms: number; p95Ms: number; p99Ms: number; avgMs: number; minutes: Array<{ minute: string; samples: number; p50Ms: number; p95Ms: number; p99Ms: number; avgMs: number }> } // HdrHistogram 分钟直方图
  routes: Array<RouteLiveVo>       // 实时路由执行状态（RPM、成功率、P50/P95/P99、health、strategy/decisionRules、providerModels 权重等）
  events: Array<RouteLiveEventVo>  // 实时流水事件（含 ruleName/ruleSummary/ruleDetail/steps/ttft 等）
  source?: 'MEMORY' | 'DATABASE'  // 当前数据来源（MEMORY_FIRST 回退时 DATABASE；DATABASE_ONLY 恒为 DATABASE）
  fallback?: boolean              // MEMORY_FIRST 下因内存不可用/无数据回退 DB 时为 true
}
```

> 当前第一阶段 `RouteLiveMonitor` 页面消费该结构；目标实现字段保持兼容、由真实遥测数据填充。

### 4.2 采集来源与数据源开关

- 请求完成/失败/取消/流中断 → `RequestCompletedEvent`（见 08 文档）：
  - 更新 Runtime 内存 `LiveTelemetry`：全局/路由实时统计、5s 桶、最近 N 条事件环（`RouteDecisionEvent` 含 ruleName/ruleSummary/ruleDetail/steps 等，请求执行时确定）；
  - 异步批量写入 `nm_request_log`（标量列 + `trace_json`/`cost_json`/`usage_json`/`subject_json`/`detail_ref_json`），供 DB 回退/`DATABASE_ONLY` 查询与历史/聚合使用。
- **配置开关**：`nexmux.service.liveMonitorMode`：
  - `MEMORY_FIRST`（默认，单实例/单 Runtime 部署）：实时数据优先读 Runtime 内存快照；Runtime 内存不可用（服务不存在/未初始化/超时/异常）或窗口内无数据时回退查询 `nm_request_log` 最近窗口聚合；响应标注 `source='MEMORY'|'DATABASE'`。
  - `DATABASE_ONLY`（分布式多实例部署必须开启）：Console 始终直接查询 `nm_request_log` 最近窗口/日期流水聚合，不再请求 Runtime 内存；多副本 Gateway 共享中心 MySQL，覆盖全部实例数据。
- **不使用 Redis**：实时监控数据源/聚合/缓存不使用 Redis；Console 进程内短 TTL 缓存仅作性能优化，回源内存/DB（阶段 3B-2 实现：`ShortTtlCache` 带 in-flight 去重，`route-monitor-live` DB 路径 TTL 3s、统计聚合读路径 TTL 15s 可配置，key 含模式/streamRange 或范围端点）。
- 日期范围 `streamRange=YYYY-MM-DD` 始终查询 `nm_request_log`（计数用 `nm_metric_aggregate(DAY)`），不使用内存；清理任务 `retention-cleanup`/`detail-log-cleanup` 见 07/08。

### 4.3 查询服务（Console 侧）

- **当前轮询模式**：`GET /api/d/route-monitor-live?streamRange=live|YYYY-MM-DD`
  - 返回 `LiveSnapshot`（可含 `source`/`fallback`）；页面每 3 秒轮询、支持暂停/继续与立即刷新；`streamRange` 切换时立即请求；
  - `MEMORY_FIRST`：Console 同进程直接调用 Runtime `LiveTelemetry`；分离部署（单 Runtime）调用 Gateway 内部只读快照接口（短超时如 200ms，不经过 Redis）；失败/无数据回退 DB 查询；
  - `DATABASE_ONLY`：Console monitor feature 直接查询 DB `nm_request_log` 最近 60s 窗口聚合（summary/buckets/routes/events）或日期范围查询，+ ConfigSnapshot 补路由策略/规则/模型权重；事件查询先按时间+limit 裁剪再解析 `trace_json.decision`；
  - 查询只扫最近 60s 或指定日期窗口；可按压测评估覆盖索引（如 `requested_at + route_code + status + latency_ms + failover`）；可选 Console 进程内 1~3s 缓存（key 含模式/`streamRange`/5s 桶对齐值/快照版本），不使用 Redis。
- **目标 SSE 模式（可选）**：`GET /api/d/route-monitor/stream`
  - 服务端按当前 `liveMonitorMode` 周期生成同一 `LiveSnapshot` 并以 `text/event-stream` 推送 `snapshot` 事件与增量；心跳 `: ping`；页面断线重连；schema 与轮询一致；历史日期范围仍需 REST 查询。
- **多实例**：分布式多实例部署必须设 `DATABASE_ONLY`（部署配置/校验提示或强制），Console 查询共享 `nm_request_log` 聚合即可看到全部实例；不使用 Redis/Collector；数据时间以 `requested_at`/`completed_at`（UTC）为准，响应 `generatedAt` 标注生成时间。

### 4.4 页面数据映射

| 页面区块 | 数据来源 | 指标/字段 |
| --- | --- | --- |
| 实时看板 | `summary`、`buckets`、`histogram` | RPM、成功率、P50/P95/P99 延迟；60s 趋势（5s 桶 requests/errors/latency）、峰值/错误点；HdrHistogram 分钟直方图 |
| 路由执行状态（实时） | `routes` | 路由名/code、health + healthSummary、routeGroupName + strategySummary、primaryModel/Provider + providerModels 统计（providerModelId/provider/modelFamily/role/weight/priority/status）、rpm + sharePercent、successRateText、p50LatencyText/p95LatencyText/p99LatencyText、failoverCount；「查看规则」使用 strategy/summary/decisionRules/providerModels |
| 实时流水（胶囊筛选） | `streamRanges` + `events` | 时间范围计数；按结果（全部/成功/Failover/失败）过滤；事件字段 time/outcome/route/gateway/model/provider/http/latency/ttft/rule*/fallbackLabel/summary/steps |
| 流水详情（侧滑层） | 事件对象 | 基本信息、执行链路 steps、决策规则（ruleName/ruleCode/ruleSummary/ruleDetail），可跳转路由规则 |
| 规则侧滑层 | route 对象 | 策略适用范围、decisionRules、providerModels（providerModelId/modelFamily/provider/role/weight/priority/status） |

### 4.5 与历史指标的关系

- 实时看板仅反映最近 60s（或实时窗口），不随页面历史筛选变化；历史日期流水通过 `streamRange` 查询日志/聚合表，计数来自 `nm_metric_aggregate` 或 `nm_request_log`。
- 路由监控不再提供页面级全局历史日期区间（已移除），历史分析由用量页/调用日志承担；`route-monitor-live` 的 `streamRanges` 只用于实时流水时间胶囊。

### 4.6 插件监控扩展（Monitor 类型）

- 插件 `monitor` 类型通过统一 registry 注册 `Observer`、prom-client 指标、导出器、告警评估与健康检查（接口见 [05](./05-extension-and-plugin-system.md)），消费同一 `UsageRow`/`RequestLog` 事件；不另建插件私有监控表，指标写入统一 Registry/`nm_metric_aggregate`，标签遵守第 3.1 节基数规范；v1 仅后端能力（插件 UI/监控页面插槽为 v2 规划），插件监控失败不影响核心监控与请求链路。

## 5. 概览与用量页面指标口径

### 5.1 Dashboard（监控概览）

| 指标 | 口径 |
| --- | --- |
| 请求量 | 所选周期内 `nm_request_log` 全部已记录请求计数（含成功/失败/取消/未完成，与 08 文档口径一致）；当前 mock 与模型用量汇总一致（如 7 天 1,284） |
| 成功率 | `success / requests * 100%`（requests 为全部已记录请求，含 SUCCESS/ERROR/CANCELLED/UNFINISHED；与 08 文档口径一致）；页面展示 1 位小数 |
| 错误率 | `failures / requests * 100%`（2 位小数） |
| 平均延迟 | 请求 `latency_ms` 的加权均值（按请求数加权）；P95 从直方图/聚合 |
| 计费金额 | `sum(nm_request_log.billed)`（仅 `priced=true`）；默认展示 `currency` 对应的金额，跨币种需换算策略（第一版单一币种） |
| Token | 输入 + 输出（+ cache？口径与用量页一致：产品展示 total=input+output，cache 单列） |
| 活跃网关 | 所选周期内有请求的不同 `client_id` 数（或启用且可用的 gateway 数，按产品口径固定并文档化） |
| 较上期 | 与紧邻的等长上一周期比较（如近 7 天对比前 7 天）：请求量/费用为百分比，成功率为百分点（pp），延迟为百分比（下降为正向） |
| 趋势与摘要 | 按日聚合（`nm_metric_aggregate(DAY)`）；区间合计/日均/峰值日期/最低值；日期严格对齐所选起止日 |

- 当前第一阶段 `readDashboard` 由模型用量/可用性夹具计算以保持口径一致；目标阶段改为 `nm_metric_aggregate` + `nm_request_log` 查询（成本取自成本标量与 `cost_json`），并缓存（短 TTL）供频繁刷新。
- 榜单：模型（按 `model_family` 聚合）/供应商/网关按请求量降序；展示占比（相对周期总请求），Token/费用/成功率/延迟来自对应维度聚合；未定价记录单列或在成本指标中排除并标注。

### 5.2 用量与可用性

- 用量页（模型/供应商/网关/会话）：请求数、Token（输入/输出、紧凑/完整切换）、缓存命中率（cache_read 相关口径）、成本/计费/标准/均价、成功率、平均/TTFT/上游延迟、Failover/重试/平均尝试、TPS 均由 `nm_request_log`（标量 + `cost_json`/`usage_json`）聚合；`trendSeries` 按实体分组；`distribution` 按请求量或 Token（会话页为 Token/会话）占比。
- 会话用量：`session_id`、`agent`、`project` 来自请求上下文/客户端头，落 `nm_request_log` 维度后聚合（会话数、Token、费用、缓存、平均时长、项目数、模型/Agent/项目/工具分布）；工具调用次数可由解析事件/响应 usage 元数据统计（第一阶段 mock）。
- 可用性：`nm_request_log`（含 `trace_json.attempts` 的尝试次数/上游延迟）按 provider、`model_family`（以及 `provider_model_id` 细查）维度聚合请求数、错误数、成功率、平均/上游延迟、Failover 率、平均尝试次数；近期错误来自 `nm_request_log(status=ERROR)` 最近记录；错误码来自网关错误映射。
- 慢查询优化：聚合优先读取 `nm_metric_aggregate`；大范围/自定义区间查询受最大范围限制（如 ≤90 天），超出提示缩小范围或走离线导出。

## 6. 告警与健康检查

### 6.1 告警

- 规则来源：`nm_alert_rule`（由告警配置页面/端点直接管理，不另设配置中心表）；评估由 Croner 周期任务（每 30s）执行；按 fingerprint 幂等 upsert 告警事件，多实例可重复执行，不需要分布式锁/leader。
- 典型规则：
  - 路由错误率 5 分钟 > 5%（severity critical）；
  - 网关 P95 5 分钟 > 5000ms（warning）；
  - 熔断器 open 持续 N 秒 / 切换次数异常；
  - 限流/配额拒绝率突增；
  - 配置快照过期/刷新失败：`nexmux_config_snapshot_generated_timestamp_seconds` 长时间未更新、`nexmux_config_snapshot_refresh_failures_total` 增长；或 `/api/d/monitor/health` 显示 Gateway 已加载 `snapshotHash` 与 Console 当前构建 hash 不一致；
  - Observer 丢弃率 > 阈值；
  - Provider 健康探测失败/未知密钥。
- 事件去重：`fingerprint = hash(alert_rule_id + dimension_json)`；触发写 `nm_alert_event`（FIRING），恢复写 `RESOLVED`；通知由宿主内置 `Notifier`（按规则 `notify_channels_json` 的 Webhook/日志配置，带超时/重试/脱敏）发送；通知通道不是插件类型，v1 不接受 Notifier 插件。
- 阶段 3B-3 已落地通知实现（`AlertService`）：
  - 通道：`{ type: "log" }` 与 `{ type: "webhook", url, headers?, timeoutMs? }`（也兼容 `channel/kind` 与 `http` 别名）；未配置 `notify_channels_json` 时不发送通知。
  - 触发与恢复：每次 `evaluate` 对 FIRING 事件发送 `alert.firing` 通知；事件转 `RESOLVED` 时发送 `alert.resolved` 恢复通知；同一事件同一阶段完全送达（`status=SENT`）后再次评估不重复发送。
  - 重试：单通道每次评估最多 `maxAttempts`（默认 3）次，指数退避基数 `retryBackoffMs`（默认 100ms）；webhook 默认 5s 超时；通道部分成功记为 `PARTIAL`，下次评估仅重试失败通道；全部失败记 `FAILED` 并在下次评估重试。
  - `notify_state_json`：`{ firing?: { phase, status: SENT|PARTIAL|FAILED, attempts, lastAttemptAt, deliveredAt?, lastError?, channels: [{ type, target, status, attempts, lastError?, deliveredAt? }] }, resolved?: ... }`；webhook target 仅保存 `origin+pathname`（剥离 query/userinfo），错误信息对 webhook URL 脱敏，不保存请求头或正文中的密钥。
  - 单元测试覆盖成功/去重/恢复通知/重试成功/持续失败/部分通道/非法通道/超时。

### 6.2 健康检查

| 端点 | 语义 | 检查项 |
| --- | --- | --- |
| `GET /healthz`（Runtime/Console） | liveness | 进程存活、事件循环响应；不访问 DB（避免级联重启） |
| `GET /readyz`（Gateway） | readiness | 已加载有效 ConfigSnapshot（`snapshotHash` 非空）、必要服务已初始化；单机模式不要求 DB 连接可用（配置从快照/本地加载时），内嵌/多实例模式按需检查 DB |
| `GET /readyz`（Console） | readiness | DB 连接（SQLite/MySQL/PostgreSQL）、IAM 服务可用、扩展已加载 |
| `GET /metrics` | 内部监控 | Prometheus 文本格式；仅内网/鉴权暴露（不要公网） |
| `GET /api/d/monitor/health`（Console，目标） | 运行态诊断 | Console 当前构建与各 Gateway 已加载的 `snapshotHash/generatedAt`、刷新失败计数、gateway 实例数/版本、最近聚合任务执行等（只读） |

## 7. 采集、性能与基数治理

- **无阻塞**：指标记录为 O(1) 内存操作；直方图记录用线程/事件循环本地结构；Observer 事件通过有界队列异步处理，队列满丢弃并计数（`nexmux_observer_dropped_total`）。
- **标签白名单与基数审计**：上线前检查每个指标 label 的取值集合（route/model/provider/client 数量可控；error_code 枚举；不把动态 ID 放标签）；Prometheus 侧配置 relabel/丢弃规则。
- **采样**：Trace 采样率按环境配置；慢请求/错误可 100% 采样（tail sampling 由 OTel Collector 支持）；日志不采样关键错误但可对高频调试降低级别。
- **性能预算**：单请求热路径监控开销目标 <2ms（不含上游）；`/metrics` 抓取 <100ms；实时快照内存路径 <20ms、DB 路径 P95 <500ms（命中 Console 短 TTL 缓存时 <50ms）；3s 轮询接口响应 <1s；高吞吐通过索引/只读副本/进程内缓存优化；实时监控不使用 Redis。
- **测试**：指标名/标签单元测试；HdrHistogram P95/分桶测试；实时快照内存路径/DB 回退/`DATABASE_ONLY` 切换、时间窗口/5s 桶对齐/流水事件测试（SQLite/MySQL/PostgreSQL 三方言）；Prometheus 抓取测试；多实例共享 DB 时查看全部实例数据的一致性测试。
- **部署**：Prometheus 抓取各 Gateway `/metrics` 与 Console `/metrics`；Grafana 看板展示请求量/延迟/错误/限流/熔断/队列/Token/成本/配置快照加载状态；告警经 Alertmanager 或内置告警规则转发。具体采集/聚合作业见 [08 文档](./08-data-collection-and-aggregation.md)。

## 8. 阶段落地

| 阶段 | 监控实现 |
| --- | --- |
| 第一阶段（当前） | Mock `/api/d/route-monitor-live`、`/api/d/stats-*`、`/api/d/route-monitor` 提供页面数据；无真实 prom-client/HdrHistogram；页面已定型（实时看板/执行状态/流水/规则） |
| 第二阶段 | `nm-runtime` 接入 prom-client/HdrHistogramJS/Pino/OTel API；`/metrics`、`/healthz`、`/readyz`；请求完成事件与基础计数器；Runtime 内存 `LiveTelemetry`；`liveMonitorMode` 开关、`route-monitor-live` 内存优先/DB 回退真实数据（首批索引/查询） |
| 第三阶段 | `nm_metric_aggregate` 聚合任务；Dashboard/用量/可用性改用聚合表；分布式多实例 `DATABASE_ONLY` 查询验收；实时监控 Console 进程内短缓存与索引优化；告警规则与通知；`retention-cleanup`/`detail-log-cleanup` 清理任务 |
| 第四/五阶段 | 插件 Observer/Pricing 指标；实时监控 SSE/只读副本/缓存性能优化（不使用 Redis）；Prometheus/Grafana 仪表与告警；基数/性能压测 |

## 9. 关联文档

- [数据采集与聚合设计](./08-data-collection-and-aggregation.md) · [日志与审计体系](./07-logging-and-audit.md) · [模型调用技术方案](./09-model-invocation-design.md)
- [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md) · [安全与权限](./10-security-and-permissions.md) · [开发规范](./12-development-standards.md)
