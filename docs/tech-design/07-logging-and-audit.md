# 07 日志与审计体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段调用日志/登录日志/访问日志页面数据由 MockStore 模拟） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [监控体系](./06-monitoring-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md) · [安全与权限](./10-security-and-permissions.md) |

## 1. 目标与职责边界

### 1.1 职责划分

| 能力 | 责任方 | 说明 |
| --- | --- | --- |
| 登录日志 | **Comlino 基础框架** | 登录成功/失败/锁定/改密等由框架 Identity/LoginAudit 记录、存储、查询与页面展示；Nexmux 不建表、不写日志接口、不重复定义 |
| 操作审计（访问日志） | **Comlino 基础框架** | 管理操作记录、变更前后/差异/上下文、查询与详情页面由框架 Audit 能力提供；Nexmux 只通过框架审计钩子/API 提交业务动作事件（resource/action/before/after/context） |
| 用户 / 角色 / 权限 | **Comlino 基础框架** | 账号、角色、授权、资源目录、绑定等由 IAM 提供；Nexmux 仅声明资源码与受保护页面/端点，不建用户/角色/权限表与接口 |
| 应用运行日志 | Nexmux（使用 Pino） | Console/Runtime 的启动、错误、诊断、HTTP 访问日志 → stdout JSON → 日志采集平台 |
| 模型调用日志 | Nexmux | `nm_request_log`（标量 + trace/cost/meta JSON + `detail_ref_json`）记录来源记录、用量、费用、摘要与路由决策/尝试；`logContentPolicy=FULL` 时正文明细写入 Runtime 本地明细日志文件（不落 MySQL），页面「调用日志/成本明细/路由监控」消费 |
| 监控指标/Trace | Nexmux（使用 prom-client / HdrHistogramJS / OTel API） | 见 [监控体系设计](./06-monitoring-design.md) |

> 结论：**不设计、不实现** `login_log`、`audit_operation`/审计操作表、`user`/`role`/`grant`/`binding` 等实体、表、端点与页面后端逻辑。第一章原阶段 mock 的 `/api/d/iam-*`、`audit-*`、`users` 等接口属于页面原型，目标实现替换为 Comlino 框架能力（见 [02 数据模型](./02-data-model-and-entity-design.md) 与 [04 接口设计](./04-api-and-interface-design.md)）。

### 1.2 日志类别总览

| 类别 | 载体/存储 | 生产者 | 查询/消费 |
| --- | --- | --- | --- |
| 应用运行日志 | Pino JSON stdout → 日志采集器（Loki/ELK/云日志等，部署选型） | `nm-console`、`nm-runtime`、`apps/*` | 运维日志平台、排障 |
| HTTP 访问日志 | Pino 子 logger（或框架访问日志）→ stdout | Fastify/Comlino HTTP 层 | 运维日志平台、请求追踪 |
| 模型调用日志 | 业务表 `nm_request_log`（摘要/成本/引用）+ Runtime 本地明细日志文件（FULL 时，非权威可清理） | `nm-runtime` 采集器 / 本地明细 Writer / `nm-core` 服务 | 控制台观测页、成本明细、路由监控；详情按需从本地明细文件拉取 |
| 登录日志 / 操作审计 | Comlino 框架存储/API | Comlino IAM / Audit | 框架自带页面/API（产品「系统 → 登录日志/访问日志」复用） |

## 2. Pino 应用日志规范

### 2.1 实例与输出

- 每个进程（Console/Gateway；当前过渡期含 apps/shell）创建根 logger：`pino({ level, base, timestamp: pino.stdTimeFunctions.isoTime, redact, serializers })`；模块用 `logger.child({ component, feature })`。
- 生产输出 `stdout` 单行 JSON，由容器/日志采集器收集转发；本地开发可接 `pino-pretty`（仅开发）。
- 禁止在应用内自行写文件轮转；日志平台保留周期按运维策略（应用运行日志与业务调用日志分离）。
- 敏感字段 redact 清单（路径前缀覆盖）：
  - `req.headers.authorization`、`req.headers.cookie`、`req.headers["x-api-key"]`、`res.headers["set-cookie"]`
  - `password`、`secret`、`apiKey`、`api_key`、`credential`、`temporaryPassword`
  - `prompt`、`promptMessages`、`response`、`responseContent`、`messages`、`body`（日志不记录正文；仅记录大小/模型/stream 等元数据）
  - 注意模型用量字段命名避免误伤（如 `usage.inputTokens` 不受 `token` 规则误删；redact 路径精确到敏感键，不用宽泛通配 `*token*`）。
