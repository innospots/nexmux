# Nexmux 发布门禁与运维手册

| 项 | 内容 |
| --- | --- |
| 适用范围 | 第三阶段生产化收口版本（`apps/console` 单应用内嵌 Runtime，或 `apps/console` + `apps/gateway` 分离部署） |
| 关联文档 | [整体架构](../tech-design/01-overall-architecture.md) · [开发规范与质量门禁](../tech-design/12-development-standards.md) · [安全与权限](../tech-design/10-security-and-permissions.md) · [阶段 3 验收报告](../reports/2027-01-02-phase3-acceptance.md) · [阶段 3 压测报告](../reports/2027-01-02-phase3-load-test.md) |
| 更新日期 | 2027-01-02 |

> 约定：生产 profile 为 `prod`（`COMLINO_PROFILE=prod`，生产应用启动脚本已默认启用）。第三阶段已完成本地 SQLite 与真实 MySQL/PostgreSQL 的迁移/核心集成验证；**Console 全栈 HTTP 权限矩阵仍未在真实 MySQL/PostgreSQL 上执行**，仍标注 `unverified`。插件 OAuth 仅通过 Mock 上游验证，未对接真实外部授权服务器。

## 1. 部署形态与端口契约

| 形态 | 进程 | 监听（prod 配置） | 职责 |
| --- | --- | --- | --- |
| 单应用内嵌 Runtime | `apps/console` | `8082` | 管理端页面（`/login`、`/console/**`）、`/api/d/**`、`/api/internal/config/snapshot`、内嵌数据面 `/v1/**` 与 `/gw/:clientCode/v1/**`、`/healthz`、`/readyz`、`/metrics`；内置维护任务 |
| Console + Gateway 分离 | `apps/console` | `8082` | 管理端与配置快照源（仍默认内嵌 `/v1/**`） |
| Console + Gateway 分离 | `apps/gateway` | `8083` | 超轻量数据面：仅装配 `nm-runtime`，按 `NEXMUX_CONSOLE_URL` 拉取内部配置快照，写回请求日志/限流计数，提供 `/v1/**`、`/gw/:clientCode/v1/**`、`/healthz`、`/readyz`、`/metrics` |

- 两种形态共用同一套 `nm-runtime` 与 `/v1/**` 契约；分离部署时由负载均衡将 `/v1/**`、`/gw/**` 路由到 Gateway 池，其余管理/页面/内部快照路由路由到 Console。**Console 与 Gateway 必须共享同一 `COMLINO_MASTER_KEY`（或显式共享 `NEXMUX_CREDENTIAL_KEY` / `NEXMUX_APP_KEY_PEPPER` / `NEXMUX_SERVICE_TOKEN_KEY`）**，否则凭证解密、AppKey 校验与服务 token 校验会失败。
- `GET /healthz`：存活探针（进程可响应）。
- `GET /readyz`：就绪探针；Console 检查 `database`，Gateway 检查 `snapshot` 与 `database`（`snapshot=false` 返回 503，通常表示尚未成功拉取配置快照或内部服务 token / 网络异常）。
- `GET /metrics`：Prometheus 文本格式（`nexmux_gateway_requests_total`、`nexmux_gateway_tokens_total`、`nexmux_gateway_request_duration_ms`、`nexmux_gateway_ttft_ms`、`nexmux_gateway_billed_cost_total`、`nexmux_policy_events_total`、`nexmux_gateway_circuit_state`、`nexmux_job_runs_total`、`nexmux_job_last_success_timestamp_seconds`、`nexmux_cost_reconciliation_*`、`nexmux_quota_counter_reconcile_repaired`、`nexmux_stream_usage_missing`、`observer_dropped_total`、`observer_processed_total` 等）。
- 生产配置当前默认数据库驱动为 `mysql`（`apps/console/config/application.prod.yaml` 与 `apps/gateway/config/application.prod.yaml`）。使用 PostgreSQL 时将两处 `database.driver` 改为 `postgresql` 并提供相同 DB 连接环境变量；数据库迁移脚本包含 `sqlite`/`mysql`/`postgresql` 三方言。

## 2. 环境变量与密钥

