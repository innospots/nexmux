# 11 熔断、限流与配额设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段 Mock 页面提供规则配置/展示，无真实策略执行） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [接口设计](./04-api-and-interface-design.md) · [数据模型](./02-data-model-and-entity-design.md) · [模型调用](./09-model-invocation-design.md) · [监控体系](./06-monitoring-design.md) |

## 1. 目标与原则

1. **分层防护**：客户端/网关规则保护平台不被滥用；路由/供应商模型/供应商/凭证级策略保护上游与全局资源；并发/队列隔离故障域。
2. **快速失败、可控降级**：超时、重试、熔断、并发上限、排队等待与拒绝策略可配置；不让慢上游拖垮整个网关。
3. **多实例一致性**：单实例默认进程内内存计数（零外部依赖）；多实例关键限流/配额通过共享数据库 `nm_limit_counter` 原子计数同步，误差受控并显式声明；不依赖 Redis 等中间件。
4. **可观测可审计**：每次拒绝/重试/熔断切换/降级都有指标/日志/原因；策略变更提交框架审计并触发配置快照刷新。
5. **指定库分工**：Cockatiel（熔断/重试/超时/回退）、P-Queue（队列/并发/优先级；避免再叠一套 Bulkhead）、Undici（连接池/超时/取消）、Croner（窗口重置/探测/清理）、prom-client + HdrHistogramJS（观测）、Decimal.js（配额/成本数值）；限流/配额单实例使用 `rate-limiter-flexible` 的进程内 `RateLimiterMemory` 计数器，多实例改用数据库 `nm_limit_counter` 原子计数（不引入 Redis 等中间件）。

## 2. 策略层次与执行顺序

```text
请求进入 Gateway（AppKey 已鉴权、路由已解析）
  1. 客户端级（Client 维度，含 AppKey 所属 client）
     ├─ 限流：RPM / TPM / 并发（客户端规则）
     ├─ 配额：总配额 / 周期配额（TOTAL_TOKEN / REQUEST / INPUT / OUTPUT 等；SOFT/HARD）
  2. 路由/供应商模型级（Route/ProviderModel；如配置了对应规则）
     ├─ 限流/并发
  3. 候选与上游级（Provider / Credential / ProviderModel 实例）
     ├─ 熔断（Cockatiel CircuitBreaker）状态过滤
     ├─ 并发/队列（P-Queue 按 provider/credential/route 分组）
     ├─ 限流（上游 429 遵守 Retry-After，计入熔断/冷却）
  4. 每次上游尝试
     ├─ 超时（连接/首包/首 token/总时长）
     ├─ 重试（可重试错误，有限次数+退避+抖动）
     ├─ 失败迁移到下一候选（Failover）
     └─ 结果反馈熔断/健康/指标
```

- 多个配额规则同时生效：任一 HARD 规则超限即拒绝（返回配额错误）；SOFT 仅记录告警事件/日志并继续。多条限流规则若同时配置，按最严格可用量（先检查全部，任一不足即拒，返回最先/最严格规则信息）。
- 规则来源：`nm_client.config_json` 中的 `quotaRules[]` / `rateLimitRules[]`（作为网关配置随 ConfigSnapshot 下发；规则带 `quotaRuleId`/`rateLimitRuleId` 与 status）；路由/供应商级规则可在快照字段扩展；全局默认（如系统默认 RPM/TPM/并发）由框架 Settings（`nexmux.service`）或部署配置提供。
- 所有判定在**请求开始时读取当次快照**；规则变更触发快照重建，Runtime 检测到 `snapshotHash` 变化后原子切换；在途请求使用旧快照规则（一致性边界清晰）。

## 3. 组件与实现映射