- 阶段 3E-1 已在 `apps/console` 与 `apps/gateway` 的 dev/prod 配置 `logging.redact` 追加 Nexmux 专用脱敏路径：`api_key`、`secretCipher`、`secretCipherJson`、`secretEnvelope`、`pendingAuth`、`client_secret`、`access_token`、`refresh_token`、`passwordHash`、`headers["x-api-key"]`、`req.headers["x-api-key"]`、`req.headers["x-comlino-csrf"]`、`res.headers["set-cookie"]` 及嵌套通配路径；框架 `LoggingService` 强制合并 mandatory redact 清单，配置只能追加不能关闭。
- W3C Trace Context：`nm-runtime/telemetry/trace-context.ts` 解析入站 `traceparent`（version 00、非零 128-bit traceId / 64-bit spanId、sampled flag），无效或缺失时生成兼容上下文；网关每次请求为上游生成新 span 的 `traceparent` 请求头，`nm_request_log.trace_id` 记录 32 位 traceId 并在 `trace_json.traceContext` 记录 spanId/parentSpanId/sampled。

### 2.2 字段约定

| 字段 | 说明 |
| --- | --- |
| `level` / `time` / `msg` | Pino 标准 |
| `service`（`nexmux-console`/`nexmux-gateway`）、`version`、`env`、`component`、`feature` | 定位 |
| `requestId`、`traceId`、`spanId` | 关联（W3C Trace Context） |
| `method`、`nm_route`（模板，不含动态 id/查询值）、`statusCode`、`durationMs` | HTTP 摘要 |
| `feature`、`action`、`resourceType`、`resourceId` | 业务操作摘要（审计由框架记录，业务日志仅辅助排障，不复制审计全文） |
| `errorCode`、`errorType`、`errorMessage`（脱敏） | 错误摘要；堆栈只在 error 且确保无敏感数据 |
| `clientId`、`appKeyId`（非 Secret）、`routeCode`、`modelFamily`、`providerCode`、`providerModelId` | 调用上下文 |
| `snapshotHash` | 本次请求使用的配置快照 hash（与快照刷新/诊断关联；不设全局修订号） |

### 2.3 日志级别与规则

- `error`：启动失败、快照构建失败、采集写入失败重试耗尽、DB 不可用、配置/关键依赖异常；附脱敏 error 对象。
- `warn`：限流/配额拒绝、熔断开关、重试、降级（共享计数降级、Observer 丢弃）、配置刷新失败保留旧快照、健康探测失败。
- `info`：启动/关闭、配置发布/快照加载、关键业务摘要（业务写操作的完整审计由框架 Audit 记录，这里仅必要摘要并带 `resourceType/resourceId` 便于关联）。
- `debug`：排障细节（候选/规则匹配/hook 诊断）；生产默认关闭或按模块采样；禁止打正文/密钥。
- 高频路径：每个 `/v1` 请求最多 1 条访问摘要（可采样）+ 错误时 1 条 error；禁止逐 SSE chunk 打日志（可计数/debug 采样）。

### 2.4 HTTP 访问日志

- Console `/api/d/**` 与 Gateway `/v1/**`：记录方法、路由模板、状态码、耗时、requestId/traceId、clientId/appKeyId（若有）；不记录查询串敏感值/请求体/响应体。
- `/healthz`、`/readyz`、`/metrics` 与静态资源降级为 debug/采样，减少噪声。
- 失败请求附 `errorCode/errorType`（脱敏），流式请求记录是否流中断/ttft/chunk 数（可选）。

## 3. 模型调用日志（请求日志）

对应产品「观测 → 调用日志」列表/详情侧滑层（Tabs：概览 / 消息内容 / 用量与计费 / 成本明细 / 网关用量 / 路由追踪 / 错误）与「成本明细」。