| 变量 | 必需 | 默认/说明 |
| --- | --- | --- |
| `COMLINO_PROFILE` | 生产启动脚本已设置 | `prod`；`dev` 使用 SQLite 并启用开发登录/热更新 |
| `COMLINO_MASTER_KEY` | 是 | Base64 编码的主密钥（32 字节）。用于配置加密 keyProvider、Provider 凭证 AES-256-GCM 加密派生、AppKey HMAC pepper 派生、服务 token 签名派生。**生产更换将导致已存凭证/AppKey/会话/服务 token 不可用**，轮换需先做数据迁移方案 |
| `ADMIN_AUTH_KEY` | 是 | Base64 编码的框架认证/会话签名密钥（32 字节） |
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_TLS` | 生产是 | 生产 YAML 通过 `${...}` 引用；`DB_TLS` 按部署环境填布尔值 |
| `BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD` | 首次启动可选 | 仅在用户不存在时创建 `sys_admin` 用户，并强制首次改密；也可启用 `apps/console/config/bootstrap/users.yaml`（默认 `enabled: false`，启用前替换 `CHANGE_ME_*`） |
| `NEXMUX_CREDENTIAL_KEY` | 可选 | 32 字节凭证加密显式密钥（Base64 或 64 位 hex）；省略时由 `COMLINO_MASTER_KEY` 派生 |
| `NEXMUX_APP_KEY_PEPPER` | 可选 | 显式 AppKey pepper（长度 ≥ 16）；省略时由 `COMLINO_MASTER_KEY` 派生 |
| `NEXMUX_SERVICE_TOKEN_KEY` | 可选 | Base64 编码的服务 token HS256 密钥（≥ 32 字节）；省略时由 `COMLINO_MASTER_KEY` 派生 |
| `NEXMUX_CONSOLE_URL` | Gateway 可选 | Gateway 拉取内部配置快照的 Console 地址，默认 `http://127.0.0.1:8082`。应使用内网地址 |
| `NEXMUX_CONSOLE_APP_ID` | Gateway 可选 | 期望的 Console 应用 ID，默认 `nexmux-console`；必须与 Console 的 `application.id` 一致 |
| `NEXMUX_SERVICE_TOKEN` | Gateway 可选 | 静态服务 token（通常不设置，Gateway 默认用共享密钥签发 300s 短期服务 token） |
| `NEXMUX_PLUGINS_DIR` | 可选 | 插件根目录，默认仓库根 `plugins/`；所有 Console/Gateway 节点必须指向内容与 `plugins.lock.yaml` 一致的目录 |
| `NEXMUX_PLUGIN_INSTALL_ROOTS` | 可选 | 插件管理端本地目录安装的来源白名单根路径（逗号或冒号分隔）；默认仅允许 `NEXMUX_PLUGINS_DIR` 内部 |
| `NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST` | 可选 | 插件受控 `context.fetch` 的主机白名单，逗号分隔；支持 `host`、`.domain`、`*.domain`、`*`。官方搜索/MCP 插件外连必须命中白名单且通过 SSRF 校验 |
| `NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS` | 可选 | 设为 `true` 时可访问私网/回环地址（用于内网 Ollama/私有上游/内网 webhook/内网搜索）；**metadata 地址与链路本地始终拒绝**。生产默认不开启 |
| `NEXMUX_DETAIL_LOG_DIR` | 可选 | 明细日志目录，默认当前工作目录下 `data/detail-logs`；需挂载持久卷/监控磁盘容量 |
| `NEXMUX_OBSERVER_QUEUE_CAPACITY` | 可选 | Observer 每 observer 队列容量，默认 `1000` |
| `NEXMUX_OBSERVER_TIMEOUT_MS` | 可选 | Observer 单事件处理超时，默认 `5000` ms |
| `NEXMUX_ALLOW_PRIVATE_PROVIDER_URLS` | 兼容/可选 | `NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS` 的旧别名，新部署使用新名称 |

- 敏感值只通过密钥管理/环境注入，不写入仓库、日志或镜像层。应用日志已配置 Pino `redact`（`api_key`、`secretCipher`、`pendingAuth`、`client_secret`、`access_token`、`refresh_token`、`x-api-key`、`set-cookie`、`passwordHash` 等）。
- 生产 Cookie 使用 `secure: true`，需通过 HTTPS 终止代理访问管理端；CORS 默认关闭。
- `NEXMUX_OBSERVER_*` 调大可降低忙时丢弃（用 `observer_dropped_total{reason=~"queue_full|timeout|error|disposed"}` 告警），但会增加内存/排空时间；进程收到 SIGTERM 时先排空 observer（默认 5s 窗口）再关闭上游连接。

