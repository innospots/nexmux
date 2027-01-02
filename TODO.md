# Nexmux 后续 TODO List（第三阶段收口后）

| 项 | 内容 |
| --- | --- |
| 更新日期 | 2027-01-02 |
| 状态 | 第三阶段计划任务（3A~3E）已全部完成；本文件仅列后续未完成、未验证或页面端/生产化缺口 |
| 参考 | [`docs/reports/2027-01-02-phase3-acceptance.md`](./docs/reports/2027-01-02-phase3-acceptance.md) · [`docs/operations/release-and-runbook.md`](./docs/operations/release-and-runbook.md) · [`docs/superpowers/plans/2027-01-01-nexmux-phase3-production-plan.md`](./docs/superpowers/plans/2027-01-01-nexmux-phase3-production-plan.md) |
| 说明 | MySQL/PostgreSQL live 核心迁移与集成测试已通过（2 passed）；默认无 live URL 时显示 skipped 属于预期，不在本 TODO 中 |

## 页面端 E2E 验证发现缺陷（2027-01-02）

> 详细证据与复现步骤见 [`docs/reports/2027-01-02-phase3-page-e2e-verification.md`](./docs/reports/2027-01-02-phase3-page-e2e-verification.md)。

- [x] **D-01（P0）**：扩展客户端 `csrfFetch` 读取默认 `comlino_csrf`，而 Console 服务端使用 `nexmux_admin_csrf`，导致插件中心启停、供应商快捷接入/目录刷新、路由编辑/智能创建/成员测试、网关新建/编辑/AppKey、网关/供应商对话流式等扩展组件写请求 403；修复扩展侧加载/同步运行时 Cookie 名并补 E2E 回归。
- [x] **D-02（P0）**：供应商详情「模型测试」发送模型选项值 `prv_<id>:<model>` 无法被 `DebugService.resolveModel` 解析，流式调用返回 404；统一模型标识格式并验证真实 Mock 上游流式回复。
- [x] **D-03（P0）**：路由列表卡片启停/发布确认动作丢失 `parent.row` 上下文，调用错误端点且缺少 `code` 返回 `nexmux.route.notFound`；修复确认弹窗动作并验证停用/发布/启用。
- [x] **D-04（P0）**：账户菜单「退出登录」仅前端跳转 `/login`，未撤销服务端会话/清理 Cookie，重新访问仍保持登录；接入登出接口并验证匿名重定向与 401。
- [x] **D-05（P1）**：角色管理列表「详情」跳转 `/iam/detail?roleId=...` 404，应跳转 `/console/roles/detail?...`（或统一 basePath 路由）。
- [x] **D-06（P1）**：网关「另存为模板」后再从模板新建，仅显示“已应用模板”，路由授权/配额/限流未预填；修复模板保存/加载 DTO 与 `clientTemplate.prepare`。
- [x] **D-07（P1）**：供应商协议检测/模型发现/自验证/连接测试/模型列表刷新/测试接口为按 host 固定目录与固定延迟的启发式实现，未真实请求上游；替换为真实 HTTP 探测（SSRF/超时/错误映射）并补测试。
- [x] **D-08（P1）**：插件中心补齐安装/升级/卸载/重载、setup 配置表单、API Key/OAuth 授权、刷新/吊销/轮换与工具/Prompt 调试入口；网关详情补齐 AppKey 删除/吊销。
- [x] **D-09（P1）**：调用日志「导出 CSV」按钮、Provider 适配器不可用诊断提示已补齐；新增价格方案管理页（`/console/price-books`）、告警中心页（`/console/alerts`）、成本对账页（`/console/cost-reconciliation`）；模型详情定价/供应商模型绑定改为真实价格方案与 `nm_provider_model` 读写，调试流式改为真实上游 SSE 透传，网关入口地址改为按配置/请求 Host 动态生成，模型调用测试改为真实上游调用。
- [x] **D-10（P1）**：插件中心信息架构重构（概览指标 + 已安装插件 / 工具与 Prompt 技能 / Lock 与安装三标签，配置授权侧边抽屉、安装/卸载/调试弹窗、搜索与真实接口能力保持不变）；价格方案新增 `pricingUnit=CURRENCY|CREDIT`（积分模式：档位=每 1 积分可兑换 Token 数，`SELL` 专用）与 `calculateCreditCharge`；网关新增 `billingPolicy`（`sellPriceBookCode` + `billingMultiplier`）并在运行时按“网关策略 > 路由成员 > 路由默认”优先级计费，网关详情页新增定价与计费策略面板；调用日志/成本明细区分金额与积分（`billingUnit=CREDIT`）。

## P0：上线前必须完成