### 3.1 数据模型（单表 + JSON 分组）

见 [02 数据模型 §4.5 `nm_request_log` / `detail_ref_json`](./02-data-model-and-entity-design.md)：

- `nm_request_log` 主表一行一请求，保留高频筛选/聚合标量列（client/route/`model_family`/`provider_model_id`/provider/status/http_status/error_code/latency/ttft/attempts/failover/token/cost/billed/priced/时间/session/agent/project）与 JSON 快照：
  - `subject_json`：主体/路由/模型/供应商展示快照；
  - `usage_json`：用量来源与扩展（`usageSource`、cache 明细等）；
  - `cost_json`：成本方案与售价方案的 code/version、档位、时段倍率、`pricingSnapshot`、公式版本、成本/计费/毛利等（替代独立 `billing_record`）；
  - `trace_json`：`attempts[]`（每次上游尝试）与 `decision`（策略/规则/步骤/候选/fallbackChain/摘要）（替代独立 `request_attempt` / `route_decision`）；
  - `meta_json`：小型扩展摘要（不含正文/密钥）；
  - `detail_ref_json`：明细日志来源引用（仅 `FULL`）：`storage`(`LOCAL_FILE`)/`nodeId`/`file`/`locator`/`size`/`sha256`/`expiresAt`/`status`，不含正文。
- **明细正文不落库**：Prompt/Response 仅 `logContentPolicy=FULL` 时写入 Runtime 本地明细日志文件（默认 `<runtimeDataDir>/request-details/YYYY-MM-DD/<instanceId>/<hour>-<seq>.jsonl.gz`）；不再保留 `nm_request_payload` 表。数据库继续保留来源记录、摘要、成本与聚合信息；本地文件过期/节点丢失后 `nm_request_log` 记录仍在，详情返回明细已过期/不可用。

### 3.2 写入链路

```
请求完成（成功/失败/取消/流中断）
  → RequestContext 组装 RequestLogRecord（含 trace/cost/usage/subject JSON）与（FULL 时）DetailLogEvent
  → Observer 有界队列 → 写库 Writer 批量写入 nm_request_log（request_id 幂等 upsert，含 detail_ref_json）
  → 若 FULL 策略 → 本地明细 Writer 写 Runtime 本地明细日志文件（JSONL/压缩，按天/实例分区），
                   成功引用写入 detail_ref_json（storage=LOCAL_FILE/nodeId/file/size/sha256/expiresAt）
  → 同时：Runtime 内存 `LiveTelemetry`（MEMORY_FIRST 优先）、Prometheus 指标、Pino 摘要；Console 实时监控按 `liveMonitorMode` 优先读 Runtime 内存快照，不可用/无数据或 `DATABASE_ONLY` 时查询 `nm_request_log` 最近窗口聚合（不使用 Redis）
```

- 写入不阻塞客户端响应（见 [08 数据采集与聚合](./08-data-collection-and-aggregation.md)）；Writer 失败重试并记录指标/告警；`request_id` 唯一键保证重放幂等；本地明细写失败只影响明细可用性，不影响 `nm_request_log` 摘要/计费记录。
- 流式请求在结束/中断时写入：已产生的 usage 优先上游最终 usage，否则估算并标 `usageSource=ESTIMATED`；明细文件仅存聚合后的最终响应（partial 标记），不逐 SSE chunk 写文件。

### 3.3 调用日志详情数据映射

| 详情 Tab | 数据来源 |
| --- | --- |
| 概览 | `nm_request_log` 标量 + `subject_json` + `trace_json.decision`（端到端延迟、Token、计费/成本、留存到期、基本信息） |
| 消息内容 | Runtime 本地明细日志文件（仅 `FULL` 且未到期；通过 `detail_ref_json` 的 nodeId/file/locator 按需拉取：同进程直读本地文件，Console/Gateway 分离时走内部接口 `GET /api/internal/request-details/:requestId`（`internal` 访问、短超时、按 nodeId 定向）；`METADATA_ONLY` 返回未留存、过期/节点不可用返回明细已过期/不可用说明） |
| 用量与计费 | `nm_request_log` 用量标量 + `usage_json` + `cost_json`（成本/售价方案 code+version、成本/计费/毛利、定价快照） |
| 成本明细 | `nm_request_log.cost_json`（pricingSnapshot、档位、时段倍率、公式、分项计算） |
| 网关用量 | `nm_request_log` 按 client/appKey 的摘要/聚合 |
| 路由追踪 | `trace_json.decision`（steps/候选/规则/fallback）+ `trace_json.attempts[]` |
| 错误 | `nm_request_log.error_code/error_type/error_message`（若在 meta/标量）+ `trace_json.attempts` 错误摘要；无错误时空态 |

