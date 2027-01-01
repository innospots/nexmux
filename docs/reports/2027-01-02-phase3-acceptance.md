# Nexmux 第三阶段验收与收口报告（2027-01-02）

| 项 | 内容 |
| --- | --- |
| 范围 | 3D-2 MySQL/PostgreSQL live 实测；3E-3 浏览器验收、双形态 `/v1/**` 契约验收、发布门禁与运维手册、最终质量门禁 |
| 环境 | 本地 macOS（Apple Silicon），Node.js 24.18（项目 engines ≥ 22.11 / CI Node 22），pnpm；MySQL 26.10.0（Homebrew）；PostgreSQL 17.12（Homebrew） |
| 发布手册 | [发布门禁与运维手册](../operations/release-and-runbook.md) |
| 压测基线 | [2027-01-02 压测与故障演练报告](./2027-01-02-phase3-load-test.md)（本次收口复跑 8/8 PASS） |

## 1. 3D-2 MySQL / PostgreSQL live 实测

- 在本地启动 MySQL 26.10.0（`127.0.0.1:3306`）与 PostgreSQL 17.12（`127.0.0.1:5432`），分别创建临时库 `nexmux_test`。
- 执行命令：

```bash
COMLINO_TEST_MYSQL_URL='mysql://root@127.0.0.1:3306/nexmux_test' \
COMLINO_TEST_POSTGRES_URL='postgresql://postgres:postgres@127.0.0.1:5432/nexmux_test' \
pnpm --filter @nexmux/nm-core exec vitest run test/live-dialects.test.ts
```

- 结果：**2 passed（MySQL + PostgreSQL）**。每个方言用例覆盖：三方言迁移执行与重复执行幂等、15 张 `nm_` 表建表、RequestLog 幂等写入/更新/查询、MetricAggregate 维度 upsert、DAY rollup 与 missing 检查、`nm_limit_counter` 20 并发原子计数（含窗口清理）、PluginInstance 加密配置与 `pendingAuth` 跨实例消费/单次消费、配置快照确定性 hash。
- 实测发现并修复：`RequestLogService.record()` 幂等更新时误把不可更新字段 `requestId` 传给仓储导致 `RESOURCE.CONFLICT`；修复为更新 payload 剔除 `requestId`，并新增 SQLite 回归测试（`packages/nm-core/test/ops-monitor.test.ts`）。live 断言对 PostgreSQL 定点小数字符串做数值比较（`Number(...)`），避免方言返回精度格式差异。
- CI 的 `.github/workflows/ci.yml` 已配置 `live-dialects` job（MySQL 8.4 + PostgreSQL 16 service），与本地 live 执行结果一致。
- 默认未提供 `COMLINO_TEST_MYSQL_URL` / `COMLINO_TEST_POSTGRES_URL` 时，live 用例明确显示为 `skipped`（本次默认门禁为 `33 passed | 2 skipped`）。

## 2. 3E-3 Ego-browser 关键页面验收

- 使用 `ego-browser` 在本地 `http://127.0.0.1:8082` 以管理员账号 `admin` 登录后逐页访问，并监听浏览器 `console` error 与 `pageerror`。
- **22 个页面全部通过**：无 `页面不存在`、无 `无权访问`、无错误边界、标题渲染正确、**控制台错误 0 条**：
  - 管理/认证：`/login`、`/change-password`、`/console`（监控概览）；
  - 模型与路由：`/console/providers`、`/console/providers/catalog`、`/console/providers/local-mock`、`/console/routes`、`/console/routes/general`、`/console/gateways`、`/console/gateways/demo-gw`；
  - 观测：`/console/route-monitor`、`/console/call-logs`、`/console/model-usage`、`/console/provider-usage`、`/console/client-usage`、`/console/provider-availability`；
  - 插件与设置：`/console/plugins`（插件中心）、`/console/plugins/web-search`（插件诊断）、`/console/service-settings`；
  - 系统管理：`/console/users`、`/console/roles`、`/console/login-logs`、`/console/audit`。
- 实测发现并修复：`apps/console/src/server/yaml/sitemap.yaml`（应用菜单实际来源）缺少插件中心与隐藏诊断菜单，导致 `/console/plugins` 404；补齐菜单并更新 `apps/console/test/app.test.ts` 系统菜单断言后页面正常渲染（6 个插件、5 工具/3 技能、lock 一致、停用/刷新/查看诊断操作可用）。
- 通过页面/API 与 curl 验证供应商从零接入、路由创建发布、网关创建和 AppKey 生成，并用于后续双形态验收。

## 3. 双形态 `/v1/**` 契约验收

在本地同时运行 Console（内嵌 Runtime，`http://127.0.0.1:8082`）与 Gateway（分离数据面，`http://127.0.0.1:8083`，`NEXMUX_CONSOLE_URL=http://127.0.0.1:8082`，`/readyz` 快照已加载），使用同一 AppKey 调用并比较（Mock 上游 OpenAI 兼容端点）：