### 1. Console 全栈在真实 MySQL / PostgreSQL 上验证

- [ ] 将 `apps/console` / `nm-console` 的 IAM、角色权限矩阵、Audit、Settings、页面数据源、插件端到端集成测试跑在真实 MySQL 与 PostgreSQL 上（当前应用集成测试使用 SQLite，`nm-core` live 仅覆盖迁移/仓储/并发计数/快照/rollup）。
- [ ] 增加多实例一致性验证：2+ Console/Gateway 实例共享同一 MySQL/PostgreSQL，验证快照刷新、共享限流/配额计数、插件 `pendingAuth` 消费、定时任务重复执行的幂等与性能。
- [ ] 在 CI 中保留 `live-dialects`，并评估增加 `apps/console` 真实数据库集成 job（或预发环境固定任务）。
- 验收：真实双库上 Console 全栈权限/审计/设置/页面 API 用例通过；多实例集成验证通过；不再标记 Console 全栈 live DB 为 `unverified`。

### 2. 生产受信制品与发布流水线

- [ ] 使用 `COMLINO_PROFILE=prod` + 生产签名材料构建扩展制品，复核 `verifyLock: true` / `allowUnsigned: false` 全链路；记录签名密钥管理方式。
- [ ] 补齐部署制品/编排（容器镜像或服务单元、反向代理 HTTPS、健康检查 `/healthz`/`/readyz`、优雅停机、持久卷挂载 `data/detail-logs`）。
- [ ] 发布流水线固化：lockfile 冻结安装 → typecheck/lint/test → live dialect → build → 制品校验/签名 → 迁移 → 灰度发布 → 回滚演练；包含 `config/extensions.admin.lock.yaml` 与 `plugins/plugins.lock.yaml` 一致性检查。
- [ ] 在生产同方言预发库演练迁移、备份恢复与回滚流程。
- 验收：生产 profile 构建/签名/启动通过；部署清单与流水线可复现；预发迁移与备份恢复演练有记录。

### 3. 页面端补齐后端已有但未页面化的功能

- [x] **插件中心增强**：接入 `POST /api/d/plugins/install`、`/:id/upgrade`、`/:id/uninstall`、`/reload`；基于 `setupSchemas` 渲染配置表单并调用 `/setup`；实现 API Key 授权 `/authorize`、OAuth2 授权码/设备码 `start/callback/poll`、`/refresh`、`/revoke`、`/api-key/rotate`。
- [x] **工具 / Prompt 技能调试入口**：工具目录支持调用工具（`POST /v1/tools/:toolId/invoke` 或管理侧受控调试入口），Prompt 技能支持参数渲染（`POST /api/d/prompt-skills/:name/render`）；保持权限与审计。
- [x] **告警管理页**：告警规则列表/创建/编辑/启停/删除、告警事件列表与状态、手动评估（`/api/d/alert-evaluate`）、通知通道配置与 `notifyState` 展示。
- [x] **调用日志导出**：调用日志页增加导出入口，调用 `GET /api/d/call-logs-export`，受 `nexmux.console.ops:export` 控制（viewer 无权限），处理日期范围/5000 行限制并反馈结果。
- [x] **价格方案（Price Book）管理页**：接入 `/api/d/price-books*`，支持价目表创建、版本创建、激活、归档与详情查看；支持金额（币种/1M tokens）与积分（Token/积分）两种计费单位；网关详情页可挂载独立 SELL 方案与计费倍率；明确成本（供应商模型 COST）、售价（路由/成员/网关 SELL）与积分换算关系。
- [x] **成本对账页面**：展示 `/api/d/cost-reconciliation` 的对账结果、checks/mismatches 与时间范围。
- [x] **Provider 适配器诊断展示**：供应商详情/诊断区域展示 `/api/d/provider-diagnostics`（适配器缺失/停用提示）。
- 验收：每个页面入口有真实端点调用、页面契约测试、权限矩阵（匿名/无权限/有权限）与 ego-browser 关键流程验收；所有写操作有审计与快照刷新。

## P1：生产可靠性与真实集成

### 4. 真实第三方服务联调

- [ ] 真实 OAuth2 授权服务器联调：授权码 + PKCE、设备码、refresh、revoke；验证回调 redirect 白名单、state 单次消费与多实例并发。
- [ ] 真实 MCP Streamable HTTP 服务联调：initialize、tools.list/call、prompts.list/get、动态能力注册与停用清理；验证白名单与超时/熔断。
- [ ] 真实搜索供应商联调：Tavily / Brave / SearXNG / DuckDuckGo（按配置），验证 `NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST`、SSRF 与密钥脱敏。
- [ ] 主流模型上游真实联调（OpenAI / Anthropic / Gemini / Azure OpenAI 等）：流式/非流式/工具调用/embeddings，核对协议适配与错误映射。
- 验收：预发/沙箱环境联调记录与失败回退验证；未联调项继续在发布单标记 `unverified`。

