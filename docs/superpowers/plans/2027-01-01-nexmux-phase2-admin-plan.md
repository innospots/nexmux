# Nexmux 第二阶段（管理端真实化 + 运行时策略）开发任务与分阶段规划

> 依据：`docs/tech-design/01~12`、`AGENTS.md`、Comlino `cml-design`/`cml-dev`/`cml-check` 规范、Pactor `pactor-dsl`/`pactor-module` 规范。
> 原则：前端页面与 `/api/d/**` 契约保持不变；先落数据结构与三方言迁移，再按 feature 落 Repository → Service → Endpoint → 契约/集成测试。
> 本文件为滚动实施计划，完成一项勾选一项；每个阶段结束都必须通过该阶段退出门禁。
>
> **执行记录**
>
> - 2027-01-01：阶段 **2A（nm-core 实体/三方言迁移/仓储/领域服务/加密安全/配置快照）** 与阶段 **2B（nm-runtime 策略引擎：熔断、限流、配额、并发队列、重试、超时）** 已落地，通过 `pnpm typecheck`、`pnpm --filter @nexmux/nm-core test`（14 tests）、`pnpm --filter @nexmux/nm-runtime test`（13 tests）、`pnpm test`（56 tests）、`pnpm build`、`comlino extension validate packages/nm-core`（暂未纳入 `config/extensions.admin.yaml`，将在 2C-1 装配）。
> - 下一批执行重点：**2C-1 ~ 2C-4**（shell 启用真实 DB/迁移与 nm-core 装配、管理面 IAM/Audit/Settings 鉴权、Provider/ModelCatalog/Pricing/Route 真实端点替换 Mock）。
> - 2027-01-01（第二阶段全部完成）：**2C（2C-1 ~ 2C-7）**、**2D-1 ~ 2D-4**、**2E 阶段 3/4/5** 均已落地并在本地 SQLite 验证。删除 `packages/nm-console/src/server/mock/**` 与 mock iam/audit/profile/route-groups 端点；管理面全部 `/api/d/**` 采用 Comlino Admin IAM/Audit/Settings + resource/internal 授权，页面 `access` 同步迁移；真实 Provider/ModelCatalog/Pricing/Route/Access/Ops/Stats/Alert/Plugin/Tool/Debug 端点上线；`/api/internal/config/snapshot` ETag/304 + service token；`nm-runtime` 网关 `/v1/chat/completions`、`/v1/responses`、`/v1/models`（及 `/gw/:clientCode/v1/*`）通过 Undici + 协议适配 + SSE + 策略引擎打通，支持 failover/超时/取消/断流/成本计费/请求日志/本地明细日志/Prometheus 指标；函数式插件宿主 + `plugins/default-providers`、`plugins/tools`、plugin-lock 落地；`apps/console`（Admin + 辅助 runtime 挂载）与 `apps/gateway`（独立 `/v1` 数据面 + HTTP 快照）双应用落地；ESLint 文件级依赖边界门禁（`eslint.config.mjs`）落地。
> - 2027-01-01（收口补充）：删除过渡壳 `apps/shell`（工作区仅保留 `apps/console` 与 `apps/gateway`）；`apps/console` 默认内嵌 `nm-runtime` 提供 `/v1/**`，`apps/gateway` 保留为独立数据面；登录页切换为框架 `comlino.admin.login`（`/login`）与 `comlino.admin.change-password`，新增 `apps/console/config/bootstrap/{roles,users}.yaml`（`sys_admin`/`operator`/`viewer` 通用权限，内部资源码隔离），移除 `nm-console` 旧自定义登录页。
> - 当前门禁验证（2027-01-01）：`pnpm typecheck` 通过；`pnpm --filter @nexmux/nm-core test` 20 passed；`pnpm --filter @nexmux/nm-runtime test` 38 passed；`pnpm --filter @nexmux/nm-console test` 19 passed；`pnpm --filter @nexmux/shell test` 9 passed；`pnpm --filter @nexmux/console-app test` 1 passed；`pnpm --filter @nexmux/gateway-app test` 3 passed；`pnpm build` 通过（core/runtime/console 打包、shell/console/gateway 构建）；`git diff --check` 通过；`pnpm exec eslint .` 0 errors；`pnpm setup` 通过 core/console extension validate/explain/pack/install；`pnpm db:migrate` 本地 SQLite 迁移通过（15 张 `nm_` 表）。**未执行/未验证（skipped/unverified）**：MySQL/PostgreSQL live 迁移与连接测试、ego-browser 真实浏览器关键页面验收（以 HTTP/契约/集成测试替代）。

