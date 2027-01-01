# Nexmux 第三阶段（生产化收口 + 插件生态 + 方言/安全验证）开发任务与分阶段规划

> 依据：`docs/tech-design/01~12`、第二阶段执行结果（`2027-01-01-nexmux-phase2-admin-plan.md`）。
> 第二阶段已完成管理端真实化、Runtime `/v1/**` 闭环、监控/计费基础、函数式插件宿主与 `apps/console`/`apps/gateway` 双应用（过渡壳 `apps/shell` 已删除）。
> 本文件为滚动实施计划，完成一项勾选一项；每个阶段结束必须通过该阶段退出门禁。

**执行记录**

- 2027-01-01：第三阶段计划立项；前置收口已完成（`apps/shell` 删除、`apps/console` 默认内嵌 `nm-runtime`、框架登录页 `comlino.admin.login` + `comlino.admin.change-password`、`apps/console/config/bootstrap/{roles,users}.yaml` 通用权限与默认角色/用户初始化、代码已提交并推送 `refactor/comlino`）。待执行：3A~3E。
- 2027-01-01：**阶段 3A-1 已完成**——新增 `anthropic.adapter.ts`、`gemini.adapter.ts`、`embeddings.adapter.ts`；`openai-chat`/`openai-responses` 补齐 `tools`/`tool_calls` 映射；新增下游 `/v1/messages`（Anthropic Messages）、`/v1/embeddings`、`/v1/tools/:toolId/invoke`（AppKey + `client.config.toolGrants` 授权）；`tools/tool_calls` IR 贯通 Chat/Responses/Anthropic/Gemini；新增 `test/protocols.test.ts` 7 个协议/工具/嵌入测试，`pnpm --filter @nexmux/nm-runtime test` 45 tests 通过。同步更新 `docs/tech-design/{02,04,09}`。待执行：3A-4、3B-1~3B-3、3C~3E。
- 2027-01-01：**阶段 3A-2 / 3B-4 完成**——新增 `DistributedQuotaService` 将周期/总配额（HARD/SOFT）接入 `nm_limit_counter`（数据库失败自动降级到进程内 `QuotaService`，网关策略引擎异步化）；统一保留清理扩展为同时清理过期 `nm_limit_counter` 与 `nm_plugin_instance.auth_json.pendingAuth`；新增分布式配额测试，`pnpm --filter @nexmux/nm-runtime test` 47 tests、`pnpm --filter @nexmux/nm-core test` 20 tests 通过。
- 2027-01-01：**阶段 3A-3 完成**——新增 `QuotaCounterReconcileService`（按 `nm_request_log` 重算/修复 `nm_limit_counter` 配额计数，支持 TOTAL/PERIOD 窗口、幂等、dryRun、失效计数修复）与 `StreamUsageAuditService`（流式缺 usage/估算 usage 口径审计）；`RuntimeTelemetry` 增加任务指标（`nexmux_job_runs_total`、`nexmux_job_last_success_timestamp_seconds`、`nexmux_cost_reconciliation_checked/mismatches`、`nexmux_quota_counter_reconcile_repaired`、`nexmux_stream_usage_missing`）；Console 定时任务接入 quota/línea reconcile、成本对账与流式 usage 审计；新增分布式限流多规则/TPM 测试与前端任务指标验证。
- 2027-01-01：**3A-5 外部供应商目录 YAML 插件化完成**——`plugins/default-providers/providers/*.yaml` 新增 47 个供应商目录文件（97 个供应商模板，来自 OctaFuse providers/provider-models 目录），manifest `data.providers` 由 PluginHost 通用加载注入 `context.data`，插件去除硬编码模板；ProviderTemplateVo 增加 vendorKey/endpoints/links/descriptionI18n/source；plugin-lock 更新；runtime 50 tests、console-app 10 tests 通过。
- 2027-01-01：**阶段 3A-4 插件供应商适配器完成**——插件契约新增标准 `adapters(context)`（`id/protocols/upstreamProtocol/prepareRequest`），`PluginHost` 负责加载/校验/5 秒超时/补丁校验/错误脱敏与停用即失效；`GatewayService` 在 chat/responses/anthropic/embeddings 上游请求前调用插件适配器（支持 `url/headers/removeHeaders/query/body` 补丁），供应商 `advanced.adapterId` 绑定插件适配器且插件停用/卸载后不静默回退；新增 `GET /api/d/provider-diagnostics`（`provider:view`）诊断既有供应商适配器不可用；`default-providers` 升级 0.3.0，提供 `azure-openai` 适配器（`api-key` 鉴权）并在 `azure.yaml` 绑定 `adapterId`；修复 Console HTTP 组件在运行时路由注册完成前启动的竞态（`after` 增加 `nexmux.runtime.gateway`）；新增 `provider-adapters.test.ts` 5 tests、console 端点测试与 console-app 断言；runtime 55 tests、nm-console 20 tests、console-app 10 tests 通过。同步更新 `docs/tech-design/{04,05,09}` 与 `plugins/default-providers/README.md`。待执行：3B-1~3B-3、3C~3E。
- 2027-01-01：**阶段 3B-1 聚合读路径完成**——`RollupService` 指标升级 schemaVersion 2（`latencyCount/latencySum/ttftCount/attempts/latenciesUpstream/upstreamCount/cacheReadTokens/standard/billed/appKeys/labels`），新增 `MODEL_PROVIDER` 维度与 `labels`（name/route/model/provider/client），空窗口写 TOTAL 零值标记；新增 `rollupRange`、`missingBuckets`、`backfillMissing`（幂等补偿）；Console `StatsQueryService` 的 Dashboard/模型用量/供应商用量/客户端用量/可用性优先读取 `nm_metric_aggregate(DAY)`，缺失完整日窗口按需回补，仅当前未结束日读取 `nm_request_log`，聚合异常回退请求日志；错误明细仅按 `requested_at` 倒序取最近 50 条非 SUCCESS（`RequestLogFilter` 支持 `excludeStatus/statuses`）；`runNexmuxRollup` 增加整点 HOUR 与零点 DAY rollup，新增 `runNexmuxRollupReconcile` 补偿任务（15 分钟 Cron，回填最近 24h/7d 缺失窗口）；新增 `stats-aggregate.test.ts` 2 tests（按需回补/已聚合区间不再 `listAll` 与聚合 vs 原始日志全量口径一致）及 core/app 断言。nm-core 22、nm-console 22、console-app 10 tests 通过。待执行：3B-2、3B-3、3C~3E。
- 2027-01-01：**阶段 3B-2 实时看板完善完成**——`nm-core` 新增 `LatencyHistogram`（HdrHistogramJS 封装，支持 record/percentile/summary/add/reset）；`RuntimeTelemetry` 使用 HdrHistogram 输出实时 `summary`/`routes` 的 P50/P95/P99 及 `histogram`（60s 窗口 + 按 UTC 分钟保留的分钟直方图），按分钟裁剪内存；Console `RouteMonitorService.fromLogs`（DB 回退/`DATABASE_ONLY`/日期范围）与历史 `route-monitor` 统一使用 `LatencyHistogram` 并输出相同 `histogram`/P50/P95/P99 字段，前端实时看板展示 P50/P95/P99；新增 `ShortTtlCache`（TTL、in-flight 去重、容量上限）接入 `ConsoleRuntime`，统计聚合读路径 15s 缓存（可配置）、`route-monitor-live` DB 查询 3s 缓存（key 含 mode/streamRange）；新增 `latency-histogram.test.ts` 3 tests、`live-telemetry.test.ts`、`short-cache.test.ts` 2 tests、stats 缓存测试及 DB 实时/历史口径对照断言；nm-core 25、nm-runtime 56、nm-console 25 tests 通过。待执行：3B-3、3C~3E。
- 2027-01-01：**阶段 3B-3 告警通知完成**——`AlertService` 新增通知通道（日志、webhook，支持 headers/timeout/别名/非法类型失败）、单通道重试（默认 3 次指数退避、默认 5s webhook 超时）、`notifyStateJson`（firing/resolved 分阶段、SENT/PARTIAL/FAILED、逐通道尝试次数/错误/送达时间）、同事件同阶段去重（SENT 不重发；PARTIAL 仅重试失败通道；FAILED 下次评估重试）、恢复通知（事件 RESOLVED 时发送 `alert.resolved`）、webhook target/错误脱敏不落密钥；Console 告警端点事件响应含 `notifyState`；新增 `alert-notify.test.ts` 3 tests 覆盖成功/去重/恢复、重试成功与持续失败、部分通道/非法通道/超时；nm-core 28、nm-console 25 tests 通过。待执行：3C-1~3C-4、3D、3E。
- 2027-01-01：**阶段 3C-1 官方插件补齐完成**——`PluginHost` 递归发现 `plugins/**/manifest.yaml` 插件包（lock 脚本同步，升级为 6 个官方插件 lock）；旧内置工具迁移至 `plugins/tools/builtin`（plugin id 仍为 `tools`）；新增 `web-search`（`web_search`，Tavily/Brave/SearXNG，setup+API Key 授权+fetch 调用）、`privacy-search`（`privacy_search`，SearXNG/DuckDuckGo）、`prompt-skills`（`prompts/*.md` 一技能一文件，front matter 变量校验与 `enabledSkills` 过滤）、`mcp-connector`（`servers` 配置 + API Key 授权，Streamable HTTP JSON-RPC/SSE 的 initialize/tools.list/tools.call/prompts.list/prompts.get 动态映射 `mcp_<server>_<tool>` 与技能）；插件契约/宿主/运行时服务/Console 新增 `promptSkills()` 与 `renderPromptSkill()`，`GET /api/d/tools` 返回 `kind:'tool'|'promptSkill'`，新增 `POST /api/d/prompt-skills/:name/render`（资源 `tool:view`）；`validateJsonSchema` 修复数组类型识别；停用插件后工具/技能即时下架且 invoke/render 报 NOT_FOUND；新增 `official-plugins.test.ts` 5 tests（官方目录 lock 加载、web-search、privacy-search、prompt-skills、mcp 动态映射、空插件目录与嵌套发现）及 console/app 断言（共 6 插件、8 工具/技能项）；nm-runtime 61、nm-console 25、console-app 10 tests 通过。同步更新 `docs/tech-design/{04,05}`。待执行：3C-2~3C-4、3D、3E。
- 2027-01-01：**阶段 3C-2 插件生命周期管理完成**——新增 `PluginInstaller`（支持 local 白名单目录 realpath 校验、npm 精确版本 `npm pack`+`tar`、git 固定 commit/tag `git clone --depth 1 --branch`，制品存 `pluginsDir/.artifacts/<sha256>/` 内容寻址并原子重写 `plugins.lock.yaml`、清理无引用制品；安装/升级/卸载/unchanged 判定）；`PluginHost` 增加 `lockDiagnostics()`（MATCH/MISMATCH/MISSING/UNLOCKED + drift）并以 `?v=<digest>` 绕过 ESM 模块缓存支持同进程重载生效；runtime 插件服务暴露 install/upgrade/uninstall/deleteByPlugin/reload/lockDiagnostics；Console 新增 `POST /api/d/plugins/install`、`/:id/upgrade`、`/:id/uninstall`、`/reload` 与 `GET /api/d/plugins/lock`（写接口 `plugin:manage` + 框架审计，lock 需 `plugin:view`）；`PluginHost.setStatus` 通过按 actor 构造的 `PluginInstanceRepository` 落 `updated_by`；卸载清理 `nm_plugin_instance` 全部实例；新增 `plugin-installer.test.ts` 2 tests 与 console/app 测试（viewer 403 权限矩阵、管理员 lock 诊断与非法路径拒绝、实例 updatedBy/deleteByPlugin）；nm-core 28、nm-runtime 63、nm-console 26、console-app 10 tests 通过。同步更新 `docs/tech-design/{04,05}`。待执行：3C-3、3C-4、3D、3E。
- 2027-01-01：**阶段 3C-3 完整授权流程完成**——`PluginOAuthConfig` 扩展 deviceAuthorizeUrl/deviceTokenUrl/refreshUrl/revokeUrl/redirectUri/clientId/pkce；`PluginInstanceService` 新增 `setPendingAuth/peekPendingAuth/consumePendingAuth/clearPendingAuth/revoke`，pendingAuth 用 `CredentialCipher` 加密写入 `auth_json.pendingAuth.cipher`（`expiresAt/method` 明文索引，TTL 10 分钟，单次消费，state/method 不匹配不消费，进程内互斥锁，多实例共享 DB），revoke 清除 token 保留非 token secret 并置 NEEDS_AUTH；`PluginHost` 新增 `startOAuth`（授权码+PKCE S256 / 设备码）、`completeOAuth`、`pollDeviceCode`（pending/slow_down/authorized/expired/denied/invalid）、`refreshAuth`、`revokeAuth`、`rotateApiKey`，`NEEDS_AUTH` 状态注销运行时能力；runtime 服务与 Console 新增 `POST /api/d/plugins/:id/oauth/start|callback|poll`、`/refresh`、`/revoke`、`/api-key/rotate`（`plugin:manage` + 审计）；新增 `plugin-oauth.test.ts` 3 tests（PKCE/加密/过期/重放/多实例、设备码、refresh/revoke/API key 轮换）及 console/app 端点与 viewer 403 断言；nm-runtime 66 tests 通过。同步更新 `docs/tech-design/{04,05}`。待执行：3C-4、3D、3E。
- 2027-01-01：**阶段 3C-4 Hook 隔离与插件中心完成**——插件契约新增 `hooks(context)`（monitor/middleware，kind/event/name/priority/handler）；`PluginHost` 新增 `hooks()/runHooks()/hookStats()/resetHookCircuit()` 与统一 `runIsolatedHook`，工具 handler、Provider 适配器 `prepareRequest`、Prompt 技能 `render`、monitor/middleware hook 全部带超时（默认 hook 10s / adapter 5s）、异常捕获与失败脱敏，按 `pluginId:hookKey` 连续失败达阈值（默认 5）打开熔断并冷却 30s（可配），熔断期间拒绝并计入 rejections，隔离失败不影响核心工具/模型链路；诊断响应新增 `hooks[]` 与 `hookStats[]`；新增 `hooks.test.ts` 2 tests 与适配器熔断断言（nm-runtime 68 tests）；新增插件中心页面 `plugin-center.yaml`（`/plugins`）与诊断页 `plugin-diagnostics.yaml`（`/plugins/:id`）（资源码均为 `nexmux.console.plugin:view`），注册 `PluginCenter`/`PluginDiagnostics` 客户端组件实现列表/启停/lock 状态/工具技能目录/诊断展示，sitemap 新增两页并更新契约测试（34 页）与 console-app 页面断言；nm-console 27 tests、console-app 10 tests 通过。同步更新 `docs/tech-design/{04,05}`。待执行：3D-1~3D-3、3E-1~3E-3。
- 2027-01-01：**阶段 3D-1 安全加固完成**——新增 `nm-core` `ssrf-guard`（`assertSafeOutboundUrl/privateOutboundAllowed`：仅 http/https、拒绝凭据 URL/回环/私网/链路本地/元数据/IPv6 内网/组播，`NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS` 可显式放开私网但 metadata 始终拒绝），接入 Provider baseUrl 创建/更新、quick-test/discover/icon、Gateway 上游目标、Alert webhook 与插件 `context.fetch`；`PluginHost` 新增 `outboundAllowlist`/env `NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST`，官方 web-search/privacy-search/mcp-connector 改用受控 fetch；新增 `audit-diff`（`redactForAudit`/`diffForAudit`/`recordAuditDiff`）并接入 Provider 创建/更新审计；新增字段级策略 `field-policy`、资源码 `nexmux.console.ops:export`（operator 授权、viewer 不授权，更新 resource-catalog 与 bootstrap roles）与 `GET /api/d/call-logs-export`（脱敏 CSV、31 天/5000 行限制、公式注入防护、字段 omit/mask、审计）；新增 `ssrf-guard.test.ts` 3、`outbound.test.ts` 1、`security.test.ts` 3 及 alert/app 断言；nm-core 31、nm-runtime 69、nm-console 30、console-app 10 tests 通过。同步更新 `docs/tech-design/{04,10}`。待执行：3D-2、3D-3、3E。
- 2027-01-02：**阶段 3E-1 日志与可观测完善完成**——新增 `ObserverDispatcher` 有界队列（按 observer 容量、超时、异常隔离、`observer_dropped_total{observer,reason}`/`observer_processed_total` 指标、`drain()`/`dispose()` 优雅停机排空），Runtime 插件将网关事件发布到 dispatcher 并在 disposer 先排空再关闭 transport；新增 W3C Trace Context（`parseTraceparent`/`resolveTraceContext`/`childTraceparent`），网关解析入站 `traceparent`、为上游生成新 span 头并在 `nm_request_log.trace_id`/`trace_json.traceContext` 记录；apps/console 与 apps/gateway dev/prod 配置追加 Pino `logging.redact` 敏感路径（api_key/secretCipher/pendingAuth/tokens/x-api-key/csrf/set-cookie/passwordHash 等）；新增 `observer-trace.test.ts` 4 tests、gateway trace 断言、`apps/console/test/logging.test.ts` 2 tests（配置路径与真实 Pino 脱敏）；nm-runtime 75 tests 通过。同步更新 `docs/tech-design/{07,08}`。待执行：3D-2、3D-3、3E-2、3E-3。
- 2027-01-02：**阶段 3D-3 安全回归完成**——补充安全回归用例集：认证/AppKey（缺失/非法/吊销/多 AppKey 共享客户端限流不可绕过、错误不泄露 secret）、会话篡改无效、CSRF 缺失/错误 token 403、CORS 非白名单 Origin 不返回 ACAO、路径穿越请求 404 且不泄露文件、Provider/图标 SSRF、插件外连白名单、Webhook SSRF、审计 diff 脱敏、导出权限（viewer 403 / operator 200）与 CSV 脱敏/公式注入、插件诊断/告警/上游错误脱敏、Pino 配置冲突脱敏（`logging.test.ts`）；gateway 新增 AppKey/多 key 限流/trace 测试（nm-runtime 75 tests），app 新增安全回归/CORS/CSRF/穿越/logging 测试（console-app 13 tests）；全部通过。待执行：3D-2（MySQL/PostgreSQL live 需本地服务，当前未安装/unverified）、3E-2、3E-3。
- 2027-01-02：**阶段 3E-2 压测与故障演练完成**——新增 `scripts/load-test.mjs`（`pnpm load:test`，默认输出 `docs/reports/phase3-load-test.json`），覆盖 8 个场景：并发 JSON（200 请求/并发 20，p95 9.96ms）、40 并发 SSE 流、500 chunk 长流、50% 上游 503 故障注入 failover（100% 成功/30 次切换）、队列满（429 `NMX_QUEUE_FULL`）、快照刷新失败保旧并恢复、Observer 队列满丢弃计数与优雅排空、DB 共享计数失败降级进程内限流/配额；全部 PASS，结果文档 `docs/reports/2027-01-02-phase3-load-test.md`。待执行：3D-2、3E-3。
- 2027-01-02：**阶段 3D-2 MySQL/PostgreSQL 实测完成**——本地启动 MySQL 26.10.0 与 PostgreSQL 17.12，创建 `nexmux_test` 库，以 `COMLINO_TEST_MYSQL_URL` + `COMLINO_TEST_POSTGRES_URL` 执行 `packages/nm-core/test/live-dialects.test.ts`：**2 passed**（三方言迁移与重复执行幂等、15 张表、RequestLog 幂等更新/查询、MetricAggregate upsert、DAY rollup/missing、`nm_limit_counter` 20 并发原子计数、`nm_plugin_instance` 加密配置与 `pendingAuth` 跨实例单次消费、配置快照 hash）；CI 已配置 `live-dialects` job。修复实测发现的问题：`RequestLogService.record()` 幂等更新剔除不可更新字段 `requestId`（避免 `RESOURCE.CONFLICT`），live 断言对 PostgreSQL 定点小数字符串做数值比较，并新增 SQLite 同 requestId upsert 回归测试（`ops-monitor.test.ts`）。默认未提供 live URL 时 2 个 live 用例保持 `skipped`（33 passed / 2 skipped），不再将 3D-2 范围标注为 unverified。
- 2027-01-02：**阶段 3E-3 浏览器验收与收口完成**——ego-browser 以管理员对 22 个关键页面验收（登录、改密、概览、供应商/供应商库/详情、路由/详情、网关/详情、路由监控、调用日志、模型/供应商/网关用量、可用性、插件中心、插件诊断、服务设置、用户/角色/登录日志/操作审计）：全部 h1 正常、无 404/403 误跳、无错误边界、控制台错误 0；补齐 `apps/console/src/server/yaml/sitemap.yaml` 插件中心与隐藏诊断菜单并更新 app 菜单断言。双形态实测（Console 内嵌 8082 + Gateway 分离 8083 拉取内部快照）：`/v1/models`、`/gw/demo-gw/v1/models`、`/v1/chat/completions` JSON 与 SSE（含 usage/`[DONE]`）、无效 AppKey 401 `NMX_AUTH_INVALID`、`/healthz`、`/readyz`、`/metrics` 全部一致（`/readyz` 内容：Console 仅 DB、Gateway 校验 snapshot+DB）。修复双形态发现的真实运行问题：Cockatiel 超时 `abortOnReturn: true` 提前 abort 响应流导致真实 Undici JSON/SSE 返回 `NMX_REQUEST_CANCELLED` → 改为 `abortOnReturn: false` 并新增真实 Undici 传输回归测试（`gateway.test.ts`，runtime 76 tests）；`apps/console/src/server/dev.ts` Vite 中间件放行 `/api`、`/v1`、`/gw`、`/metrics`、`/healthz`、`/readyz` 等后端路径；恢复 `runtime-plugin.ts` 的 `request.signal` 透传。新增发布门禁与运维手册 `docs/operations/release-and-runbook.md`、验收报告 `docs/reports/2027-01-02-phase3-acceptance.md`，同步更新 `docs/tech-design/{01,02,04,10,11}`。最终门禁：typecheck/lint/build/`git diff --check` 通过；nm-core 33 passed / 2 skipped（live 双库 2 passed）、nm-runtime 76、nm-console 30、console-app 13、gateway-app 3；`pnpm load:test` 复跑 8/8 PASS（p95 7.77ms）。仍标注 `unverified`：Console 全栈在真实 MySQL/PostgreSQL 的权限矩阵、真实第三方 OAuth/MCP/搜索联调、真实网络容量压测、生产签名扩展制品流程。