| 检查项 | Console 内嵌（8082） | Gateway 分离（8083） | 一致性 |
| --- | --- | --- | --- |
| `GET /healthz` | 200 `{"status":"ok"}` | 200 `{"status":"ok"}` | 一致 |
| `GET /readyz` | 200 `ready`（`database:true`） | 200 `ready`（`snapshot:true, database:true`） | 均就绪（Gateway 额外校验快照） |
| `GET /metrics` | 200 `text/plain; version=0.0.4`（`nexmux_gateway_*` 等指标） | 200 同 content-type 与指标族 | 一致 |
| `GET /v1/models` | 200 `general`（`owned_by: demo-gw`） | 200 同响应 | 一致 |
| `GET /gw/demo-gw/v1/models` | 200 同响应 | 200 同响应 | 一致 |
| `POST /v1/chat/completions`（JSON） | 200 `gateway contract ok`，usage `6/3/9`，finish_reason `stop` | 200 同内容/usage | 一致 |
| `POST /v1/chat/completions`（SSE） | 200 `text/event-stream`，内容 `gateway contract ok`，usage `6/3/9`，含 `[DONE]` | 200 同内容/usage/`[DONE]` | 一致 |
| 无效 AppKey | 401 `NMX_AUTH_INVALID` | 401 `NMX_AUTH_INVALID` | 一致 |

- 实测发现并修复：
  1. `packages/nm-runtime/src/policy/timeout.ts`：Cockatiel 超时策略原设置 `abortOnReturn: true`，导致返回的响应流被 abort、真实 Undici 传输的 JSON/SSE 响应在读取前被取消（`NMX_REQUEST_CANCELLED`）。改为 `abortOnReturn: false`，并在 `packages/nm-runtime/test/gateway.test.ts` 新增真实 Undici 传输 + 本地 HTTP 上游的 JSON/SSE 回归测试（`nm-runtime` 由 75 → 76 tests）。
  2. `apps/console/src/server/dev.ts`：Vite 中间件接管了后端路径；补充 `/api`、`/v1`、`/gw`、`/metrics`、`/healthz`、`/readyz`、`/openapi`、`/docs` 透传到后端（仅开发模式中间件路由问题；生产静态文件与 API 由 `@comlino/service` 按路由处理）。
  3. `packages/nm-runtime/src/plugin/runtime-plugin.ts`：系统路由保留未中止的 `request.signal` 透传给网关。

## 4. 最终质量门禁（2027-01-02）

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（nm-core / nm-runtime / nm-console / console-app / gateway-app） |
| `pnpm lint` | 通过（0 error / 0 warning；清理 `scripts/load-test.mjs` 未使用导入） |
| `pnpm build` | 通过（setup 打包安装扩展并更新 `config/extensions.admin.lock.yaml`；Console Web/Server 与 Gateway Server 构建成功；`apps/console/dist/server/migrate-cli.js` 生成） |
| `pnpm --filter @nexmux/nm-core test` | 33 passed / 2 skipped（default，live 按环境变量跳过） |
| `COMLINO_TEST_MYSQL_URL=... COMLINO_TEST_POSTGRES_URL=... live-dialects.test.ts` | 2 passed |
| `pnpm --filter @nexmux/nm-runtime test` | 76 passed |
| `pnpm --filter @nexmux/nm-console test` | 30 passed |
| `pnpm --filter @nexmux/console-app test` | 13 passed |
| `pnpm --filter @nexmux/gateway-app test` | 3 passed |
| `node scripts/load-test.mjs`（复跑） | 8/8 PASS（concurrent_json 200 请求 p95 7.77ms；SSE/长流/failover/queue_full/快照失败/observer 丢弃/DB 降级均 PASS） |
| `git diff --check` | 通过 |

## 5. 仍为 skipped / unverified 的项目

- **unverified**：Console 全栈（管理端页面/HTTP + Comlino IAM/Audit/Settings）在真实 MySQL/PostgreSQL 上的权限矩阵与长稳测试；本轮 live 覆盖的是 `nm-core` 迁移/仓储/并发计数/快照/rollup 核心集成，Console/Gateway 应用测试使用 SQLite。
- **unverified**：真实第三方 OAuth2 授权服务器（设备码、refresh/revoke、PKCE）及真实 MCP/搜索服务的端到端联调；当前由 Mock fetch/HTTP 测试覆盖。
- **unverified**：真实多节点 + 真实 MySQL/PostgreSQL + 真实上游网络容量压测；压测报告为进程内 Mock Transport 基线。
- **production 签名扩展**：生产 `prod` profile 的扩展 lock 校验与签名/受信制品流程需在发布环境配置签名材料后执行，本轮验证的构建为默认（dev profile）制品；发布前需按运维手册在生产 profile 下复核 `pnpm build` 与扩展 lock。