### 3.4 留存策略

- 框架 Settings 键 `nexmux.service.logContentPolicy`（对应产品设置「调用日志内容留存策略」）：`METADATA_ONLY`（默认，不存正文）/ `FULL`（正文写 Runtime 本地明细日志文件，数据库只存摘要与来源引用；切换需二次确认并在框架审计中记录）。
- 框架 Settings 键 `nexmux.service.logRetentionDays`（默认 30，≥1）：Croner 任务 `retention-cleanup` 每日清理过期 `nm_request_log`（及其 JSON 内数据）与过期聚合桶；不触碰本地明细文件。详情页显示留存天数与到期时间。财务/审计要求的更长留存可按合规配置单独处理（`nm_request_log` 元数据/成本可延长）。
- 框架 Settings 键 `nexmux.service.detailLogRetentionDays`（**本地明细日志最大归档清理天数**，默认 7，范围 1~90）：由**独立定时任务 `detail-log-cleanup`** 每日低峰清理 Runtime 本地明细日志文件（按日期分区/文件名判定过期，分批、幂等、可重跑）；只删除本地明细文件，不删除 `nm_request_log` 来源记录/摘要/聚合；详情查询据 `detail_ref_json.expiresAt` 与文件存在性返回是否可用。
- 清理任务分批 + 指标/日志记录；大表按时间分区/归档（见 02/08）；本地明细由各 Gateway 节点各自清理自有目录。

### 3.5 脱敏与权限

- 本地明细日志展示受资源码/字段策略控制；默认对 Prompt/Response 按隐私规则脱敏展示（页面文案“敏感数据脱敏显示”）；涉及完整正文查看（读取本地明细文件）应使用高权限资源/字段策略并记录访问审计（通过框架审计）；本地明细文件本身也需脱敏、文件权限与加密/磁盘安全保护，过期后物理删除。
- 日志/详情永不返回 Provider API Key、AppKey Secret、password；错误消息脱敏（去除上游 URL/凭据）；`trace_json` 不含密钥/正文。
- 日志保留/清理/正文策略修改是安全敏感操作，通过框架审计记录。

## 4. 登录日志与操作审计（复用 Comlino）

### 4.1 登录日志

- 完全复用 Comlino Admin 身份登录日志能力：登录成功/失败/锁定/改密等由框架记录与查询；Nexmux 登录页/会话使用框架认证，不写自己的 `login_log` 表/接口。
- 产品「系统 → 登录日志」页面仅作为框架登录日志查询入口（或直接由框架页面提供）；筛选/分页/时间展示字段以框架契约为准。
- 如框架登录事件需要扩展业务字段，优先使用框架扩展点/自定义 metadata，不新建表。

### 4.2 操作审计（访问日志）

- 所有 Nexmux 管理写操作（Provider/ProviderModel/ModelCatalog 无写入/PriceBook/Route/Client/AppKey/设置/外观/配置发布/回滚/插件配置等）调用 Comlino Audit 能力记录：
  - 操作者（框架 principal）、动作（如 `nexmux.route.publish` / `nexmux.provider.update`）、资源类型/资源 id、结果码/成功标志、请求方法/路径、requestId、IP/UA；
  - **变更前后/差异/上下文**：由业务端点/服务构造脱敏后的 `before/after`（或审计字段策略）提交给框架审计，框架负责存储、查询与展示；
  - 敏感字段（密钥、密码、Token、临时密码）在提交审计前脱敏（`***`）或不记录；不把 Prompt/Response 正文/密钥写入审计。