| 能力 | 库/模块 | 实现位置 | 说明 |
| --- | --- | --- | --- |
| 熔断器 | Cockatiel `CircuitBreakerPolicy` | `nm-runtime/src/policy/circuit-breaker.ts` | 按 target（provider / provider+providerModel / credential）缓存策略实例；状态机 CLOSED/OPEN/HALF_OPEN；指标/日志记录状态 |
| 重试 | Cockatiel `RetryPolicy` | `policy/retry.ts` | 与错误分类/退避/最大次数/预算结合；不重试不可重试错误；支持 AbortSignal |
| 超时 | Cockatiel `TimeoutPolicy` + Undici 超时 | `policy/timeout.ts` / `provider/upstream-client.ts` | 连接/headers/body/idle 超时 + 首 token 超时（自建计时或 policy） |
| 并发隔离 | P-Queue（默认唯一并发/排队实现） | `policy/concurrency-queue.ts` | 按 provider/route/credential 限制在途与排队；不再额外叠 Bulkhead，减少重复限制 |
| 回退 | Cockatiel `FallbackPolicy`（可选） | `policy/` | 回退下一候选/错误映射；不做缓存假响应 |
| 队列 | P-Queue | `policy/concurrency-queue.ts` | 按 provider/credential/route/global 分组队列；并发上限、最大等待队列、优先级（如按请求/用户/交互）与超时拒绝 |
| 限流/配额 | `nm-core` 计数仓储 + 进程内 `RateLimiterMemory`（单实例） | `policy/rate-limit.ts` / `policy/quota.ts` | 单实例：`rate-limiter-flexible` `RateLimiterMemory` 进程内窗口计数器；多实例：数据库 `nm_limit_counter` 原子计数（条件 UPSERT/更新，不依赖 Redis 与进程内 limiter）；TPM/配额使用 points 消耗；窗口键含规则+维度+窗口起点 |
| 上游连接/超时 | Undici `Agent`/`Pool` | `provider/upstream-client.ts` | keep-alive、连接数、headersTimeout/bodyTimeout、AbortSignal；网络诊断指标 |
| 定时恢复/清理 | Croner | `jobs/*` | 熔断半开探测（或由请求触发）、配额窗口状态同步、清理过期备用键、健康探测 |
| 观测 | prom-client + HdrHistogramJS + Pino | `telemetry/*` | 拒单/重试/熔断/队列/配额指标；日志不记录 key/正文 |

## 4. 熔断器设计（Cockatiel）

### 4.1 粒度与目标

- 目标键（`targetKey`）：
  - `provider:<providerId>`：供应商整体故障（连接失败/多次 5xx/超时集中）；
  - `providerModel:<providerModelId>`：特定供应商模型实例（候选）故障；
  - `credential:<credentialId>`：凭证限流/失效/封禁（可与 provider 并行）。
- 默认以 **provider+providerModel 候选** 为主熔断目标（Failover 需要跳过坏候选），并维护 provider 级聚合熔断（可选配置）；凭证级故障（401/403/429 频繁）单独降权/熔断。
- 每个目标对应一个 Cockatiel `CircuitBreakerPolicy`（或自建轻量状态机包装 Cockatiel），策略实例缓存于进程内 `Map<targetKey, Policy>`；max size 保护（LRU/按配置清理）避免无限增长。

### 4.2 状态机与阈值

```text
CLOSED ──(滑动窗口内失败次数≥minSamples 且失败率≥threshold)──▶ OPEN
OPEN ──(openDuration 到期 / 探测成功条件)──▶ HALF_OPEN
HALF_OPEN ──(探测成功 N 次)──▶ CLOSED
HALF_OPEN ──(探测失败 / 超时)──▶ OPEN（退避/冷却时间递增）
```

- 默认建议（可在系统设置/配置中调整）：
  - 统计窗口：60s 滑动窗口（Cockatiel 内部使用滑动窗口采样或自定义计数）；
  - 最小样本数：`volumeThreshold = 10`（请求少时不因个别失败误熔断）；
  - 失败率阈值：`errorThresholdPercentage = 50%`（网络错误/超时/5xx/429 计入，4xx 参数错误不计入）；
  - 打开时长：`openDuration = 30s`（可按连续失败/指数退避到最大 5~10 分钟，需给出上限）；
  - HALF_OPEN 探测：允许 1 个（或低并发）探测请求；成功则关闭并清零计数，失败则重新打开（退避时长加倍，上限配置）。
- Cockatiel 默认 `halfOpenAfter` 与自定义退避：使用 `CircuitBreakerPolicy` 构造参数（半开策略、滑动计数）实现；若需更复杂滑动窗口/退避，可在 policy 外层维护状态并让 Cockatiel 执行保护，测试以确定行为。
- 失败分类：
  - 计入失败：连接错误（ECONNRESET/ETIMEDOUT/ENOTFOUND/SocketError）、上游超时、上游 5xx、429（上游限流过载，可计入但单独冷却策略）、读取流中断（非客户端断开）；
  - 不计入：客户端请求错误 400/413/422（不重试）、客户端主动取消（Cancelled）、鉴权 401/403（标记凭证无效/切换凭证，但可计入凭证级健康，不计入 provider 熔断）、计费/内部错误。