## 阶段 3A：数据面协议与计费补齐

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 3A-1 协议与端点补齐 | 上游/下游协议适配补齐 `anthropic-messages`、`gemini`、`openai-compatible` 与 `/v1/embeddings`；模型请求 `tools`/`tool_calls` 字段在 IR 与上游/下游协议间映射；运行时工具调用入口 `POST /v1/tools/:toolId/invoke`（AppKey/client 授权） | 各协议 Mock 上游成功/失败/流式/工具调用测试；`/v1/embeddings` 契约测试 |
| ✅ 3A-2 配额与限流跨实例 | 周期配额/TPM 接入 `nm_limit_counter`（与 RPM 一致的多实例共享计数 + 降级）；多规则最严与 Retry-After 校验 | 并发/周期重置/DB 失败降级/恢复测试 |
| ✅ 3A-3 计费与对账任务 | `quota-counter-reconcile` 定期从 `nm_request_log` 重算/修复计数器；成本对账纳入定时任务并输出指标；流式 usage 缺失时的口径审计 | 成本对账测试、任务幂等测试、指标暴露测试 |
| ✅ 3A-4 插件供应商适配器 | `plugins/default-providers` 支持标准 `adapters` 函数（特殊协议/鉴权），由 Runtime 适配调用；停用/卸载后已建供应商诊断 | 插件适配器加载/调用/停用测试 |
| ✅ 3A-5 外部供应商目录 YAML 插件化 | `plugins/default-providers/providers/*.yaml` 独立 YAML 目录结构（schemaVersion/providers，含 vendorKey/code/name/icon/category/protocol/baseUrl/endpoints/links/i18n/models/capabilities/source），manifest `data.providers` 由宿主 PluginHost 加载并通过 `context.data.providers` 注入插件；`plugin.mjs` 去除硬编码模板改为 YAML 映射；初始目录由 OctaFuse `catalog/providers.json` + `catalog/provider-models/*.json` 生成（47 文件 97 个供应商）；ProviderTemplateVo 暴露 vendorKey/endpoints/links/descriptionI18n/source；plugin-lock 覆盖数据文件 | YAML 文件与 lock 一致；96/97 模板列表可分页查询并从模板创建供应商；插件 data 加载单测；`plugins/default-providers/README.md` 说明扩展方式 |

