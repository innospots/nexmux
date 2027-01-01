# 08 数据采集与聚合设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段 Mock 端点直接生成用量/监控/成本数据） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型与实体](./02-data-model-and-entity-design.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [模型调用](./09-model-invocation-design.md) |

## 1. 目标与数据流

1. 将模型调用产生的用量、延迟、状态、尝试、路由决策、成本/计费数据可靠采集、聚合、存储并可追溯。
2. 同时服务四类消费方：
   - **实时监控**：`/api/d/route-monitor-live`（内存窗口/事件环，秒级刷新）；
   - **Prometheus 指标**：`/metrics`（prom-client，用于外部监控/告警）；
   - **历史看板/用量页面**：Dashboard、模型/供应商/网关/会话用量、可用性（`nm_metric_aggregate` + 明细表）；
   - **账务与成本明细**：`nm_request_log` 的成本标量 + `cost_json.pricingSnapshot`（精确到单次请求的定价快照与拆分）。
3. 采集与聚合对请求响应链路 **不引入阻塞**；允许背压丢弃非关键遥测，但账务/审计关键数据需高可靠。

```text
Gateway 请求完成（成功/失败/取消/流中断）
   │
   ├─ RequestContext 生成 UsageRow / Attempt[] / Decision / Billing（nm-core 类型）
   │
   ├─▶ LiveTelemetry（内存）
   │      ├─ 滑动窗口/5s 桶/事件环（HdrHistogramJS、route stats）
   │      └─ 快照读取 → /api/d/route-monitor-live / SSE
   │
   ├─▶ MetricRegistry（prom-client）
   │      └─ /metrics ← Prometheus scrape
   │
   ├─▶ ObserverDispatcher（有界队列）
   │      ├─ 内置 Observer：写库 Writer（`nm_request_log` 标量 + trace/cost/meta JSON + detailRef）
   │      ├─ 内置 Observer：本地明细 Writer（仅 `logContentPolicy=FULL`：写 Runtime 本地明细日志文件）
   │      ├─ 内置 Observer：日志 Pino 摘要（可选）
   │      └─ 插件 Observer：导出/通知/第三方（异步、丢弃可计数）
   │
   ├─▶ Console 实时聚合（可选）：Redis Stream / 中心 Collector（多实例）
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

- 实时流水所需规则字段（ruleName/ruleSummary/ruleDetail/steps）在请求执行时由路由引擎与策略确定（不事后推断）；持久化到 `nm_request_log.trace_json.decision`，同时写入内存事件环。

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
- **丢弃策略**：队列满时优先丢弃 `DetailLogEvent`/非关键诊断，其次策略按配置（账务/成本类不可丢弃时应阻塞小批量等待或落盘重试，保证不丢 nm_request_log 计费记录；可监控队列高水位告警）。`observer_dropped_total{observer,reason}` 计数；明细丢弃/截断/写失败分别计数，不影响 `nm_request_log` 摘要记录。
- **不要阻塞响应**：所有 enqueue 操作 O(1) 非阻塞；写库由后台消费者执行；流式请求完成/取消时同样生成事件。

### 3.2 热路径与后台职责

| 位置 | 做 | 不做 |
| --- | --- | --- |
| 请求处理线程（热路径） | 记录 O(1) 指标/直方图采样、事件入队（内存）；计费公式计算（Decimal，纯内存价格快照） | 写数据库、等网络 IO、写日志文件、调用插件同步慢操作 |
| 后台 Writer（同进程异步）/ 外部 Collector | 批量持久化 `nm_request_log`、写本地明细日志文件（FULL）、Observer 插件派发、Redis 聚合 | 影响客户端响应 |
| Croner 任务 | 定期聚合、清理、对账、探测、告警评估 | 参与请求同步路径 |

## 4. LiveTelemetry 实时采集设计

### 4.1 数据结构

`nm-runtime/src/telemetry/live-buffer.ts`：

- **全局窗口**：当前时间桶（5s）+ 最近 12 桶（60s）；每桶统计 `requests/errors/cost?` 等；`HdrHistogramJS` 记录延迟（用于 P95；可按 1s/5s 桶合并）。
- **路由实时表**：`routeCode -> { rolling window (requests/success/failover/latency histogram/token), last update, recent events? }`；保留当前活跃路由（快照中路由集合初始化；无请求路由可保留 0 或仅在有请求时显示；产品仅展示运行中有调用路由/实时有流量）。
- **事件环**：容量 N=200（按时间倒序），存储 `RouteDecisionEvent` 精简对象（含 rule/steps/ttft/fallbackLabel 等），按秒清理过期（实时模式保留最近 60s；历史日期范围由 DB 查询，不占内存）。
- **5s 桶**：`bucketStart = floor(epochMs / 5000) * 5000`；每桶聚合 `requests/errors/latency`；查询最近 12 桶（不足补 0 或按启动时长），`label` 生成 `-55s ... 现在`。
- **线程安全**：Node 单线程事件循环，入队/聚合同步更新（避免异步竞态）；多进程场景由外部聚合（见 4.3）。

### 4.2 快照生成（`/api/d/route-monitor-live`）

1. 计算 60s 窗口汇总：`requests60s`（12 桶求和）、`rpm`（可基于最近窗口推算/分钟或 60s 请求数按比例；页面展示 RPM 口径需与文档一致，建议 `rpm = round(requests60s * (60/windowSeconds))` 或滚动 60s 每分钟等价值）、加权成功率、P95（HdrHistogram/桶合并）、failover 数。
2. `routes`：从 ConfigSnapshot 获取路由基础信息（名称、组、策略、规则、模型权重/展示）+ 窗口实时统计（RPM、成功率、P95、failover、占比、spark 等）；健康状态由成功率/熔断/最近错误推导。
3. `events`：
   - `streamRange=live`：返回内存事件环最近 N 条（按时间倒序）；每条含规则字段/步骤；
   - `streamRange=YYYY-MM-DD`（今天/昨天/近 5 天）：查询 `nm_request_log`（按 `requested_at` 日期过滤，倒序 limit N；事件规则/步骤取自 `trace_json.decision`）并转换为同样事件 DTO；`streamRanges` 列表及计数：
     - live：无计数（页面显示「实时」）；
     - 日期桶：`countText` 来自 `nm_metric_aggregate(DAY)` 的请求数（或 `nm_request_log` count），格式 K/原始整数（与页面示例一致：`1.2K`、`997`）。
4. 输出 `generatedAt`（UTC/展示时区由前端/设置决定）、`windowSeconds=60`、`summary`、`buckets`、`routes`、`events`、`streamRanges`、`streamRange`。

### 4.3 多实例聚合

- **前提**：目标态 Gateway 多副本无状态（除内存窗口）；Console 读取的实时聚合不能只读某实例内存。
- **推荐方案：Redis / Collector 聚合**
  - Gateway 每完成请求将桶增量写入 Redis（Hash/Stream）：键按 5s 时间桶/路由维度，设置 TTL（如 120s）；事件 `XADD nexmux:live:events MAXLEN ~ 200/1000`，带 instanceId/requestId/时间戳；路由实时统计用 Hash 计数 + 直方图合并（或由中心 Collector 聚合）。
  - Console（或中心 Aggregator 服务）读取/合并最近窗口 + 事件流生成 `LiveSnapshot`；Redis 不可用时可降级为单实例/本地快照并标记 degraded。
  - 或引入独立 Collector（Croner/消费 Redis Stream）统一产出聚合快照，Console 只读快照（降低 Console 计算复杂度）。
- **不推荐**：Console 轮询所有实例内部接口（实例动态变化、广播成本高、时钟偏差），仅在实例数极少时作为过渡。
- **一致性**：事件时间使用 Gateway 产生时的 UTC；桶按 UTC 5s 对齐；多实例延迟目标 <3s（页面 3s 轮询）；重复事件按 `requestId` 幂等；`streamRanges` 日期计数从持久化聚合读取，不受内存副本影响。
- **第一阶段**：单进程 Mock 模拟单实例；目标第二阶段后按上述实现，先单实例内 LiveBuffer，再第三/五阶段补 Redis/Collector 多实例。

## 5. 用量与成本核算

### 5.1 定价快照与计算流程

1. **请求开始**：按命中的 `providerModelId` 解析成本方案（`nm_provider_model.cost_price_book_code` 在 `price_domain=MODEL_GATEWAY`、`purpose=COST` 下的 ACTIVE 版本 + `cost_rate`），按路由 `pricing.sellPriceBookCode`/成员覆盖解析售价方案（`price_domain=MODEL_GATEWAY`、`purpose=SELL` 的 ACTIVE 版本）；分别固化 `priceDomain`、code、版本、币种、档位表、时段倍率（当前星期/时间）为 `PricingSnapshot`。领域/用途不匹配或成本/售价缺失则 `priced=false`（不按 0 计费）。
2. **请求完成**：采集 usage tokens（优先上游 `usage` 字段；缺失时按估算器估算并标记 `usage_source=ESTIMATED`；流式从最终 chunk/累计事件提取，取消/中断时按已产生 usage 或估算）。
3. **计费计算**（Decimal.js，禁止浮点直接算金额）：
   - 按 `input_tokens` 落入 `UPTO` 档位（多档累计规则需与产品定价语义一致；当前产品定价表按 `UPTO` 分档、最后一行 ∞，实现按对应档位单价乘用量；若采用分段累计需在 formulaVersion 固定并测试）。
   - 成本：`input_cost = input_tokens / 1e6 * costTierPrice * costTimeMultiplier`（缓存读写同理）；`cost = 分项合计 * costRate`；
   - 售价：`input_billed = input_tokens / 1e6 * sellTierPrice * sellTimeMultiplier`（缓存读写同理）；`billed = 分项合计`；`margin = billed - cost`；
   - 币种与精度：成本方案与售价方案第一版要求同币种（不一致拒绝或配置固定汇率，按部署策略）；按框架 Settings `nexmux.service`（currency/currencyDecimals）的展示与舍入规则，计算保留高精度 decimal，落库按 DECIMAL(20,8)；多币种换算仅在展示/聚合时按配置固定汇率或单一币种，不混算。
4. **快照固化**：`nm_request_log.cost_json.pricingSnapshot` 保存请求开始时的完整价格依据；后续改价不影响历史成本。
5. **未定价**：`priced=false` 记录照常写入，成本/收入报表单列或剔除并告警（不能当成 $0）。

### 5.2 成本与用量聚合口径

| 指标 | 定义/来源 |
| --- | --- |
| 标准成本（standard） | 使用成本方案原价（未乘 `costRate`）计算的成本；`cost` 为乘 `costRate` 后的实际成本；`billed` 为售价方案计算结果（产品用量页标准/成本/计费口径以 `nm_request_log.cost_json` 与定价快照为准） |
| 计费成本（cost/billed） | 按实际生效价格/倍率计算的成本与对外计费金额；`margin = billed - cost` |
| 请求数 | `nm_request_log` 记录数（是否含失败/取消需全局统一；建议“请求量”包含已处理请求，成功/失败/取消按状态分列；成功率为 success/requests） |
| Token | 上游 usage 优先；估算标记；输入/输出/缓存分项；页面紧凑/完整显示仅格式化，聚合始终用原始整数 |
| 成功率 | `success_count / total_requests * 100`（与 06 文档一致） |
| 平均延迟 | 请求级 `latency_ms` 加权均值；P95 来自直方图/预聚合分位数（或近似） |
| Failover/重试 | `failover=true` 请求占比 / `attempts` 平均；失败重试由 attempt 记录统计 |
| 缓存命中率 | `cache_read_tokens / (input_tokens + cache_read_tokens)`（按产品定义统一并文档化；或按 input 含 cache 口径） |
| 会话指标 | 从 `nm_request_log.session_id/agent/project` 聚合；会话数为 distinct session_id；平均会话时长按会话首末请求时间差均值；模型/Agent/项目分布按 Token/会话计数（与会话用量页面对应） |

### 5.3 聚合层级与查询路由

| 查询场景 | 数据来源 | 说明 |
| --- | --- | --- |
| 实时监控（最近 60s） | LiveTelemetry 内存/Redis | 不查 DB；秒级 |
| Dashboard / 用量页（按周期：今天/昨日/7/14/30/自定义） | `nm_metric_aggregate(MINUTE/HOUR/DAY)` 优先；区间精度不足时回退 `nm_request_log` 聚合 | 7 天用 DAY + HOUR 边界；自定义 ≤90 天；查询结果短 TTL 缓存（如 10~30s，按 snapshotHash/时间） |
| 调用日志/成本明细/详情 | `nm_request_log`（标量 + `trace_json`/`cost_json`） | 精确明细/分页；索引按时间+过滤维度；无独立 billing/attempt/decision 表 |
| 可用性监控 | `nm_metric_aggregate(DAY/HOUR)` + `nm_request_log` 错误明细 | 供应商/模型维度聚合 + 最近错误 |
| 账单/对账 | `nm_request_log` 成本标量 + `cost_json` | 与聚合结果做校验，差异告警 |

## 6. 定时任务（Croner）与聚合调度

### 6.1 任务清单

| 任务 | 频率（建议） | 逻辑 | 幂等/锁 |
| --- | --- | --- | --- |
| `rollup-minute` | 每分钟 | 聚合上一分钟 `nm_request_log`（标量 + `cost_json`）→ `nm_metric_aggregate(MINUTE)`（整体、模型、供应商、网关、路由维度） | 按 bucket_start + 维度唯一键 upsert；分布式锁/leader |
| `rollup-hour` | 每小时（延迟几分钟） | 由 MINUTE 或明细聚合 → `nm_metric_aggregate(HOUR)` | 幂等 upsert |
| `rollup-day` | 每日凌晨（也可每小时增量） | 聚合 DAY（Dashboard/用量/会话/可用性）；支持当天增量刷新 | 幂等；补跑按日期参数 |
| `retention-cleanup` | 每日低峰（+ 可选按小时分批） | 按框架 Settings `nexmux.service.logRetentionDays` 清理过期 `nm_request_log`（其 trace/cost/meta/detailRef JSON 随行删除；不影响本地明细文件，明细由独立任务清理）与过期 `nm_metric_aggregate` 旧分钟/桶（按策略）；不删除任何本地明细文件 | 分批 + 断点；记录清理指标 |
| `detail-log-cleanup` | 每日低峰（建议每日一次，可选按小时分批） | **独立的本地明细日志清理任务**：扫描 Runtime 本地明细目录，按 `nexmux.service.detailLogRetentionDays`（最大归档清理天数）删除过期日期分区/文件；过期判定优先按日期分区/文件名（UTC 日期），辅以 mtime 兜底；同时检查磁盘配额/水位；只删本地明细文件，不删除/不改写 `nm_request_log`（数据库仍保留来源记录、摘要、成本与聚合）；分批、可重跑、幂等，拒绝删除根目录/非明细目录；记录清理文件数/字节/失败数/最老文件年龄指标 | 各 Gateway 节点只清理自己的本地目录（无需跨节点 leader/锁）；幂等；失败只影响明细清理不影响核心链路 |
| `quota-counter-reconcile` | 每 1~5 分钟/每日 | 从 `nm_request_log`（按规则窗口与维度）重算核对配额用量，用于校验/重建 Redis/内存计数器或报表；不落独立窗口表 | 只读重算/按需修复计数器；幂等 |
| `provider-health-probe` | 每 30~60s | 对启用供应商做轻量连接/健康探测/Key 有效检查（可配置；失败更新 health/last_checked） | 每 provider 单飞；超时/熔断 |
| `alert-evaluate` | 每 30s/1m | 读取指标（Prometheus/内存）评估 `nm_alert_rule` → `nm_alert_event` + Notifier | 规则指纹去重；leader |
| `snapshot-sync`（Gateway） | 每 2s | 条件请求 `/internal/config/snapshot`（ETag=`snapshotHash`；也可由事件唤醒） | hash 未变 304 保持；变化则校验后原子切换，失败保留旧快照 |
| `journal/cleanup plugins` | 按需 | 清理临时缓存/过期诊断（可选） | — |

### 6.2 调度与多实例

- 所有 Croner 任务在组件 `apply` 中创建，在 disposer 中停止；`protect: true` 防止重入（或自行加锁）；错过的任务（进程重启）通过 `missed` 策略或启动时补跑（按最后成功水位）。
- **多实例互斥**：使用数据库表/行锁（如 `job_lock` 或 `nm_metric_aggregate` 幂等 upsert）或 leader 选举（Redis/DB）；无 Redis 时通过数据库唯一键 + 条件更新实现单实例执行；失败自动释放锁。`detail-log-cleanup` 例外：每个 Gateway 节点本地执行，清理各自实例目录，天然互不干扰；Console 不写本地明细。
- **水位/重算**：聚合任务记录 `last_bucket` 水位（可放 `nm_metric_aggregate` 元数据或配置表），支持手动/自动补跑指定时间区间；回填仅 upsert，可重复执行。
- **性能**：按时间索引分页扫描（每批如 5000 行），避免长事务；聚合写入批量 UPSERT；对于超大表按分区裁剪查询（只扫相关时间桶）。

### 6.3 对账与数据质量

- 每日对账：`sum(nm_request_log.cost)` vs `nm_metric_aggregate` 成本汇总，差异阈值告警；缺失/重复 request_id 检查；`usage_json.usageSource=ESTIMATED` 占比监控；未定价（`priced=false`）请求计数告警。
- 采集丢失检测：请求总计数（网关完成事件） vs `nm_request_log` 写入数（通过内部计数器/对账任务），丢失率指标告警；Writer 写入失败重试/补偿。
- 时区/日界：聚合桶统一 UTC；页面按框架 Settings `nexmux.service.timezone` 展示与按本地日聚合时，在查询/展示层做时区转换（或按配置时区生成日桶；需在实现中固定并测试，避免日界错位）；日期范围参数 `start/end` 按配置时区还是 UTC 需统一约定——建议**按服务设置时区解释日期范围**，聚合桶保存 UTC 起始时间并按查询时区聚合，文档与测试明确）。

## 7. 存储、明细日志与容量设计

### 7.1 数据库存储（权威数据）

- **`nm_request_log`**：请求级一行，保留来源记录与摘要：标量（时间/状态/延迟/TTFT/Token/成本/计费/维度）+ `subject_json`/`usage_json`/`cost_json`/`trace_json`/`meta_json` + `detail_ref_json`（明细来源引用，仅 FULL 时非空）。不保存 Prompt/Response 正文大字段；估算约 1.5KB/请求，100 QPS ≈ 13GB/天，需按月分区/归档并按 `logRetentionDays` 清理；`trace_json` 建议大小上限（如 32KB）并截断标记。
- **`nm_metric_aggregate`**：指标预聚合（指标本身），数据量小（维度 × 时间桶），保留长期（分钟桶如 7~30 天，小时桶 90~180 天，日桶长期），由 `retention-cleanup` 按策略清理。
- **不再保留 `nm_request_payload` 表**：Prompt/Response 明细正文不落 MySQL；数据库只保留来源记录（`detail_ref_json`）、聚合与摘要信息，明细过期/节点不可用后数据库记录仍可查询摘要与成本。
- 实时环/Redis key 有 TTL 上限，不无限增长；事件环容量固定。
- 写入压力：批量写入、连接池限流、失败重试；高峰期可降级非关键遥测（明细日志/插件 observer）而不影响 `nm_request_log` 计费记录。

### 7.2 Runtime 本地明细日志（非权威、可清理）

- **开关与策略**：`nexmux.service.logContentPolicy` 为 `METADATA_ONLY`（默认，不写正文）或 `FULL`（写本地明细日志文件）；`FULL` 切换需二次确认并写框架审计。`nexmux.service.detailLogRetentionDays` 为**最大归档清理天数**（建议默认 7 天，可配置范围 1~90，可按部署合规调整）。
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
- **查询/拉取**：`GET /api/d/call-logs/:id`（及详情页）先读 `nm_request_log` 摘要；若 `FULL` 且引用未过期：同进程直接读本地明细文件；Console/Gateway 分离部署时通过内部服务接口按 `nodeId` 向对应 Gateway 拉取（大响应支持流式读取/上限控制）；文件不存在/已过期/节点不可用返回明确的“明细已过期/不可用”，摘要与费用照常展示。完整正文查看受资源码与字段策略控制并写框架审计。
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
| 第二阶段 | 请求管线产生 UsageRow/Attempt/Decision/Billing/DetailLog 事件；内置 Writer 合并写入 `nm_request_log`（含 trace/cost/meta/detailRef JSON）与 FULL 时写 Runtime 本地明细日志文件；LiveBuffer 单实例实时看板；Pino/prom-client 基础采集 |
| 第三阶段 | Croner 聚合任务（minute/hour/day）、nm_metric_aggregate 查询替换 Mock 统计；计费 Decimal 与 `cost_json` 定价快照；`retention-cleanup` 与独立 `detail-log-cleanup` 任务（`detailLogRetentionDays` 最大归档清理天数）；配额窗口同步；对账任务；告警评估 |
| 第四/五阶段 | 多实例 Redis/Collector 实时聚合；Observer 插件接入；对象存储明细扩展/分区优化；容量压测与数据质量告警运营 |

## 9. 关联文档

- [数据模型与数据库实体设计](./02-data-model-and-entity-design.md) · [监控体系设计](./06-monitoring-design.md) · [日志与审计体系](./07-logging-and-audit.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md) · [接口与契约](./04-api-and-interface-design.md)