- 与路由/候选关系：候选过滤阶段查询熔断状态；OPEN 的目标直接跳过（写决策轨迹原因 `circuit_open`）；若所有候选 OPEN/不可用，返回 `NMX_NO_AVAILABLE_MEMBER`/503（或按策略对主候选做半开探测，按配置）。熔断打开时可触发健康探测/Croner 半开或由下一请求触发（需限制探测并发）。
- 多实例：熔断状态默认**每实例本地**（故障隔离快，无跨实例一致性要求）；指标/告警聚合观察整体；不引入 Redis/共享状态，实例间策略差异短暂存在可接受，文档明确。
- 状态变更观察：每次 CLOSED→OPEN/HALF_OPEN/CLOSED 记录 `nexmux_circuit_breaker_transitions_total` 指标、warn 日志（target/原因/失败率）、可选审计/告警事件；状态暴露 Gauge。

### 4.3 半开探测与恢复

- 探测请求：仅允许 1 个在途、短超时；成功判定为收到有效 HTTP 状态（2xx/合法业务响应）或首个有效 token（流式请求以响应头/首 token 成功作为 provider 恢复信号；长流后续失败按正常失败计数处理，不追回已关闭的熔断判定）；
- 连续 N 次（默认 1~2）成功关闭；探测失败重新 OPEN 并增加退避时长；
- 管理员可通过触发供应商/模型健康测试（手动连接测试）或等待半开恢复；重置熔断状态可提供内部运维接口（受控/审计，可选）。

## 5. 重试与超时（Cockatiel + Undici）

### 5.1 超时层次

| 超时 | 默认/来源 | 说明 |
| --- | --- | --- |
| 客户端总请求超时 | 部署/路由配置（可按网关） | 从接收到响应/流结束的上限；到期取消上游、返回/中断流 |
| 上游连接超时 | 框架 Settings `nexmux.service.upstreamConnectTimeoutMs`（默认≥1000ms）+ Provider 覆盖 | Undici `connectTimeout`；失败计入熔断 |
| 上游响应 headers 超时 | `defaultRequestTimeoutMs` 或 Provider 配置 | 等待响应头 |
| 上游首 token 超时 | 路由/Provider 高级参数“首字超时” | 流式首个有效 token（非心跳）等待上限；超时切换下一候选（首 token 前） |
| 上游 body/流空闲超时 | Undici `bodyTimeout`/自定义 idle | 流式无数据空闲过久中断；与总时长区分 |
| 重试/总预算 | 路由/全局 | 所有尝试累计不超过请求总超时预算；不再重试时返回最后错误 |

- 超时使用 Cockatiel `TimeoutPolicy`（包裹单次尝试）与 Undici 原生超时组合；确保超时触发 AbortController 取消上游流、释放连接/并发名额，错误映射为超时类（可重试/熔断计数）。
- 流式首 token 后不应用“首 token 超时”重试；仅保留总时长/空闲超时错误事件。

### 5.2 重试策略

- 重试对象：可重试错误（连接错误、503/502/504、429 遵守 `Retry-After`（上限如 30s，超过不等待直接切换/失败）、上游超时且未发送响应数据）。不可重试：400/401/403/404/413/422、客户端取消、策略拒绝的请求。
- 次数与退避：默认最多 `maxAttempts`（如 3 次上游尝试：含首次），指数退避 `baseDelay=200ms` × 2^(n-1) + jitter（±25%），上限如 2s；Cockatiel `RetryPolicy.handleAll()` 或按错误谓词；重试需与 Failover 协调（见 09：同一候选/下一候选策略可配置，默认 5xx/超时切换下一候选，429 可先同候选退避一次再切换）。
- 预算：重试总耗时不超过请求超时预算；AbortSignal 取消时终止退避（不继续）。
- 重试记录：每次尝试写入 `nm_request_log.trace_json.attempts[]`（请求结束时统一落库）、指标 `nexmux_gateway_attempts_total`/`nexmux_retry_total`；错误分类用于熔断计数。
- 幂等说明：LLM POST 非幂等，仅在未收到任何上游响应/未向客户端发送内容前的连接失败/5xx/429 重试；请求体可能产生多次上游调用，需在日志/计费体现 attempts；不对已成功输出内容的流重试。

## 6. 限流与配额设计（单实例 rate-limiter-flexible；多实例数据库 nm_limit_counter）

### 6.1 客户端限流（RPM / TPM / 并发）