## 阶段 3B：观测、聚合读路径与清理

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 3B-1 聚合读路径 | Dashboard/模型用量/供应商用量/客户端用量/可用性优先查询 `nm_metric_aggregate`（缺失窗口按需回补）；分钟/小时/天 rollup 与补偿任务 | 聚合与请求日志口径一致性测试；大时间范围查询不再全表扫描 JSON |
| ✅ 3B-2 实时看板完善 | HdrHistogram 实际用于实时看板 p50/p95/p99 与分钟直方图；Console 进程内短缓存；`DATABASE_ONLY` 多实例查询验收 | 实时与历史区间口径对照测试；HdrHistogram 单元测试 |
| ✅ 3B-3 告警通知 | 告警通知通道（webhook/日志）与 `notifyStateJson` 记录、重试/去重；按规则评估、恢复通知 | 通知成功/失败/重试/幂等测试 |
| ✅ 3B-4 统一保留清理 | `retention-cleanup` 覆盖 `nm_request_log`、`nm_metric_aggregate`、过期 `nm_limit_counter`、`nm_plugin_instance.auth_json.pendingAuth`；与 `detail-log-cleanup` 统一调度与指标 | 过期清理幂等测试、`detailLogRetentionDays` 生效测试 |

## 阶段 3C：插件生态与完整生命周期

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 3C-1 官方插件补齐 | `plugins/tools/web-search`、`privacy-search`、`mcp-connector`（动态工具/提示词映射）、`prompt-skills`；插件内一工具/技能一文件，入口聚合 | 各插件加载→setup→授权→工具/技能可见→调用→停用测试；清空 `plugins/` 核心仍可启动与基础调用 |
| ✅ 3C-2 插件生命周期管理 | 插件安装/升级/卸载（本地白名单目录/NPM/Git 固定版本），制品目录内容寻址、plugin-lock 全链路多节点漂移校验；启停写 `nm_plugin_instance` 并存审计 | 安装/升级/卸载/锁漂移/重启生效测试；管理 API 权限矩阵 |
| ✅ 3C-3 完整授权流程 | OAuth2 授权码/PKCE/设备码流程、`pendingAuth` 加密持久化（TTL 10 分钟、单次消费、多实例共享 DB）、refresh/revoke；API Key 轮换 | 授权流程/过期/重放/多实例/吊销测试 |
| ✅ 3C-4 Hook 隔离与插件中心 | 插件 hook（工具/provider/monitor/middleware）超时、异常隔离与熔断禁用；插件中心管理页面/诊断页（固定资源码） | 超时/异常/失败不影响核心链路测试；插件中心页面契约与权限测试 |

