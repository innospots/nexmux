# 07 日志与审计体系设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；当前第一阶段调用日志/登录日志/访问日志由 MockStore 内存数据提供） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [监控体系](./06-monitoring-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md) · [安全与权限](./10-security-and-permissions.md) |

## 1. 目标与分类

日志体系分为五类，同一请求/操作通过 `requestId`、`traceId` 贯穿：

| 类别 | 载体/存储 | 生产者 | 查询入口 |
| --- | --- | --- | --- |
| 应用运行日志（Application/Operational Log） | Pino → stdout JSON → 日志采集器（Loki/ELK/CLS 等） | `nm-console`、`nm-runtime`、`apps/*` | 运维日志平台（Kibana/Grafana Loki 等） |
| HTTP 访问日志（Access Log） | Pino 子 logger（`component:http.access`）→ stdout；可选采样落库 | Fastify/Comlino HTTP 层 | 运维日志平台；产品侧不直接展示原始访问日志 |
| 模型调用日志（Request Log） | 业务表 `request_log` / `request_attempt` / `route_decision` / `billing_record` / `request_payload` | `nm-runtime` 采集器 / `nm-core` 服务 | 控制台「观测 → 调用日志 / 成本明细 / 路由监控」 |
| 登录日志（Login Log） | 业务表 `login_log` | Comlino/Console 身份登录服务 | 控制台「系统 → 登录日志」 |
| 操作审计（Audit Log） | 业务表 `audit_operation`（append-only） | Comlino Audit / `nm-console` 服务写操作 | 控制台「系统 → 访问日志」（详情侧滑层） |

设计原则：
- **结构化优先**：应用日志统一 Pino JSON，字段稳定可检索；禁止大量拼接字符串、多行堆栈单独打印。
- **日志与业务数据分离**：可检索的业务记录（请求/尝试/决策/计费/审计/登录）落业务表供页面查询与统计；Pino stdout 面向运维排障与日志平台，不承担账务/审计的唯一事实来源。
- **敏感信息不落日志**：密钥、Token、Authorization、Cookie、Prompt/Response 正文（除按策略留存到 `request_payload` 且脱敏/受控）不进 stdout/监控标签/审计明文。
- **有界与可降级**：请求/审计日志写入异步批量，不阻塞响应；日志平台故障不回滚业务；审计写失败需告警与补偿（不能静默丢弃关键操作审计）。

## 2. Pino 应用日志规范

### 2.1 实例与输出

- 每个进程（Console/Gateway/Shell）创建根 logger：`pino({ level, base, timestamp: pino.stdTimeFunctions.isoTime, formatters, redact, serializers })`；子模块通过 `logger.child({ component, feature })` 继承上下文。
- 输出：生产 `stdout` 单行 JSON（容器日志采集）；本地开发 `pino-pretty` 可选（仅开发依赖）；不在应用内直接写文件轮转（由容器/collector 负责）。
- 敏感字段 redact 清单（路径至少覆盖）：
  - `req.headers.authorization`、`req.headers.cookie`、`req.headers["x-api-key"]`、`res.headers["set-cookie"]`
  - `password`、`secret`、`apiKey`、`api_key`、`credential`、`temporaryPassword`、`token`（注意与模型 Token 区分：模型用量字段命名 `usage.*Tokens` 不受此影响）
  - `prompt`、`promptMessages`、`response`、`responseContent`、`messages`、`body`（对日志不记录正文；请求体摘要只记录元数据如大小/模型/stream 布尔）
- 日志字段约定：

| 字段 | 说明 |
| --- | --- |
| `level` / `time` / `msg` | Pino 标准字段 |
| `service`（`nexmux-console` / `nexmux-gateway`）、`version`、`env`、`component` | 基础定位 |
| `requestId`、`traceId`、`spanId` | 关联（无则省略） |
| `route`/`method`/`status`/`durationMs`/`statusCode` | HTTP 请求摘要（路由使用路由模板，不含查询串/敏感参数） |
| `feature`、`action`、`resourceType`、`resourceId` | 业务操作日志 |
| `errorCode`、`errorType`、`errorMessage`（脱敏） | 错误摘要；堆栈仅在 error 级别且需确保无敏感数据 |
| `clientId`/`appKeyId`（非 Secret）、`routeCode`、`modelCode`、`providerCode` | 调用诊断上下文 |
| `configRevision` | 配置快照版本（启动/刷新/不一致） |