| 类型 | 规则字段 | 判定 | 消耗/回补 |
| --- | --- | --- | --- |
| RPM（每分钟请求数） | `limit_type=RPM`, `limit_value`, `burst` | 单实例 `RateLimiterMemory.consume(1)`（`duration=60`，可配置滚动/固定窗口）；多实例按 `counter_key` 对 `nm_limit_counter` 做原子条件 UPSERT（`used + delta <= limit`），窗口按分钟/配置周期 | `burst` 仅单实例内存 limiter 使用；多实例以数据库计数与窗口为准，不依赖进程内 limiter；多实例不做跨请求精确突发，部署可设置窗口容量/告警 |
| TPM（每分钟 Token） | `limit_type=TPM`, `limit_value` | 请求前按估算输入+max_tokens（或估算输出）预扣 points；响应后按实际 usage 差量调整（多退少补/追加）；单实例用 `RateLimiterMemory`，多实例用 `nm_limit_counter` 原子调整 | 估算误差处理：若实际超限，下一次请求受限/记超限；流式最终 usage 补记；无法获取 usage 用估算 |
| 并发 | `limit_type=CONCURRENCY`, `limit_value` | 请求开始 `acquire`，结束/取消/错误 `release`；配合 P-Queue/Bulkhead | 并发槽位必须有 finally 释放；泄漏检测（超时释放/指标） |

- 规则可多条（RPM+TPM+并发同时生效）；按 client 聚合所有 AppKey；作用范围 `scope`（CLIENT/ROUTE/MODEL）决定计数桶维度（`MODEL` 按 `model_family` 聚合；均含 clientId 作为主键的一部分：`rl:{ruleId}:{clientId}[:route/modelFamily]`）。
- 限流响应：HTTP 429，OpenAI 兼容 `rate_limit_error`，错误码 `NMX_RATE_LIMITED`；返回 `Retry-After`（根据剩余窗口/手册计算，最小 1s）与 `X-RateLimit-Limit/Remaining/Reset`（如适用）；记录 `nexmux_rate_limit_rejections_total` + 日志（不记 key 明文）。

### 6.2 配额规则（总配额 / 周期配额）

- 数据来源：`nm_client.config_json.quotaRules[]`（每条规则：`id/name/status`、`quotaType=TOTAL|PERIOD`、`metric`、`limitValue`、`cycle`、`cycleConfig`、`mode=SOFT|HARD`）。
- 计量维度：`TOTAL_TOKEN` 统一等于 `input_tokens + output_tokens`（与 06 文档 Token 口径一致；`cache_read_tokens`/`cache_write_tokens` 单列不重复计入）、`REQUEST`（每次请求 1 次，无论成功/失败）、`INPUT_TOKEN`、`OUTPUT_TOKEN` 等；单位与 `nm_request_log` 字段一一对应；Decimal.js 处理小数/大数（token 用 BigInt/整数）。
- 窗口：
  - TOTAL：客户生命周期累计（从初始化起）；可由管理员重置（操作审计）；
  - PERIOD：按 `cycle`（日/周/月/自定义自然周期，含时区按框架 Settings `nexmux.service.timezone` 或显式配置）计算窗口 [start,end)；窗口标识用于 key/快照。每月 1 日 00:00 重置等规则在 `cycleConfig` 定义。
- 执行流程：
  1. 请求前（鉴权/路由后）快读配额状态（单实例读内存缓存；多实例读/缓存 `nm_limit_counter`）：若已用 ≥ limit 且 HARD 拒绝（HTTP 429 + `NMX_QUOTA_EXCEEDED`；页面/日志标注配额超限）；SOFT 仅记录告警事件并放行；
  2. 请求结束后按实际 usage 累加已用量（token/请求数）；对 HARD 若允许并发超额（在途请求未结算）需在请求前预留估算/或在并发控制下接受少量超限；要求严格不超限时可预扣估算输入+输出 token max，结束后按实际差量调整（需综合 TPM/配额一致策略）；
  3. 周期滚动：新窗口自动从 0 开始；单实例窗口计数用进程内内存（重启丢失，可由 `nm_request_log` 重建近似）；多实例共享计数写 `nm_limit_counter`（`counter_key` 含规则+维度+窗口起点，`expires_at` 到期由清理任务删除）；历史用量/对账从 `nm_request_log`/`nm_metric_aggregate` 重算；Croner 定期从日志重算核对/重建计数；
  4. 禁用/删除规则后不再参与新请求判定；在途请求按开始快照规则结算。