## 阶段 3D：安全专项与三方言验证

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 3D-1 安全加固 | SSRF 防护（Provider baseUrl / 图标抓取 / 插件外连白名单）、字段级权限与导出权限、审计 before/after diff 脱敏、密钥轮换策略 | SSRF 拒绝用例、敏感字段脱敏/导出权限/审计 diff 测试 |
| ✅ 3D-2 MySQL/PostgreSQL 实测 | 启动本地 MySQL 与 PostgreSQL，执行三方言迁移、关键读写/事务/并发计数/快照/统计集成测试与 SQL 审查；CI 配置 live 方言任务 | MySQL/PostgreSQL live 迁移与集成测试通过，不再标记 unverified |
| ✅ 3D-3 安全回归 | 认证/会话/CSRF/CORS/限流绕过/密钥泄露/路径穿越安全用例集，日志脱敏检查 | 安全测试集全部通过 |

## 阶段 3E：性能、验收与发布门禁

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 3E-1 日志与可观测完善 | Pino redact 敏感字段、OTel trace 兼容上下文、Observer 有界队列与 `observer_dropped_total` 指标、优雅停机排空 | 日志脱敏/队列丢弃/优雅停机测试 |
| ✅ 3E-2 压测与故障演练 | 压测脚本与基线（并发/SSE/长流/故障注入/快照刷新/队列满/DB 断开降级）；结果记录文档 | 压测基线达标、故障演练通过并留存报告 |
| ✅ 3E-3 浏览器验收与收口 | ego-browser 关键页面验收（登录/改密/概览/供应商/路由/网关/监控/插件/系统管理）；`apps/console` 单应用内嵌与 `apps/console`+`apps/gateway` 分离部署双形态验收；发布门禁与运维手册 | 两形态 `/v1/**` 契约一致；关键页面验收通过；文档与计划更新 |

## 每次改动质量门禁

```bash
pnpm typecheck
pnpm --filter @nexmux/nm-core test
pnpm --filter @nexmux/nm-runtime test
pnpm --filter @nexmux/nm-console test
pnpm --filter @nexmux/console-app test
pnpm --filter @nexmux/gateway-app test
pnpm lint
pnpm build
git diff --check
```

- 数据模型变化同步 `docs/tech-design/02` 与迁移校验测试。
- 接口/资源码变化同步 `docs/tech-design/04`/`10` 与契约测试。
- MySQL/PostgreSQL live 测试已于 2027-01-02 本地真实执行通过（MySQL 26.10 / PostgreSQL 17，同时启用 `COMLINO_TEST_MYSQL_URL` 与 `COMLINO_TEST_POSTGRES_URL` 运行 `live-dialects.test.ts`：2 passed；CI 已配置 `live-dialects` job）；默认无 URL 时 live 用例仍按环境跳过。
- 3E-3 验收证据见 `docs/reports/2027-01-02-phase3-acceptance.md`；发布门禁/环境变量/备份迁移/插件 lock/监控告警/回滚与已知限制见 `docs/operations/release-and-runbook.md`；仍为 `unverified` 的项目在验收报告第 5 节列明。