### 2.2 日志级别与使用规则

- `error`：不可恢复/需人工介入的错误（启动失败、审计写入失败、DB 不可用、配置快照构建失败、上游凭据异常导致批量失败）；附带 error 对象（已脱敏）。
- `warn`：可恢复异常/降级（限流触发、熔断打开、重试后成功、Observer 丢弃、Redis 不可用降级、配置刷新失败保留旧快照）。
- `info`：服务启动/关闭、配置发布/快照加载、关键业务状态变化（供应商标识变更、路由发布、网关创建/启停、用户/角色/设置修改应主要写审计，info 写摘要）。
- `debug`：开发/排障细节（路由候选、规则匹配摘要、hook 执行），生产默认关闭或按模块采样；禁止 debug 记录正文/密钥。
- 高频路径控制：每个 `/v1` 请求仅记录 1 条访问摘要（info 或按采样）+ 错误时 1 条 error；不逐事件/逐 chunk 打 info 日志（可计数或在 debug 限流）。

### 2.3 HTTP 访问日志

- Console API（`/api/d/**`）与 Gateway（`/v1/**`）：Fastify 钩子记录请求方法、路由模板、状态码、耗时、clientId/appKeyId（如有）、requestId；不记录 query 中敏感值（参数名可记录，值脱敏）。
- 静态资源/健康检查（`/healthz`、`/readyz`、`/metrics`）可降级为 debug 或采样，避免日志噪声。
- 失败请求额外记录 `errorCode`/`errorType`（脱敏 message），堆栈仅在 error 且经脱敏；流式请求记录是否流式中断、ttft、chunk 数（可选）。

## 3. 模型调用日志（请求日志）体系

对应控制台「调用日志」页面与「调用日志详情」侧滑层（Tabs：概览 / 消息内容 / 用量与计费 / 成本明细 / 网关用量 / 路由追踪 / 错误）。

### 3.1 记录内容与写入链路

- 请求完成（成功/失败/取消/流中断）时，`RequestContext` 组装：
  - `RequestLogRecord`（请求主记录：调用方、路由、模型、供应商、状态、延迟、用量、成本、计费、错误摘要、session/agent 等）；
  - `RequestAttemptRecord[]`（每次上游尝试：provider/model/credentialId/状态/HTTP/耗时/上游 requestId/错误）；
  - `RouteDecisionRecord`（命中路由/版本/策略/规则/候选/切换链/步骤/结果）；
  - `BillingRecord`（定价快照、分项与总成本/计费/毛利）；
  - `RequestPayloadRecord`（仅当 `service_setting.log_content_policy = FULL`：Prompt/Response 内容，受脱敏/留存策略控制）。
- 写入：Runtime 的 Observer/Collector 将记录放入有界队列（按大小/时间批量），通过 `nm-core` 服务或 Runtime 直接写库（批量插入 + 冲突忽略/幂等 upsert `request_id`）；队列满时按优先级保留错误/审计关键记录并记录丢弃指标；写失败重试（有限次）并写 Pino error，不阻塞客户端响应。
- `request_id` 唯一键保证重试/重放幂等；流式请求在结束时（成功/异常/客户端断开）写入，先写主记录，尝试/决策/计费可同事务/批量提交。

### 3.2 调用日志详情的数据来源

| 详情页 Tab | 数据来源 |
| --- | --- |
| 概览 | `request_log` + `route_decision` 摘要（端到端延迟、Token、计费、成本、留存天数/到期、基本信息） |
| 消息内容 | `request_payload`（若策略=完整保存且含请求/响应；仅元数据策略时显示不可用/未留存提示） |
| 用量与计费 | `request_log` 用量字段 + `billing_record`（标准/计费/成本/毛利/定价版本） |
| 成本明细 | `billing_record`（pricing snapshot、分项、档位、倍率、公式） |
| 网关用量 | `request_log` 聚合/客户端摘要（或请求级 client 维度数据） |
| 路由追踪 | `route_decision`（steps、候选、规则、failover chain）+ `request_attempt`（每次尝试/耗时/状态） |
| 错误 | `request_log.error_code/error_type/error_message` + attempts 错误摘要 + 可能的网关错误对象；无错误时显示空状态 |