- 多实例一致性：共享限流/配额状态存于数据库 `nm_limit_counter`，以单条原子条件 UPSERT（如 `used = used + delta WHERE used + delta <= limit` 或事务/行锁）实现并发安全；不引入 Redis 等外部中间件。数据库不可用时：单机/本地内存限流可继续兜底（按配置 fail-open/fail-closed）并记录降级指标；数据库恢复后按窗口重建/对账；SQLite 仅支持本地 dev 单进程部署，多实例/生产必须使用共享数据库（MySQL 或 PostgreSQL）。
- 幂等：同一请求 ID 的 usage 只结算一次（结算键 requestId）；重复事件去重；窗口边界/时区以 UTC 存储、按配置时区计算业务周期。
- 与成本/预算：配额当前基于 token/请求计量；预算（金额）可作为后续扩展（`nm_request_log` 成本标量/`cost_json` 聚合 + 规则），本设计预留接口。

### 6.3 限流/配额存储键与参数

- Key 命名隔离：单实例内存 key 与多实例 DB `nm_limit_counter.counter_key` 均采用 `{ruleId}:{dimension}:{value}:{windowStart}`（RPM/TPM/配额）或 `conc:{scope}:{id}`（并发用内存/进程控制）；DB 行带 `expires_at` 到期清理，不长期保存。
- 配置缓存：规则快照随 ConfigSnapshot 下发（`serviceSettings`/`clients.rules`），运行时按规则 id 懒创建/查计数器，`snapshotHash` 变更时清理/重建（或 key/行含 snapshotHash 便于隔离/清理）；单实例内存计数按快照刷新清理。
- 数据库故障降级（多实例）：捕获 DB 计数错误，切换进程内本地限流兜底（按配置 fail-open/fail-closed）并记录指标/日志告警；设置查询/更新超时，不因 DB 抖动无限阻塞请求；恢复后按窗口重建计数；单实例无共享 DB 计数依赖。
- 测试：固定时间/假时钟测试窗口重置、边界（正好 limit）、突发、多实例共享（数据库并发原子计数/SQLite 单实例模拟）、TPM 估算差量、并发释放、DB 计数故障降级。

## 7. 并发隔离与队列（P-Queue；不叠加 Bulkhead）

- **并发上限**：
  - 全局在途（可配置）与按 provider/credential/route 的在途上限；
  - 路由高级配置：`同时请求数`（并发限制）、`被限流时`、`成员请求数已满`、`成员全都忙` 等行为选项映射为：拒绝/排队/切换候选策略（产品编辑器字段见 02 文档 `nm_route.config_json`）；默认：等待可配置超时或直接返回 `NMX_QUEUE_FULL`/503。
- **P-Queue 使用**：
  - 每 provider（+credential）一个 `PQueue({ concurrency, timeout, throwOnTimeout })`，或统一队列加分组并发控制（P-Queue 支持并发/优先级/abort；分组用每 key 队列 + 全局计数/Bulkhead）；队列长度上限（`maxQueue`）防内存膨胀；等待超时（`queueTimeoutMs`）超时返回 429/503；
  - 优先级：交互式请求优先于批处理/调试（可按 client 等级/请求标记，默认同级 FIFO）；不在队列中无限等待；客户端取消从队列移除（AbortSignal）。
  - 队列大小/等待时间/拒绝指标 `nexmux_queue_depth`/`nexmux_queue_rejected_total`；队列不宜过大（内存/尾延迟）。
- 与 Cockatiel Bulkhead 的分工：选择 P-Queue 做等待队列/优先级（带队列长度与超时），Cockatiel 负责熔断/超时/重试/回退；避免同时使用两套并发限制导致难以推理（默认使用 P-Queue 执行并发/排队；如需 Bulkhead 用于隔离不排队的快速拒绝，可在 provider 层加轻量信号量，文档明确）。
- 超时/取消：队列等待计入请求总预算；超时/取消释放队列项与并发计数；进程关闭时拒绝新请求并等待在途（优雅关闭上限）。

## 8. 规则优先级与配置解析