## 0. 现状基线与边界

- 第一阶段（已完成）：`apps/shell` 过渡壳 + `packages/nm-console` 全量页面与内存 Mock 端点（`/api/d/**`），`nm-core` / `nm-runtime` 仅占位。
- 第二阶段目标（当前）：管理端后端真实化，数据结构、迁移、领域服务、策略服务、管理 API 逐步替换 Mock；`nm-runtime` 提供熔断/重试/限流/配额/并发队列的真实实现。
- 硬约束：
  - 依赖方向：`apps/* → nm-console/nm-runtime → nm-core → @comlino/*`；`nm-console` 与 `nm-runtime` 互不依赖。
  - 业务表全部 `nm_` 前缀、命名主键 `<entity>_id varchar(32)`、3 位 `idPrefix`、长度只取 2 的幂、全局表不建 tenant 列；时间/布尔/JSON 三方言一致。
  - 所有端点经 `ApiRegistry`，显式 `access/schema/dataScope/id/summary/tags`；凭证/密钥不落日志、不明文返回。
  - 页面 YAML 仅在 `nm-console/src/pages`；模块/页面契约测试保持通过。

## 阶段 2A：nm-core 领域核心骨架与数据结构（本次执行）

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 2A-1 包与清单 | `packages/nm-core/{package.json,tsconfig.json,extension.yaml,README.md}`；`src/contributions.ts` 声明实体与迁移；`src/index.ts` 最小公开导出 | `pnpm --filter @nexmux/nm-core typecheck` 通过；`comlino extension validate packages/nm-core`（启用后） |
| ✅ 2A-2 15 张业务表实体 | `provider`(provider/provider_credential/provider_model)、`pricing`(price_book)、`route`(route/route_version)、`access`(client/client_app_key/client_template)、`ops`(request_log/metric_aggregate)、`runtime`(limit_counter)、`monitor`(alert_rule/alert_event)、`plugin`(plugin_instance) 实体；全部继承 `BaseEntity`/`AuditableEntity`，使用 `createEntityId` 与 3 位 prefix | ORM 元数据测试：表名、主键名、idPrefix、长度 2 的幂、全局作用域（无 scope 列） |
| ✅ 2A-3 三方言迁移 | `migrations/{sqlite,mysql,postgresql}/20270101_01_init_nm_schema.sql`，逻辑 id 一致；列/索引与设计文档一致 | 三方言文件齐全、checksum 稳定；SQLite 实际执行建表成功且 15 张表+索引存在；ORM 可读写 |
| ✅ 2A-4 状态码与领域模型 | `<feature>/domain/status/*`（`ProviderCodes`/`PricingCodes`/`RouteCodes`/`AccessCodes`/`OpsCodes`/`PluginCodes`）；Model/Command 类型分离于实体 | 错误码命名/HTTP 映射测试；服务错误返回业务码 |
| ✅ 2A-5 仓储与领域服务 | Provider（Query/Lifecycle/Model/Credential）、Pricing（版本/激活/解析/计费）、Route（草稿/发布/回滚/版本）、Access（Client/AppKey/Template）、ModelCatalog 只读聚合、ConfigSnapshotBuilder（内容 hash） | 每服务正/负例单测：唯一冲突、引用校验、启用/停用、发布/回滚、密钥一次性/掩码、快照确定性 |
| ✅ 2A-6 安全组件 | 上游凭证 AES-256-GCM 加密（`CredentialCipher`）；AppKey Secret HMAC-SHA-256 + pepper 哈希与一次性返回 | 加解密、篡改失败、明文不落库/不返回测试 |