## 3. 构建、产物与扩展/插件 Lock

前置：Node.js ≥ 22.11（CI 使用 Node 22）与仓库锁定的 pnpm 版本；安装依赖使用 `pnpm install --frozen-lockfile`。

```bash
pnpm typecheck
pnpm lint
pnpm --filter @nexmux/nm-core test
pnpm --filter @nexmux/nm-runtime test
pnpm --filter @nexmux/nm-console test
pnpm --filter @nexmux/console-app test
pnpm --filter @nexmux/gateway-app test
pnpm schema:test                       # 三方言迁移 catalog / SQL 审查 / SQLite 断言
pnpm build                              # setup：构建 core/runtime/console → 打包/安装扩展与 lock；再构建 console/gateway 生产产物
```

- `pnpm build` / `pnpm setup` 会执行 `scripts/install-extension.mjs`：先 validate/explain/pack `packages/nm-core` 与 `packages/nm-console`，再安装到 `extensions/` 并原子更新 `config/extensions.admin.lock.yaml`。**构建后必须检查并提交 workspace 文件（尤其是 `config/extensions.admin.lock.yaml`）**；发布制品需包含 `config/extensions.admin.yaml`、lock、`extensions/`、`plugins/`（含 `plugins.lock.yaml`）与 `apps/*/dist`。
- 生产 profile 下扩展加载 `verifyLock: true` 且 `allowUnsigned: false`。构建生产受信制品时需按发布环境配置 `COMLINO_PROFILE=prod`、生产 DB/密钥环境变量与签名材料；本轮已验证的 `pnpm build` 为默认 profile 产物，生产签名制品的构建需在发布流水线配置签名材料后复核（见验收报告未验证项）。`allowUnsigned` 仅允许 dev/本地。
- 修改 `plugins/` 任意文件（manifest/代码/数据/Schema）后必须执行 `pnpm plugins:lock`，否则 PluginHost 启动会因 lock digest 不一致标记 ERROR。所有 Console/Gateway 节点必须部署同一份 `plugins/` 与 `plugins.lock.yaml`。
- 插件管理端安装/升级只允许：本地目录（受 `NEXMUX_PLUGIN_INSTALL_ROOTS` 白名单 + realpath 校验）、NPM 精确 `x.y.z` 版本、Git 固定 commit/tag；制品存放于 `plugins/.artifacts/<sha256>/` 内容寻址，卸载清理无引用制品与 `nm_plugin_instance` 实例。插件为受信进程内代码，执行前需完成代码审查。
- 发布压缩包/镜像需携带 `plugins/plugins.lock.yaml`、`config/extensions.admin.lock.yaml`、`apps/console/dist`、`apps/gateway/dist`（如启用）、`extensions/` 中锁定的扩展制品。

## 4. 数据库迁移与启动步骤

```bash
# 1) 备份数据库（见第 6 节）
# 2) 对目标库执行迁移（不依赖应用启动自动建表；幂等）
COMLINO_PROFILE=prod node apps/console/dist/server/migrate-cli.js
# 3) 启动 Console（生产产物，默认 8082）
pnpm --filter @nexmux/console-app start
# 4) 如采用分离部署，启动 Gateway（默认 8083，读取 NEXMUX_CONSOLE_URL）
NEXMUX_CONSOLE_URL=http://console.internal:8082 pnpm --filter @nexmux/gateway-app start
```

- 迁移结果写入 `cm_extension_migration`（框架基线 + `nexmux.core` 三方言迁移），重复执行为幂等；失败以非零退出/JSON `failed > 0` 报告，禁止带病启动新版本。
- 首次生产启动后确认可登录管理员、按需修改初始化密码；首次登录/重置密码会走 `/change-password`。
- 运维检查：`curl -fsS http://console:8082/healthz`、`curl -fsS http://console:8082/readyz`；分离部署再检查 `curl -fsS http://gateway:8083/readyz`（需 `checks.snapshot=true` 且 `checks.database=true`）。
- 内置维护任务（Console 进程内 Croner）：
  - 每分钟：MINUTE rollup、告警规则评估；整点执行 HOUR rollup，UTC 零点执行 DAY rollup；
  - 每 5 分钟：共享配额计数器对账修复；
  - 每小时 `:15`：成本对账与流式 usage 缺失审计；
  - 每小时 `:10`：明细日志与请求日志/聚合/过期限流计数/pendingAuth 清理（按 `nexmux.service.detailLogRetentionDays` 默认 7 天、`logRetentionDays` 默认 30 天）；
  - 每 15 分钟：HOUR/DAY 缺失窗口补偿回填（最近 24h/7d）。
  - 当前无分布式任务选主，多 Console 实例会重复触发这些幂等任务；容量规划时需考虑重复调度开销。