### 5. 真实网络与多节点容量/长稳测试

- [ ] 在真实 MySQL/PostgreSQL、多 Console/Gateway 实例、真实或仿真上游延迟下复测容量基线（JSON/SSE/长流/并发排队/限流配额/故障切换）。
- [ ] 增加 soak 测试（至少数小时）与网络故障注入（DB 抖动/断开、上游超时/断流、快照源不可达），核对内存/连接/队列/observer 丢弃/日志增长与恢复。
- [ ] 将生产基线写入压测报告并接入发布门禁对比。
- 验收：真实部署形态压测与 soak 报告通过，明确单实例/集群容量上限与告警阈值。

### 6. 多实例定时任务调度治理

- [ ] 为 Console 内置 Croner 任务（rollup、reconcile、告警评估、清理）增加分布式 leader 锁/仅单实例启用开关，或明确并固化“仅一个调度实例”的部署约定。
- [ ] 处理任务重复调度下的指标/审计噪音与失败重试告警（`nexmux_job_runs_total`、`nexmux_job_last_success_timestamp_seconds`）。
- 验收：多 Console 实例下任务不会无控制重复执行；故障切换后调度可恢复；有对应测试/演练。

### 7. 自动化 E2E 与角色权限浏览器验收

- [ ] 将 ego-browser/Playwright 等关键流程自动化纳入 CI 或定期流水线：登录、改密、供应商接入、路由创建发布、网关创建/AppKey 轮换、插件中心、调用日志、监控、系统管理。
- [ ] 补充 viewer / operator / 匿名角色浏览器验收与 API 拒绝断言（401/403/CSRF/字段可见性/导出权限）。
- 验收：自动化用例稳定可重复；三角色验收记录留存，不依赖人工单次验收。

### 8. 密钥轮换与灾备演练

- [ ] 设计并实现全局密钥轮换工具/流程：`COMLINO_MASTER_KEY` / `NEXMUX_CREDENTIAL_KEY` / `NEXMUX_APP_KEY_PEPPER` / `NEXMUX_SERVICE_TOKEN_KEY` 轮换时的重加密、AppKey 迁移、会话与服务 token 过渡方案。
- [ ] 定期执行数据库 + `extensions/` + `plugins/` + 密钥引用备份恢复演练，验证恢复后凭证解密、AppKey 鉴权、插件 lock 与快照可用。
- 验收：密钥轮换操作手册 + 演练脚本/工具；备份恢复演练通过并留存记录。

## P2：可选范围与后续版本

- [ ] **MCP `stdio` 传输**：当前 `mcp-connector` 仅实现 Streamable HTTP（JSON-RPC/SSE），如需本地 stdio MCP 需另行设计与安全隔离。
- [ ] **Prometheus/Grafana 资产**：提供告警规则模板、抓取配置与看板 JSON（当前仅暴露 `/metrics` 指标与内置告警引擎）。
- [ ] **插件 UI/页面/插槽扩展（v2）**：v1 插件契约明确不含 UI，如需要再按 v2 规划。
- [ ] **其他协议/能力扩展**：按业务需求补充新的上游协议、工具供应商适配器或路由策略；新增时同步模型/迁移/页面/权限/测试/文档门禁。

## 统一交付门禁（每项完成后）

```bash
pnpm typecheck
pnpm lint
pnpm --filter @nexmux/nm-core test
pnpm --filter @nexmux/nm-runtime test
pnpm --filter @nexmux/nm-console test
pnpm --filter @nexmux/console-app test
pnpm --filter @nexmux/gateway-app test
COMLINO_TEST_MYSQL_URL=... COMLINO_TEST_POSTGRES_URL=... pnpm --filter @nexmux/nm-core exec vitest run test/live-dialects.test.ts
pnpm build
pnpm load:test
git diff --check
```

- 涉及页面/API：同步更新契约测试、权限资源码与 ego-browser 验收证据。
- 涉及数据模型：同步 `docs/tech-design/02`、三方言迁移与 `pnpm schema:test`。
- 涉及扩展/插件：更新 `config/extensions.admin.lock.yaml` 或运行 `pnpm plugins:lock`，并将 lock 与制品纳入提交/发布包。
- 未实际执行的真实数据库/第三方联调/生产签名流程，继续明确标注 `skipped/unverified`，不得在发布单中勾选为已验证。