- 业务写操作与框架审计一致性：优先随业务事务/框架审计管线保证“未审计不生效”（按 Comlino Audit 的集成方式）；审计事件按 `eventId` 幂等；关键操作审计失败 fail closed（业务回滚或可靠补偿并告警）。
- 产品「系统 → 访问日志」页面与详情（基本信息、变更前/后、差异对比、上下文）使用框架 Audit API/页面；Nexmux 不建 `audit_operation` 表、不写审计表/详情接口。
- 资源码与动作命名与框架审计资源映射：审计记录中的资源/动作应与 `resource-catalog.yaml` 资源码及端点权限一致（便于筛选与合规）。

## 5. 日志采集、存储与检索

### 5.1 应用日志管道

- Pino JSON stdout → 节点/容器日志采集器（Fluent Bit/Vector/Promtail/Filebeat 等，按部署选择）→ Loki/ELK/云日志；不绑定特定厂商。
- 建议索引字段：`service`、`component`、`level`、`requestId`、`traceId`、`errorCode`、`routeCode`、`clientId`；按时间/服务分区；保留周期按环境/合规（运维日志通常 7~30 天）。
- 日志平台访问控制与传输加密（TLS/鉴权）；不把密钥/正文写入日志。

### 5.2 业务日志表

- `nm_request_log` 按月分区/归档，查询走索引；金额/用量聚合走 `nm_metric_aggregate`；Runtime 本地明细日志文件由独立任务 `detail-log-cleanup` 按 `detailLogRetentionDays` 清理，数据库仅保留 `detail_ref_json` 来源引用与摘要。
- 清理任务由 Croner 执行（见 08），单批限制、幂等、指标记录；归档/导出按合规策略（导出受权限与框架审计）。

## 6. 排障关联与检索

- 一次请求证据链：`requestId` → Pino 访问/错误日志 → `nm_request_log`（含 `trace_json`/`cost_json`/`usage_json`/`detail_ref_json`）→ Runtime 本地明细日志文件（若 FULL，按 `nodeId/file` 拉取）→ OTel Trace（traceId）。不再需要 join `request_attempt`/`route_decision`/`billing_record`。
- 一次管理操作：`requestId` → Pino 摘要日志 → Comlino Audit 记录/详情（访问日志页面）→ 若影响运行时配置则配置快照缓存失效/重建（`snapshotHash` 变化）。
- 成本对账：`nm_request_log` 成本标量 + `nm_metric_aggregate`；与 `nm_request_log.cost_json.pricingSnapshot` 可复核到单请求；未定价 `priced=false` 单列。
- 告警联动：采集失败/丢弃、错误日志突增、审计写入失败（框架侧）纳入监控告警。

## 7. 阶段落地

| 阶段 | 日志/审计落地 |
| --- | --- |
| 第一阶段（当前） | Mock 调用日志/成本/登录/访问日志内存数据；Pino 输出当前过渡壳 `apps/shell` 运行日志；页面形态定型 |
| 第二阶段 | 接通 Comlino IAM/Audit/LoginAudit：用户/角色/登录日志/访问日志使用框架能力，删除/绕开 mock `/api/d/iam-*` 与自建审计数据；落地 Pino+redact；`nm_request_log` 表与采集写入；`trace_json`/`cost_json`/`detail_ref_json` 与 FULL 本地明细日志写入落地 |
| 第三阶段 | 留存策略/清理任务（`retention-cleanup` + 独立 `detail-log-cleanup`）、`detailLogRetentionDays` 最大归档清理天数；调用日志详情真实数据（含按需拉取本地明细内容/成本/路由追踪）；框架审计提交 before/after/diff 脱敏；日志平台接入与保留策略 |
| 第四/五阶段 | 多实例日志/审计可靠交付、归档/导出、合规审计报表；日志/审计平台仪表与告警；容量优化 |

## 8. 关联文档

- [数据模型与数据库实体设计](./02-data-model-and-entity-design.md) · [监控体系设计](./06-monitoring-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
- [安全与权限设计](./10-security-and-permissions.md) · [接口与契约设计](./04-api-and-interface-design.md) · [开发规范](./12-development-standards.md)