## 5. 发布门禁清单（Release Gate）

### 5.1 每次发布必须通过

- [ ] `pnpm install --frozen-lockfile` 成功，无未提交构建产物/Lock 漂移（`config/extensions.admin.lock.yaml`、`plugins/plugins.lock.yaml` 与源码一致）。
- [ ] `pnpm typecheck`、`pnpm lint`、`git diff --check` 通过。
- [ ] 单测/集成/契约/安全测试：`nm-core`、`nm-runtime`、`nm-console`、`console-app`、`gateway-app` 全绿。
- [ ] 三方言迁移：CI `live-dialects` job 通过；本地/预发如具备 MySQL/PostgreSQL，执行：

```bash
COMLINO_TEST_MYSQL_URL='mysql://user:pass@host:3306/nexmux_test' \
COMLINO_TEST_POSTGRES_URL='postgresql://postgres:pass@host:5432/nexmux_test' \
pnpm --filter @nexmux/nm-core exec vitest run test/live-dialects.test.ts
```

  未配置对应 URL 时该方言用例为 skipped，发布记录中不得声称已验证该方言。
- [ ] `pnpm build` 成功（生产受信制品按发布流程启用 `COMLINO_PROFILE=prod` 与签名材料）；构建产物包含 `apps/console/dist/web`、`apps/console/dist/server`、`apps/gateway/dist/server`，扩展 lock 已更新并纳入发布包。
- [ ] 压测基线回归：`pnpm load:test` 全部场景 PASS（报告输出到 `docs/reports/phase3-load-test.json` 或指定 `--out`）；与上一基线偏差需记录原因。
- [ ] Ego-browser 关键页面验收通过（无 404/403 误跳、无错误边界、无控制台错误）：登录 `/login`、改密 `/change-password`、概览、供应商列表/供应商库/供应商详情、路由列表/详情、网关列表/详情、路由监控、调用日志、模型/供应商/网关用量、可用性、插件中心 `/console/plugins`、插件诊断 `/console/plugins/:id`、服务设置、系统管理（用户/角色/登录日志/操作审计）。浏览器验收记录留存于发布单。
- [ ] 双形态契约验证通过：单应用内嵌（8082）与分离 Gateway（8083）在同一 AppKey 下 `/v1/models`、`/gw/:clientCode/v1/models`、`/v1/chat/completions` 非流式与流式（SSE 含 usage 与 `[DONE]`）、无效 AppKey 401 `NMX_AUTH_INVALID` 语义一致；`/healthz`、`/readyz` 200；`/metrics` 200 且指标可抓取。
- [ ] 权限/安全回归：匿名 401、缺少资源码 403、CSRF 校验、CORS 无越权 ACAO、路径穿越拒绝、SSRF 拦截、导出权限与字段脱敏、审计 diff 脱敏、日志脱敏样例检查。
- [ ] 备份已完成并验证可恢复路径；迁移脚本已在与生产同方言的预发库演练。
- [ ] 发布单记录仍为 `skipped/unverified` 的项目（如未执行真实外部 OAuth、未在真实 DB 上跑 Console 全栈权限矩阵等），不得勾选为已验证。

### 5.2 灰度、上线与回滚