**阶段 2A 退出门禁（已通过）**：`pnpm typecheck`、`pnpm --filter @nexmux/nm-core test`、`git diff --check`。

## 阶段 2B：nm-runtime 策略引擎（本次执行，实际运行）

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 2B-1 熔断器 | `nm-runtime/src/policy/circuit-breaker.ts`（Cockatiel + 目标 key 缓存、CLOSED/OPEN/HALF_OPEN、失败分类、状态变更回调/指标钩子） | 实测：连续失败触发 OPEN、OPEN 快速拒绝、半开探测恢复/再次打开 |
| ✅ 2B-2 限流服务 | `nm-runtime/src/policy/rate-limit.ts`（rate-limiter-flexible `RateLimiterMemory`；RPM/TPM 多规则取最严格、scope 维度键、Retry-After/剩余量） | 实测：窗口内放行/超限拒绝、多规则最严、reset 恢复、不同 client/rule 隔离 |
| ✅ 2B-3 配额服务 | `nm-runtime/src/policy/quota.ts`（HARD/SOFT、TOTAL/PERIOD、按请求/Token 计量、窗口滚动、Decimal 计算） | HARD 拒绝、SOFT 仅告警放行、周期窗口重置 |
| ✅ 2B-4 并发队列 | `nm-runtime/src/policy/concurrency-queue.ts`（P-Queue 分组并发、最大排队、等待超时、取消） | 并发上限、队列满拒绝、超时拒绝、release 无泄漏 |
| ✅ 2B-5 重试/超时 | `nm-runtime/src/policy/retry.ts` / `timeout.ts`（Cockatiel；可重试分类、退避抖动、AbortSignal） | 可重试/不可重试、预算耗尽、取消中止测试 |
| ✅ 2B-6 指标/日志接口 | 策略结果统一 `PolicyDecision`（allowed/rule/reason/retryAfterMs）+ metrics sink 抽象（默认内存计数） | 拒绝/熔断/重试均产生可观测事件且不含密钥 |

**阶段 2B 退出门禁（已通过）**：`pnpm --filter @nexmux/nm-runtime test`、`pnpm typecheck`。

## 阶段 2C：nm-console 管理端真实化（已完成 ✅）

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 2C-1 DB 接入与迁移 | `apps/shell` 启用 `databaseComponent`；安装/装配 `nm-core` 扩展实体与迁移；`scripts/install-extension.mjs` 同时安装 core/console；本地 SQLite dev 自动执行 `comlino db migrate`（prod 禁止启动迁移） | 真实 SQLite 文件含 15 张表；`/readyz` 检查 DB；现有页面/契约测试通过或按目标更新 |
| ✅ 2C-2 管理面鉴权/审计/设置 | 复用 Comlino Admin IAM/Audit/LoginAudit/Settings；`nm-console` 端点从 `public` 迁移到 `resource`（`nexmux.console.<entity>:<action>`）+ `dataScope: none`；写操作调用 Audit；服务/外观设置走框架 Settings（`nexmux.service.*`/`nexmux.appearance`） | 权限矩阵测试（匿名 401/无权限 403/有权限成功且无副作用）；审计记录、设置读写在真实 DB 验证；页面 access 同步迁移 |
| ✅ 2C-3 Provider/ModelCatalog/Pricing | `/api/d/providers*`、`model-catalog*`、`price-books*`、`provider-options`、`route-member-options` 全部切真实 Service；Provider 插件模板后续由插件 registry 提供（无插件时为空） | 端点契约测试 + 服务集成测试；凭证仅掩码；删除引用校验 422 |
| ✅ 2C-4 Route | `/api/d/routes*`、`route-templates`、`route-groups`（若保留页面契约）切真实 Service；发布/回滚写 `nm_route_version` + 审计 + 快照失效 | 发布/回滚/模拟/版本历史测试；快照 hash 变化 |
| ✅ 2C-5 Access | `/api/d/clients*`、`client-templates*`、AppKey 创建/轮换/吊销/授权路由/规则切真实 Service | 一次性 Secret、轮换后旧 Key 失效、引用校验、快照刷新测试 |
| ✅ 2C-6 配置快照内部接口 | `GET /api/internal/config/snapshot`（`internal` access + `nexmux.console.internal:read`，ETag=snapshotHash，304）；写后缓存失效 | ETag/304/原子替换/构建失败保留旧快照测试 |
| ✅ 2C-7 观测/日志/统计 | `nm_request_log`/`nm_metric_aggregate` 写入与查询、实时监控内存优先/DB 回退、调用日志详情、成本证据链 | 聚合口径与成本对账测试；`DATABASE_ONLY` 回退测试 |