- 优先级：客户端显式规则 > 部署默认规则 > 全局默认保底；多条规则同时校验，任一 HARD 拒绝即拒；错误响应包含被触发的规则类型/名称（不泄露内部阈值细节给不可信客户端？可返回 `Retry-After`/限额头，错误信息不暴露其他客户数据）。
- 配置来源与版本：`nm_client.config_json` 的 `quotaRules[]`/`rateLimitRules[]` 及全局默认随 ConfigSnapshot 发布；控制台编辑实时校验数值范围（limit>0、cycle 合法、metric 枚举等），网关配置保存后新请求生效；在途请求继续旧规则结算（计费/配额消耗写入时关联快照规则 id/版本，避免规则变更导致结算丢失）。
- 规则变更审计：保存/启停/删除配额限流规则通过 Comlino Audit 记录（资源类型 Client，动作含规则变更）并触发配置快照刷新。
- 规则与服务设置的超时/重试/熔断参数：默认值集中定义（如 `nm-core` 常量/配置 schema），可按 Provider/Route/框架 Settings（nexmux.service.*）覆盖；优先级明确（Route > Provider > 全局默认 > 内置兜底）。

## 9. 可观测与告警

- 指标（见 06）：`nexmux_rate_limit_rejections_total`、`nexmux_quota_exceeded_total`（可加）、`nexmux_circuit_breaker_state`、`nexmux_circuit_breaker_transitions_total`、`nexmux_queue_depth`、`nexmux_queue_rejected_total`、`nexmux_retry_total`、`nexmux_gateway_failover_total`、限额计数降级计数（如 `nexmux_limit_counter_fallback_total`）。
- 日志：拒绝/熔断切换/降级为 warn（结构化字段规则类型、clientId、route、provider、retry 原因，不含敏感数据）；不记录每个被限流请求的完整 body。
- 告警：熔断打开持续、拒单率突增、队列深度/等待 P95 升高、限额计数降级、配额使用率 >80/95%（SOFT/HARD）、上游 429 激增。
- 决策/日志关联：限流/熔断拒绝写入 nm_request_log（若已鉴权/可记录）或访问日志摘要；错误码 `NMX_RATE_LIMITED`/`NMX_QUOTA_EXCEEDED`/`NMX_QUEUE_FULL`/`NMX_NO_AVAILABLE_MEMBER` 进入错误统计。

## 10. 测试与演练

- 单元：Cockatiel 策略参数/状态机（CLOSED→OPEN→HALF_OPEN→CLOSED/OPEN）、失败分类、重试退避/预算/取消、超时层次、限流窗口/突发/多规则、配额 HARD/SOFT/周期滚动/时区、并发 acquire/release 无泄漏、队列上限/优先级/取消。
- 集成：Mock 上游故障注入（超时/503/429/断流）→ 熔断打开/半开恢复/候选切换/错误映射；数据库 `nm_limit_counter` 并发原子计数/多实例限流一致性（SQLite 单实例本地测试 + MySQL/PostgreSQL live 并发测试，未跑标注 skipped/unverified）；DB 计数故障降级与恢复；流式首 token 前/后失败行为；客户端取消释放资源。
- 性能/压测：高并发下的队列深度/尾延迟/内存；限流计数开销（单实例内存 / 多实例数据库计数延迟）；熔断状态读取开销；观测指标基数。
- 演练：上游全故障、慢上游（队列/熔断）、数据库计数不可用降级、配置规则错误（非法值被校验拒绝）、多实例策略刷新。

## 11. 阶段落地

| 阶段 | 熔断/限流实现 |
| --- | --- |
| 第一阶段（当前） | Mock 页面支持配额/限流规则配置与展示（网关新建/编辑/详情），无实时策略引擎 |
| 第二阶段 | `nm-runtime` 引入 Cockatiel（超时/熔断/重试基础）与 P-Queue 并发队列；Undici 连接池/超时；基础客户端限流（RPM）与并发；限流/熔断拒绝错误映射与指标 |
| 第三阶段 | TPM/周期配额/窗口计数（单实例内存；多实例 `nm_limit_counter` 数据库共享）、多规则优先级、熔断半开探测/退避、路由/供应商级策略、降级与告警、测试/压测 |
| 第四阶段 | 插件扩展策略/限流维度、配额预算（金额）扩展、策略诊断页面、前后端配置校验完善 |
| 第五阶段 | 多实例共享计数一致性/性能调优（数据库索引/批量/降级策略）、故障演练、容量与性能调优、安全策略审计 |

## 12. 关联文档

- [整体架构](./01-overall-architecture.md) · [接口设计](./04-api-and-interface-design.md) · [数据模型](./02-data-model-and-entity-design.md) · [扩展与插件](./05-extension-and-plugin-system.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [安全与权限](./10-security-and-permissions.md) · [监控体系](./06-monitoring-design.md) · [开发规范](./12-development-standards.md)