### 3.3 留存策略

- `service_setting.log_content_policy`：
  - `METADATA_ONLY`（默认）：不保存 Prompt/Response 正文；仅保存元数据与用量/状态/路由追踪；
  - `FULL`：保存正文到 `request_payload`；切换时需二次确认并写审计（提示合规风险）；页面仍按脱敏/权限控制展示。
- `service_setting.log_retention_days`（默认 30 天，≥1）：由 Croner 每日清理任务删除超过保留期的 `request_log` 关联的 `request_payload`/`request_attempt`/`route_decision`/`billing_record`（或归档到冷存储）；详情页显示 `retentionDays` 与 `retentionUntil`（如 Mock 中展示）。
- `request_payload.expires_at` 按策略计算，清理时按索引批量删除；大表按时间分区/归档（见 02/08 文档）。
- 超出留存期的详情不可查看，列表不再返回；`成本明细` 等财务相关记录可按合规要求单独延长（按表配置，文档明确口径）。

### 3.4 脱敏与权限

- 日志/详情中的 Prompt/Response 展示受资源码/字段策略控制（如 `nexmux.console.ops:view` + 敏感内容权限/脱敏）；Mock 阶段页面已按“敏感数据脱敏显示”口径。
- 默认脱敏规则：Authorization/API Key/Cookie、用户密码、供应商凭证、手机号/邮箱（按策略掩码）、长文本字段（仅展示摘要/受控查看）；不同审计/日志页面按字段应用。
- 访问日志/审计详情中 `before/after` 与 `diff` 对敏感字段（密钥、token、密码）以 `***` 替代；不落原始明文到审计表（或存加密/受控字段，默认脱敏）。
- 禁止在日志消息/异常堆栈中包含完整请求体/响应体；错误对象需经过 sanitize（过滤 headers、body、secret）。

## 4. 登录日志

- 记录：每次登录尝试（成功/失败/锁定/需改密/退出可选）写 `login_log`（字段见 02 文档）；写入路径为登录服务成功后/失败后（失败也记录，避免枚举提示但审计可追溯）；不记录明文密码/会话 token。
- 与 IAM 联动：用户 ID、用户名、结果码（`SUCCESS`、`INVALID_CREDENTIALS`、`LOCKED`、`DISABLED`、`PASSWORD_CHANGE_REQUIRED` 等）、IP、User-Agent、原因摘要。
- 页面「系统 → 登录日志」支持按用户/结果筛选、分页、时间展示；权限资源码 `nexmux.console.audit:view` 或独立 `nexmux.console.logins:view`（在资源目录补充）。
- 安全：登录失败阈值/锁定策略由 IAM/安全模块实现（本设计不展开具体锁定状态机）；日志供安全审计与异常 IP 分析。

## 5. 操作审计（Audit）

### 5.1 审计范围与动作

- 所有配置写操作与安全敏感操作必须写审计（与业务写同一事务或 Outbox 可靠机制）：
  - Provider 创建/更新/启停/删除/密钥填写/模型目录同步/测试；
  - Model 创建/更新/启停/删除/价格版本发布/绑定变更；
  - Route 创建/更新/发布/回滚/启停/删除；
  - Client（网关）创建/更新/启停/删除/路由授权/配额/限流规则变更；
  - AppKey 创建/轮换/吊销（不记录 Secret 明文）；
  - 用户创建/角色分配/启停/重置密码（不记录临时密码明文）/删除；角色创建/更新/停用/删除/授权保存/成员移除；
  - Settings 修改；Appearance 修改（可选摘要）；配置发布/回滚/扩展配置变更；登录成功/失败写单独 `login_log`（审计可引用）。
- 访问日志页面字段：时间、操作者、动作、资源、结果、成功、操作（查看看详情）；筛选操作者/动作/结果；详情展示基本信息、变更前/后、差异对比（JSON 行级 diff）、操作上下文。
- 审计写入内容：`before_json`/`after_json`（脱敏后的资源快照）、`diff_json`（行级差异：`add/remove/same` 文本行，供页面展示）、`context_json`（请求参数摘要、原因、变更影响说明、revision 等）、`request_id`/IP/UA。敏感字段统一脱敏；详情页只读，不提供修改/删除 API。