1. **备份**：数据库逻辑/物理备份 + `config/`、`extensions/`、`plugins/`、`.env`/密钥引用元数据；记录 `extensions.admin.lock.yaml` 与 `plugins.lock.yaml` 摘要。
2. **迁移**：在预发/生产执行迁移并核对日志；迁移失败立即停止发布，不回滚已提交事务，使用备份恢复或补发修复迁移。
3. **灰度**：先启动 1 个 Console 节点（新版本），等待 `/readyz` 与日志稳定，验证登录、快照、`/v1/**` 和监控；再滚动更新其余 Console 与 Gateway 节点。Gateway 节点更新后确认 `/readyz` 的 `snapshot=true`、`database=true`。
4. **观察窗口**：至少覆盖一个业务周期/峰值窗口，观察错误率、P95/P99、`observer_dropped_total`、快照加载状态、告警与 DB 指标；异常按第 7 节处置。
5. **回滚**：
   - 应用代码/制品：回退到上一版本 dist/extensions/plugins 镜像与 lock 后重启（SIGTERM 优雅停机）；**不要回退已发布的迁移文件**，数据库结构回滚通过预先验证的备份恢复或新增向前修复迁移。
   - 配置变更：路由发布保留版本，回滚通过重新发布上一版本路由/价格方案并刷新快照；快照构建失败会保留旧快照，但需排查配置校验错误。
   - 插件故障：在插件中心停用该插件，或回退 `plugins/` 与 `plugins.lock.yaml` 到上一版本并 `POST /api/d/plugins/reload`（或重启）；停用/卸载会注销其工具/适配器/技能能力。

## 6. 备份与恢复

| 对象 | 内容 | 建议 |
| --- | --- | --- |
| 数据库 | MySQL/PostgreSQL：业务表 `nm_*`（15 张）+ 框架表（`cm_*`、IAM/审计/Settings 等）+ `cm_extension_migration` | 每日全量 + binlog/WAL 持续归档；迁移/发布前做一致性快照；恢复演练至少每季度一次 |
| 扩展与 lock | `extensions/`、`config/extensions.admin.yaml`、`config/extensions.admin.lock.yaml` | 随发布制品版本化保存，保留最近 N 个可回滚版本 |
| 插件与 lock | `plugins/`（含 `plugins.lock.yaml` 与 `.artifacts/`） | 版本化备份；确保与所有节点一致，避免多节点 digest 漂移 |
| 明细日志 | `NEXMUX_DETAIL_LOG_DIR`（默认 `data/detail-logs`） | 每节点本地/共享持久卷，按 `detailLogRetentionDays` 自动清理；如需审计追溯，纳入卷备份 |
| 配置与密钥 | `.env`/密钥管理引用、部署配置 `apps/*/config/application.prod.yaml` | 密钥不入库备份；丢失 `COMLINO_MASTER_KEY` 将无法解密凭证和验证 AppKey/会话 |

恢复注意：恢复数据库时必须同时恢复或保持同一 `COMLINO_MASTER_KEY`（及显式密钥）与扩展/插件 lock 版本，否则会出现凭证不可解密、服务 token 失败或扩展/插件校验失败。SQLite 仅用于本地 dev/快速体验，不用于生产备份策略。

## 7. 监控、告警与故障处置

### 7.1 关键观测

- 指标：`/metrics` 抓取；重点告警项包括 5xx 比例、P95/P99（`nexmux_gateway_request_duration_ms`）、TTFT、熔断状态（`nexmux_gateway_circuit_state`）、策略拒绝（`nexmux_policy_events_total`）、Observer 丢弃（`observer_dropped_total`）、任务失败/上次成功时间戳（`nexmux_job_runs_total`、`nexmux_job_last_success_timestamp_seconds`）、成本对账不一致（`nexmux_cost_reconciliation_mismatches`）、流式 usage 缺失（`nexmux_stream_usage_missing`）。
- 健康：`/healthz` 存活、`/readyz` 就绪（不要将 `/healthz` 当作就绪探针）。
- 告警规则：在控制台配置阈值规则（支持 `log` 与 `webhook` 通道，webhook 支持自定义 headers/超时/重试 3 次退避，且有 SSRF 校验与 target 脱敏）；恢复会发送 `alert.resolved`。告警状态与逐通道重试记录在 `nm_alert_event.notify_state_json`。
- 日志：Pino JSON 结构化日志（requestId/route/status/durationMs），日志脱敏见配置；请求调用链通过 `traceparent`/`nm_request_log.trace_id` 关联，`trace_json.traceContext` 记录入站与上游 trace 上下文。

### 7.2 常见故障