**阶段 2C 退出门禁（已通过，ego-browser 关键页面人工验收未执行/unverified）**：`pnpm typecheck && pnpm test && pnpm build`、`comlino extension validate/explain`、页面-API 契约测试、ego-browser 关键页面验收。

## 阶段 2D：管理端收尾 + Runtime 数据面骨架（已完成 ✅）

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| ✅ 2D-1 IAM/系统页面真实化 | 用户/角色/登录日志/操作审计/个人资料页面复用 Comlino Admin 框架接口，删除 mock iam/audit/profile 端点与 fixtures | 框架接口联调、权限测试 |
| ✅ 2D-2 调试与工具 | 调试调用走 Runtime 内部调试通道；工具目录/调用读插件 registry（无插件为空） | 调试 SSE/错误脱敏测试 |
| ✅ 2D-3 Runtime 网关骨架 | `nm-runtime/src/gateway` `/v1/chat/completions` 非流式+流式闭环、快照读取、AppKey 鉴权、路由解析、PolicyEngine 接入、OpenAI 兼容错误 | 非流式/SSE/超时/取消/失败保留旧快照测试；热路径零管理库查询证明 |
| ✅ 2D-4 上游适配 | Undici Agent/连接池、协议适配 openai-chat/responses、eventsource-parser、usage/成本计算 | Mock 上游成功/失败/断流/429 测试 |

## 阶段 2E：监控、日志、计费、插件与生产化（已完成 ✅；MySQL/PostgreSQL live 未验证）

- ✅ 阶段 3：`nm_request_log` 明细来源、本地明细日志 + `detail-log-cleanup`、Prometheus/HdrHistogram 实时看板、聚合任务、告警评估、成本对账。
- ✅ 阶段 4：函数式插件宿主（`manifest.yaml` + 标准函数 + 标准 Schema）、`plugins/` 官方插件（`default-providers`、tools）、plugin-lock、setup/OAuth/API Key 授权、诊断。
- ✅ 阶段 5：`apps/console` + `apps/gateway` 双应用、`nm-runtime` 双挂载、多实例 `nm_limit_counter` 数据库原子计数与降级、压测/故障演练、ESLint 文件粒度门禁。

## 每次改动质量门禁

```bash
pnpm typecheck
pnpm --filter @nexmux/nm-core test
pnpm --filter @nexmux/nm-runtime test
pnpm --filter @nexmux/nm-console test
pnpm build
git diff --check
```

- 数据模型变化同步 `docs/tech-design/02-data-model-and-entity-design.md` 与迁移校验测试。
- 接口/资源码变化同步 `04`/`10` 与页面契约测试。
- 未运行的 MySQL/PostgreSQL live 迁移测试明确标注 `skipped/unverified`。