### 5.2 可靠性与防篡改

- 审计表 append-only：数据库账号仅 INSERT/SELECT 权限（不授予 UPDATE/DELETE 给运行时账号）；清理按合规保留策略通过专用任务执行（记录清理审计）。
- 同事务：管理面写操作在业务事务内写 `audit_operation`；若审计写失败业务回滚（保证"未审计即未发生"）。
- 运行时/插件相关事件通过可靠 outbox 或同步写审计服务记录（如插件配置变更/启用停用）；失败告警。
- 敏感/高风险管理操作（如删除网关/角色、修改日志保留策略与完整保存策略、创建/轮换 AppKey、发布路由）审计级别更高，详情保留完整影响范围与操作原因。

## 6. 日志采集、存储与检索

### 6.1 应用日志管道

- 应用只输出 JSON 到 stdout/stderr；由容器运行时/节点 agent（如 Fluent Bit/Vector/Promtail/Filebeat 等）采集，送 Loki/ELK/云日志服务（部署选型，不绑定）。
- 建议字段索引：`service`、`component`、`level`、`requestId`、`traceId`、`errorCode`、`routeCode`、`clientId`；按时间/服务分区；保留周期按环境/合规定义（运维日志通常 7~30 天，审计日志以业务表为准）。
- 日志采样/降噪：健康检查/静态资源低级别；debug 可在特定 `requestId`/模块开启（动态日志级别支持可选）；采样不适用于 error/审计。

### 6.2 业务日志表管道

- `request_log` 等表按时间分区/归档（月度/日度），索引见 02 文档；日志列表查询使用覆盖索引 + 游标/分页；大范围分析走 `metric_aggregate` 与离线导出。
- 清理：Croner 每日低峰执行 `retentionCleanup`（按 `service_setting.log_retention_days` 删除过期日志/正文/attempt/decision；单批限制 + 循环，避免长事务；记录清理数量/耗时日志与指标）。
- 导出：管理页面可后续扩展导出（CSV/JSON），导出操作需审计且脱敏；本期产品暂无该按钮（已移除访问日志导出）。

## 7. 排障与关联检索

- 一个请求的完整证据链：`requestId` → Pino 访问/错误日志 → `request_log` → `request_attempt[]` → `route_decision` → `billing_record` → `request_payload`（若留存）→ OTel Trace（traceId）。
- Console 操作：`requestId` → 访问日志 → `audit_operation` → 变更前后 diff。
- 运维查询建议：按 `requestId`/`traceId` 在日志平台定位日志；在控制台调用日志详情查看业务链路；成本对账按 `billing_record`/`request_log` 聚合；异常按 error_code/route/provider 聚合定位。
- 告警联动：error 日志突增、审计写失败、Observer 丢弃、DB 写入失败接入监控（见 06）。

## 8. 阶段落地

| 阶段 | 日志/审计落地 |
| --- | --- |
| 第一阶段（当前） | Mock `callLogs/costs/audits/loginLogs` 内存数据；Pino 访问日志已存在于 shell 运行日志；页面形态（调用日志详情/访问日志/登录日志）已定型 |
| 第二阶段 | `request_log`/`attempt`/`decision`/`billing`/`request_payload` 表与采集写入；Pino 结构化日志 + redact 落地；审计/登录走 Comlino IAM/IamAudit 或 `audit_operation` 表 |
| 第三阶段 | 留存策略/清理任务、审计详情 diff/脱敏、Trace 关联、调用日志详情真实数据、成本证据链；日志平台接入与保留策略 |
| 第四/五阶段 | 多实例日志/审计可靠写入、抽样/归档、导出、合规审计报表、日志平台仪表与告警 |

## 9. 关联文档

- [数据模型与数据库实体设计](./02-data-model-and-entity-design.md) · [监控体系设计](./06-monitoring-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
- [安全与权限设计](./10-security-and-permissions.md) · [接口与契约设计](./04-api-and-interface-design.md) · [开发规范](./12-development-standards.md)