| 现象 | 排查与处置 |
| --- | --- |
| Gateway `/readyz` 返回 503 且 `snapshot=false` | 检查 `NEXMUX_CONSOLE_URL` 内网可达、Console `/readyz`、Console 与 Gateway 的 `COMLINO_MASTER_KEY`/`NEXMUX_SERVICE_TOKEN_KEY` 是否一致、`NEXMUX_CONSOLE_APP_ID` 是否匹配；Gateway 刷新失败会保留最后成功快照，首次启动未拿到快照则不就绪；查看 Gateway 日志与 Console 内部快照端点访问记录 |
| `/readyz` 返回 503 且 `database=false` | 检查 DB 连接参数/网络/连接池/密码；DB 恢复后 ready 自动恢复；期间共享限流/配额自动降级到进程内计数（仍生效），并记录 `store_errors` 策略事件指标（`nexmux_policy_events_total`）；恢复后等待每 5 分钟配额对账修复 |
| 插件诊断显示 lock `MISMATCH`/`UNLOCKED`/`MISSING` | 说明节点插件目录与 `plugins.lock.yaml` 不一致：确认变更来源可信后运行 `pnpm plugins:lock`，将同一份 `plugins/`+lock 同步到所有 Console/Gateway 节点并重启/调用 `/api/d/plugins/reload`；禁止在生产忽略漂移 |
| 插件工具/适配器报 `PLUGIN_HOOK_CIRCUIT_OPEN` | 插件 Hook 连续失败触发熔断（默认 5 次/冷却 30s）；查看插件诊断中的 `hooks`/`hookStats` 与日志（已脱敏），修复插件或停用该插件；冷却后可恢复，必要时重启节点 |
| 上游请求被拒绝（SSRF/`OUTBOUND_URL_BLOCKED` 等） | 检查 Provider baseUrl/图标/webhook/插件外连地址；公网域名无需放开，内网 Ollama/私有网关才设置 `NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS=true`（仍禁止 metadata/链路本地）；插件外连还需加入 `NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST` |
| 请求返回 429 `NMX_QUEUE_FULL` | 并发队列已满，检查上游延迟与并发队列配置，扩容 Gateway 或调整客户端重试退避；不要无限放大队列 |
| 监控看板显示大量 `observer_dropped_total` | Observer 队列满/超时：查看磁盘（明细日志写入）与下游处理耗时，适度提高 `NEXMUX_OBSERVER_QUEUE_CAPACITY`/`NEXMUX_OBSERVER_TIMEOUT_MS` 并扩容；数据丢弃为有界保护，不会阻塞主请求 |
| 告警通知不稳定 | 查看事件 `notifyState`（SENT/PARTIAL/FAILED 与逐通道尝试）；`PARTIAL` 仅重试失败通道，`FAILED` 下次评估重试；检查 webhook 地址是否被 SSRF 拦截、超时/headers 配置与网络 |
| 请求日志/聚合缺失或统计偏低 | 检查 Console 定时任务日志与 `nexmux_job_runs_total{status="error"}`；等待 15 分钟 rollup reconcile 补偿回填（最近 24h HOUR / 7d DAY）；确认 DB 可写；手动审计可查看 Console 启动日志 |
| 磁盘增长 | 调整服务设置 `nexmux.service.detailLogRetentionDays`（≤90）与 `logRetentionDays`（≤3650），确认 `detail-log-cleanup` 每小时的清理记录；检查 `NEXMUX_DETAIL_LOG_DIR` 所在卷 |

## 8. 已知限制与未验证项（截至 2027-01-02）

- **unverified**：Console 全栈（管理端页面/HTTP + IAM/Audit/Settings）在真实 MySQL/PostgreSQL 上的权限矩阵与长稳测试；本轮 live 方言测试覆盖 `nm-core` 迁移/仓储/并发计数/快照/rollup 核心集成，Console/Gateway 应用集成测试使用 SQLite。
- **unverified**：真实第三方 OAuth2 授权服务器（设备码、refresh/revoke、PKCE）与真实 MCP/搜索服务的端到端联调；相关流程由 Mock fetch/HTTP 测试覆盖。
- **未执行**：面向多节点/真实上游/真实 MySQL/PostgreSQL 网络的容量压测；`pnpm load:test` 报告为进程内基线（Mock Transport，无真实网络/DB IO）。
- **单实例/任务约束**：Console 进程内置 Croner 维护任务无分布式 leader 选举；多实例部署时为幂等重复执行，需在发布与容量规划中评估。
- 插件为受信进程内代码（非沙箱）；只允许发布经过代码审查和固定版本/摘要校验的插件。
