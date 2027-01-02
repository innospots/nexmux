# 02 数据模型与数据库实体设计

| 项 | 内容 |
| --- | --- |
| 状态 | 已落地（第二阶段）：15 张 `nm_` 实体与 SQLite/MySQL/PostgreSQL 三方言迁移已实现；MySQL/PostgreSQL live 迁移与核心集成测试已于 2027-01-02 本地双库执行通过（`packages/nm-core/test/live-dialects.test.ts` + CI live-dialects job） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [接口设计](./04-api-and-interface-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md) · [安全与权限](./10-security-and-permissions.md) |
| 数据库 | 本地开发/快速体验：嵌入式 SQLite 文件（单进程，仅 dev/本地 profile）；测试/多实例/正式生产：MySQL（推荐）或 PostgreSQL；MikroORM 三方言迁移（Comlino 规范要求三方言齐全） |

> **实现状态（2027-01-01）**：`packages/nm-core` 的 15 张业务表、仓储与领域服务已落地，`apps/shell` / `apps/console` 迁移在本地 SQLite 实际创建并写入 `nm_` 表；`nm_request_log` 明细正文按 `logContentPolicy=FULL` 写入 Runtime 本地文件存储 `DetailLogStore`（引用结构为 `{ type:'local', path, writtenAt, size }`，由 `detail-log-cleanup` 按 `detailLogRetentionDays` 清理）；`nm_limit_counter` 通过事务/行锁原子递增（`LimitCounterService`），Runtime 侧 `DistributedRateLimiter` 在数据库计数失败/超时时自动降级到进程内 `RateLimiterMemory`；`nm_plugin_instance` 由 `PluginInstanceService` 管理，secret 仅存 AES-256-GCM 密文（`secretCipherJson`），列表只返回 `secretKeys` 与掩码元数据；告警规则评估与指标 rollup 任务复用 `nm_metric_aggregate` / `nm_alert_event`，不新增表。

## 1. 设计原则与边界

### 1.1 务实建模原则

1. **复用基础框架能力**：登录日志、操作审计（访问日志）、用户/角色/权限、**服务设置/外观等平台设置**由 Comlino 基础框架提供（Identity / IAM / Resource / Audit / LoginAudit / Settings 及其表与 API），**Nexmux 不重复定义表、实体、服务或接口**；控制台对应页面直接复用框架能力/UI 或通过框架服务读写。
2. **表数量可控、单表不过宽**：
   - 无独立查询需求的值对象/快照/子项（成员、规则、定价档位/时段、尝试、决策、价格快照、客户端策略规则等）内聚为 JSON 列，减少 join 与表数量；
   - 安全凭证/密钥数据（`nm_provider_credential`、`nm_client_app_key`）按安全/生命周期边界独立成表，避免主表过宽或敏感数据混放；请求正文明细默认不入库，`logContentPolicy=FULL` 时由 Runtime 写入本地明细日志文件，数据库只保留摘要与 `nm_request_log.detail_ref_json` 来源引用，避免 MySQL 大字段膨胀；
   - 不为一两个字段建"孤儿表"，也不把多个生命周期完全不同的实体揉进一张表。
3. **围绕查询与写入模式**：高频筛选/聚合维度保留标量列与索引；JSON 用于配置/快照/展示字段，不承担高频复杂过滤；统计走 `nm_metric_aggregate`，不直接全表解析 JSON 聚合。
4. **不可变快照优先**：路由发布版本（`nm_route_version`）、价格方案版本（`nm_price_book`）、请求计费快照（`nm_request_log.cost_json`）不可变，保证历史可追溯、回滚不影响历史。配置快照以内容 hash 标识，不设全局修订表。
5. **全局平台表**：Nexmux 业务表为平台级全局表，实体继承 Comlino 全局基类（`BaseEntity`/`AuditableEntity`），**不声明** `tenant_id`/`workspace_id`/`project_id` 作用域字段；路由使用 `dataScope: { require: 'none', reason }` + `globalRepository` 显式过滤。未来如需多租户，再显式改用相应作用域基类并走 `ScopeAccessHandler`/`VerifiedDataScope` 评估，不在全局表上预留作用域字段。

### 1.2 关键建模决策与理由（设计问答）

#### Q1：为什么不再设「逻辑模型/model 表」？ModelCatalog 存在哪里？

- **ProviderModel（`nm_provider_model`）就是供应商的模型目录条目，也是实际可调用单元**：所属 `nm_provider`、`upstream_model_id`、`model_family`（跨供应商聚合键）、展示/上下文/能力/默认参数等目录元数据、成本定价引用与启用状态。
- **ModelCatalog 是只读聚合视图，不是实体/表**：按 `nm_provider_model.model_family`（如 `openai:gpt-4o`）分组，把多个供应商的同一型号聚合展示、统计，并作为默认参数模板的参考来源；不保存全局模型主数据，也不参与选路。
- **路由直连 ProviderModel**：`nm_route.config_json.members[]` 直接引用 `providerModelId`；同一型号由多个供应商提供，就是路由配置多个成员。选路只在路由层发生一次。因此不建 `model` 表、`model_catalog` 表，也没有 `nm_provider_model.model_id` 绑定字段。
- 结论（B 方案）：**ModelCatalog = 按 `model_family` 聚合的 `nm_provider_model` 目录视图**；供应商目录同步/上下架只改 `nm_provider_model`，不影响路由对外 `alias`。跨供应商的统一展示名/默认参数可用 `model_family` 约定 + 路由/成员覆盖 + 从同型号实例复制默认值实现，无需新增主数据表。

#### Q2：模型定价怎么定？为什么不再强制统一在“逻辑模型”上？

- **成本价与售价分离**：
  - **成本价**属于实际接入的供应商模型：`nm_provider_model.cost_price_book_code` 引用 `COST` 价格方案，`cost_rate` 作为该来源的调整倍率；不同供应商/中转/账号可不同，用于成本核算与毛利。
  - **对客售价**属于对外模型（路由）并可被网关覆盖：`nm_route.config_json.pricing.sellPriceBookCode` 是默认售价方案，成员可用 `sellPriceBookCode` 覆盖；**网关层**可在 `nm_client.config_json.billingPolicy.sellPriceBookCode` 挂载独立售价方案（优先级最高）并配置 `billingMultiplier` 计费倍率；多个路由/成员/网关引用同一个 `SELL` 价格方案即可实现“统一对外售价”，也可以各自不同。
- **售价支持金额与积分两种计费单位**：`nm_price_book.pricing_unit = CURRENCY | CREDIT`。`COST` 方案只允许 `CURRENCY`（按币种/1M tokens）；`SELL` 方案可为 `CURRENCY`，也可为 `CREDIT`（档位数值表示“每 1 积分可兑换的 Token 数”，即 tokens per credit，支持输入/输出/缓存读写分别设置兑换比例）。
- `nm_price_book` 是版本化不可变价格表（计费单位、档位、时段倍率、币种、生效时间，`purpose=COST|SELL`），替换原 `model_price`。同一 `code` 可有多版本，快照取 ACTIVE 版本；改价生成新版本并激活。
- 计费证据链：请求开始时把实际命中的成本/售价方案 code、version、档位、倍率写入 `nm_request_log.cost_json`；后续改价或切换供应商不影响历史，不依赖单独的逻辑模型定价。
- 因此不再有“平台统一价必须挂在逻辑模型”的假设：**统一售价是可选配置（共享 SELL 价格方案），供应商成本差异天然保留在 `nm_provider_model`**。

#### Q3：`nm_price_book` 是做什么的？跟谁关联、在哪使用、为什么单独定义？

- **定位**：价格方案（版本化价格表），不是模型目录，也不存模型身份/能力。一行是一个不可变版本，包含两个独立分类字段：`price_domain`（业务定价领域，如 `MODEL_GATEWAY`）与 `purpose`（`COST` 成本 / `SELL` 对客售价），以及币种、生效时间、分档单价与时段倍率。详见 §4.2。
- **`code` / `version` 是什么**：`nm_price_book.code` 是**价格方案自身**的业务编码（如 `cost-openai-o4-mini`、`sell-o4-mini`），与 `nm_provider.code`、`nm_route.code`、模型/型号编码是不同命名空间，互不复用；`version` 是同一 `code` 内递增的版本号。`nm_provider_model` 和路由/成员只保存 `nm_price_book.code`，不保存 version；ACTIVE version 由快照解析时确定，请求计费时把 `code + version` 写入 `nm_request_log.cost_json`。
- **跟谁关联、如何关联**：不挂逻辑模型（已无 `model` 表），也不在业务表保存 `price_book_id`；业务表保存稳定的方案 `code`，解析时按 `price_domain + purpose + code` 取 ACTIVE 版本：
  - `nm_provider_model.cost_price_book_code` → `price_domain=MODEL_GATEWAY` + `purpose=COST` 方案：每个供应商模型实例选择自己的成本方案，可叠加 `cost_rate` 调整倍率；同一 COST 方案可被多个模型实例复用；
  - `nm_route.config_json.pricing.sellPriceBookCode`（路由默认）/ 成员 `sellPriceBookCode`（成员覆盖）→ `price_domain=MODEL_GATEWAY` + `purpose=SELL` 方案：多个路由/成员共享同一 SELL code 即统一对外售价，也可各自使用不同方案；
  - `nm_client.config_json.billingPolicy.sellPriceBookCode`（网关级覆盖）+ `billingMultiplier`（网关级计费倍率）→ `price_domain=MODEL_GATEWAY` + `purpose=SELL` 方案：同一网关下所有请求使用网关挂载的售价方案/倍率（若未配置 code 则继承路由/成员方案，倍率默认 1）；实现“每个网关挂载不同定价与计费策略”；
  - 关联为领域层逻辑关联（非物理 FK）：保存 code 而非 `price_book_id`，升版/改价时不需要批量改引用；`nm_request_log.cost_json` 记录请求实际命中的 code + version、来源（`GATEWAY_POLICY|ROUTE_MEMBER|ROUTE`）、`billingMultiplier`、`billingUnit` 与换算快照，形成证据快照。

```text
nm_provider_model.cost_price_book_code ──(domain=MODEL_GATEWAY + purpose=COST + code)──▶ nm_price_book（解析 ACTIVE 版本）
route.pricing.sellPriceBookCode / members[].sellPriceBookCode ──(domain=MODEL_GATEWAY + purpose=SELL + code)──▶ nm_price_book（解析 ACTIVE 版本）
nm_client.config_json.billingPolicy.sellPriceBookCode ──(domain=MODEL_GATEWAY + purpose=SELL + code，最高优先级)──▶ nm_price_book
nm_request_log.cost_json ──(记录 priceDomain + cost/sell priceBookCode + version + source + multiplier 快照，不建 FK)──▶ 请求时实际使用的价格
```

- **在哪里使用**：
  1. 供应商模型配置：选择成本方案与 `cost_rate`，用于成本口径展示与计算；
  2. 路由编辑/成员配置：选择默认售价方案或成员覆盖售价方案，发布时随 `nm_route_version.snapshot_json` 固化引用；
  3. 配置快照：`SnapshotBuilder` 解析所有被引用 code 的 ACTIVE 版本，写入 `priceBooks`；
  4. 运行时计费：命中供应商模型后按 COST 方案计算成本；售价按 **网关 `billingPolicy.sellPriceBookCode` > 路由成员 `sellPriceBookCode` > 路由 `pricing.sellPriceBookCode`** 解析 SELL 方案；金额模式计算 `billed = 金额 × billingMultiplier`、`margin = billed - cost`；积分模式计算 `billed（积分）=（Σ 各类 Tokens ÷ 对应 tokensPerCredit）× 时段倍率 × billingMultiplier`，`margin=null`（成本为币种、计价为积分，不做跨单位相减）；全部固化到 `nm_request_log.cost_json`；
  5. 成本/用量/调用日志页面：按请求快照展示价格版本与毛利，不反查“当前最新价”。
- **为什么单独定义**：
  1. **复用**：同一 SELL 方案被多个路由/成员共享，同一 COST 方案可被多个供应商模型复用；放在 provider 或 route 的 JSON 里会复制多份、调价不一致；
  2. **版本化与证据链**：调价新建版本并激活，已发布版本不可修改；请求按开始时版本计费，历史可复核/对账；
  3. **成本与售价解耦**：供应商成本各自不同（COST 方案 + `cost_rate`），对外售价可统一也可差异化（共享/不同 SELL 方案），不强行绑在某个“逻辑模型”上；
  4. **结构稳定**：档位、时段倍率、币种、生效时间集中校验并由一套 `PricingResolver` 解析，避免在 `nm_provider`/`nm_route` 配置 JSON 中各自定义价格结构。
- **不同业务领域如何区分**：`price_domain` 标识定价所属业务领域，`purpose` 标识该领域内的成本/售价，两者正交。当前模型网关领域为 `MODEL_GATEWAY`（供应商模型成本与路由售价都属它）；后续工具调用 `TOOL_INVOKE`、插件服务 `PLUGIN_SERVICE` 等领域各自使用独立 `price_domain` 与独立定价配置，不混入模型 token 计价。`PricingResolver.resolve(priceDomain, purpose, code)` 统一校验领域与用途。
- **约束**：`nm_provider_model` 只能引用 `price_domain=MODEL_GATEWAY` 且 `purpose=COST` 的方案，路由/成员/网关 `billingPolicy` 只能引用 `price_domain=MODEL_GATEWAY` 且 `purpose=SELL` 的方案；`pricing_unit=CREDIT` 仅允许用于 `SELL` 方案（`COST` 仅 `CURRENCY`）；金额模式下成本与售价必须同币种，积分模式只要求成本方案为币种计费用于成本核算；`code` 在所有领域内全局唯一，同一 `code` 的版本共享同一 `price_domain` 与 `purpose`；同 code 仅一个 ACTIVE；被引用中的方案不可删除，可停用/归档历史版本。

#### Q4：路由和模型成员关系为什么直接放路由里，不单独建 `route_member` 表？

- 路由是成员关系的**聚合根**：成员直接指向 `nm_provider_model`（`providerModelId`），权重、优先级、顺序、角色（主/备/成员）、启用状态、售价方案覆盖等只在路由上下文内有意义，总是随路由整体读取/编辑/发布。
- 因此路由当前草稿的成员列表内聚在 `nm_route.config_json.members[]`；发布时快照写入 `nm_route_version.snapshot_json`（保证历史版本可回滚/diff），Runtime 从快照读取成员，不查成员表。
- **路由包含哪些模型**：`nm_route.config_json.members[]`（`providerModelId/providerCode/modelFamily/upstreamModelId`、成员角色、权重、优先级、顺序、状态、覆盖参数/售价方案覆盖）即完整答案；路由详情页/发布快照直接读取该 JSON。
- **供应商模型停用/删除时的路由引用校验**：由领域服务读取路由快照/路由配置（路由数量有限，且已有配置快照缓存）检查 `providerModelId` 引用；**不为此建纯关联表**（避免双写与 join）。
- `nm_route_version` 单独保留：它承载不可变发布快照、版本历史、回滚与 diff，是发布审计/运行时快照来源，和"当前草稿成员列表放路由内"不冲突。

#### Q5：配额用量窗口为什么要单独表？直接放客户端配置里不行吗？

- **不能放客户端配置**：客户端配置是低频修改的配置数据（`nm_client.config_json`，随配置快照发布、需审计），而配额/限流用量窗口是**每请求高频变化的运行时状态**；写入配置 JSON 会导致配置版本频繁变化、并发竞争、审计/快照噪声，且多实例无法共享。
- **单实例默认不落表**：单实例/单机部署的限流/配额窗口由进程内计数器维护（零额外依赖、快速启动），重启后由 `nm_request_log` 重算/重建近似值；历史用量/对账/报表从 `nm_request_log` 与 `nm_metric_aggregate` 计算。
- **多实例共享用最小 DB 计数表**：不引入 Redis 等中间件；多实例共享限流/配额时使用单表 `nm_limit_counter` 做原子计数（窗口键 + 过期时间），短生命周期、按 TTL 清理，不存规则定义/历史账单。
- 结论：不建 `quota_window_snapshot` 历史快照表；客户端配置只保留规则定义；单实例用量窗口在内存，多实例在 `nm_limit_counter`；报表/对账仍走请求日志与聚合表。

#### Q6：客户端数据怎么分？为什么 Key 单独存？

- 客户端数据分三类：
  1. **主数据**：`nm_client`（id、code、name、客户名、网关类型/描述、状态、有效期、时间戳）——稳定标识与查询过滤；
  2. **配置数据**：`nm_client.config_json`（`externalProtocols`、`externalPath`、`allowModelList`、`routeGrants`、`quotaRules`、`rateLimitRules`、`billingPolicy`（`sellPriceBookCode`/`billingMultiplier`）、扩展选项）——低频修改、随网关整体保存/发布、参与审计与配置快照，没必要为规则单独拆表（`client_policy_rule` 合并进来）；
  3. **Key 数据**：`nm_client_app_key` 独立表——一个网关多个 AppKey、Secret 仅存哈希/提示、独立轮换/吊销/过期/最近使用，安全敏感且变更频率/生命周期与配置不同，必须独立存储；
  4. 网关模板 `nm_client_template` 仍独立（可复用的配置快照，不含密钥，创建网关时复制）。
- 这样客户端域只有 3 张表：`nm_client`、`nm_client_app_key`、`nm_client_template`。

#### Q7：外观与服务设置为什么不用自己的表？

- 直接使用 Comlino 框架 **Settings** 能力（框架设置表 + 服务/API），按 key 保存 Nexmux 业务设置：
  - 服务设置：`nexmux.service.timezone/language/displayName/currency/currencyDecimals/tokenDisplay/dateFormat/timeFormat/logContentPolicy/logRetentionDays/detailLogRetentionDays/liveMonitorMode/defaultRequestTimeoutMs/upstreamConnectTimeoutMs/debugEnabled/debugDailyQuota` 等（可按分组键或单 key JSON）；
  - 外观与导航：`nexmux.appearance`（Pactor Appearance 配置：colorMode/theme/density/font/navigation 等）。
- Nexmux 不再建 `service_setting` / `appearance_setting` 表；运行时快照与页面通过框架 Settings 服务读取（可缓存），修改走框架 Settings API/审计；Nexmux 只保留 `nm_plugin_instance`（插件配置/授权状态），不建设置修订表。

### 1.3 通用字段规范（遵循 Comlino 库表结构规范）

| 项 | 约定 |
| --- | --- |
| 表名 | 所有业务表统一使用 **`nm_` 前缀** + snake_case（如 `nm_provider`、`nm_provider_model`、`nm_request_log`）；实体 `tableName`、迁移 DDL 与文档保持一致 |
| 主键 | **业务命名主键**，禁止裸 `id`：每个实体声明 `<entity>_id`（如 `provider_id`、`route_id`、`app_key_id`）；类型 `varchar(32)`（`FIELD_LENGTH.id`）；值为 `<3 位前缀>_<12 位 Base36 Snowflake>`（生成 16 位），每个实体覆写唯一 3 位 `static idPrefix()`（`prv_` provider、`pcr_` provider_credential、`pmd_` provider_model、`pbr_` price_book、`rte_` route、`rts_` route_version、`clt_` client、`cak_` client_app_key、`ctp_` client_template、`rlg_` request_log、`mag_` metric_aggregate、`lmc_` limit_counter、`alr_` alert_rule、`ale_` alert_event、`pin_` plugin_instance） |
| 外键/引用 | 引用列使用 `<entity>_id` 命名，`varchar(32)`，按查询需要建索引；使用应用层逻辑关联（不建物理 FOREIGN KEY），删除/停用前服务层校验引用 |
| 业务编码 | `nm_provider.code`、`nm_route.code`、`nm_route.alias`、`nm_client.code`、`nm_client_template.code` 唯一索引；`nm_price_book` 以 `(code, version)` 唯一（`code` 全局唯一，版本共享 `price_domain/purpose`）；业务编码独立于主键 |
| 时间 | 逻辑 UTC 时间；方言映射：SQLite `datetime`、MySQL `datetime(3)`、PostgreSQL `timestamptz`；`created_at/updated_at` 由实体基类维护；业务时间显式命名 |
| 布尔 | 逻辑布尔；方言映射：SQLite `integer(0/1)`、MySQL `tinyint(1)`、PostgreSQL `boolean` |
| 审计列 | 配置实体带 `created_by/updated_by/created_at/updated_at`（由可信上下文写入）；实际审计记录由框架 Audit 负责 |
| 金额/Token | 金额 `DECIMAL(20,8)` + `currency`；Token `BIGINT`；延迟 `INT` 毫秒；Decimal.js 计算 |
| 字符串长度 | **只能是 2 的幂**（`8/16/32/64/128/256/512/1024`；即 `FIELD_LENGTH`），不使用 40/80/160 等任意长度；主键/外键固定 32 |
| 状态/枚举 | 短稳定字符串枚举；业务错误码在 `domain/status` 定义（`defineCodes`），与持久化状态分离 |
| JSON | 逻辑 JSON；方言映射：SQLite `TEXT`、MySQL `JSON`、PostgreSQL `jsonb`（应用层统一序列化）；Zod 校验 + `schema_version` |
| 索引命名 | 遵守各方言长度上限（MySQL 64、PostgreSQL 63），不冲突；全文/引擎特有特性不使用 |
| 删除 | 不做通用 `deleted_at` 软删除列：有引用对象优先停用（业务状态 `DISABLED`），删除前服务层校验引用，确认无引用后物理删除并写框架审计；影响运行时的写入触发配置快照重建/失效（不设全局配置修订号/表） |
| 并发控制 | 配置实体使用 `updated_at` 比较条件更新（`UPDATE ... WHERE <id> = ? AND updated_at = ?`，影响 0 行返回 409 `RESOURCE.VERSION_CONFLICT`）；`nm_route_version.version`/`nm_price_book.version` 是业务版本号，不充当并发锁；事务内多步写入整体回滚 |

### 1.4 复用 Comlino 基础框架（不建表、不定义实体/接口）

| 能力 | 框架提供 | Nexmux 使用方式 | Nexmux 不做 |
| --- | --- | --- | --- |
| 用户管理 | Admin IAM Identity/User、CRUD、状态、密码重置、首次改密 | 「系统 → 用户」复用框架页面/接口；业务表只记录操作者 id | 不建 user/密码表，不写用户 API |
| 角色与权限 | IAM Role/Grant/Binding/ResourceCatalog/会话角色 | 资源码注册到框架 ResourceCatalog；角色/授权/成员页面复用框架接口 | 不建 role/grant/binding 表，不重复实现授权 |
| 登录日志 | LoginAudit | 「系统 → 登录日志」复用框架查询/页面 | 不建 login_log 表/接口 |
| 操作审计（访问日志） | Audit（含变更前后/差异/上下文） | 「系统 → 访问日志」复用框架页面/API；Nexmux 写操作调用框架审计服务提交脱敏事件 | 不建 audit 表/审计接口 |
| 服务设置 / 外观设置 | Settings（框架设置表与服务） | 以 `nexmux.service.*` / `nexmux.appearance` 等 key 读写；可缓存进配置快照 | 不建 `service_setting` / `appearance_setting` 表 |
| 会话认证 | Admin 身份会话/Cookie/密码策略 | 登录与控制台鉴权复用 | 不重复实现认证体系 |

> 当前第一阶段 mock 中的 `/api/d/iam-*`、`audit-*`、`users`、`service-settings`、`appearance-settings` 等模拟接口仅用于页面原型；目标实现替换为 Comlino 框架能力（或薄适配层调用框架 Settings/IAM/Audit，不建重复表）。

## 2. 表清单与分组（共 15 张业务表）

| 域 | 表 | 主键 | 说明 |
| --- | --- | --- | --- |
| Provider（3） | `nm_provider` | `provider_id` | 供应商主数据与连接/高级配置（`advanced_json`） |
| | `nm_provider_credential` | `credential_id` | 供应商凭证（密文/提示/权重/轮换状态），安全敏感独立 |
| | `nm_provider_model` | `provider_model_id` | 供应商模型目录/模型实例（`model_family` 聚合键、目录元数据/默认参数、成本定价引用）；路由成员直接引用 |
| Pricing（1） | `nm_price_book` | `price_book_id` | 价格方案版本（`price_domain` 业务定价领域 + `COST`/`SELL` 用途，档位/时段倍率内聚 JSON，单表版本化；被 `nm_provider_model` / `nm_route` 按 code 引用） |
| Route（2） | `nm_route` | `route_id` | 路由主数据 + 当前配置（`config_json` 含成员/规则/意图/策略/调度/上下文/会话/内容处理/售价方案引用） |
| | `nm_route_version` | `route_version_id` | 不可变发布快照（含成员/规则）与变更摘要，用于发布/回滚/历史 |
| Access（3） | `nm_client` | `client_id` | 网关主数据 + 配置（`config_json` 含路由授权/配额/限流规则/定价与计费策略 `billingPolicy`） |
| | `nm_client_app_key` | `app_key_id` | AppKey key 数据（哈希/提示/状态/过期/轮换），独立安全存储 |
| | `nm_client_template` | `client_template_id` | 网关模板（配置快照 JSON，不含密钥） |
| Ops / 计费（2） | `nm_request_log` | `request_log_id` | 请求日志/用量/费用/追踪（核心标量 + `subject/usage/cost/trace/meta/detailRef` JSON；明细正文不落库） |
| | `nm_metric_aggregate` | `metric_aggregate_id` | 指标预聚合（minute/hour/day × 维度） |
| Runtime（1） | `nm_limit_counter` | `counter_id` | 多实例共享限流/配额窗口计数（原子计数、带 `expires_at` 清理；单实例默认用内存不写表） |
| Monitor（2） | `nm_alert_rule` | `alert_rule_id` | 告警规则 |
| | `nm_alert_event` | `alert_event_id` | 告警事件/状态/通知摘要；`alert_rule_id` 关联规则 |
| Plugin（1） | `nm_plugin_instance` | `plugin_instance_id` | 插件实例配置（非敏感）/secret 引用/授权状态/生命周期 |

> 已按问题收敛：无 `config_revision`/配置修订表（配置快照按内容 `snapshotHash` 标识，运行时轮询/事件比对 hash 原子切换）；无 `model`/`model_catalog`（ModelCatalog 为 `nm_provider_model` 按 `model_family` 的只读聚合视图）、无 `model_price`（由 `nm_price_book` 替代）、无 `route_member`（成员进 `nm_route.config_json`）、无 `client_policy_rule`（规则进 `nm_client.config_json`）、无 `quota_window_snapshot` 历史快照表（单实例窗口在内存，多实例共享计数用最小表 `nm_limit_counter`，按 TTL 清理）、无 `service_setting`/`appearance_setting`（框架 Settings）、无自建 IAM/Audit/Login 表。所有业务表主键均为业务命名 `*_id`，不使用裸 `id`。

## 3. 实体关系概览

```mermaid
erDiagram
  nm_provider ||--o{ nm_provider_credential : has
  nm_provider ||--o{ nm_provider_model : "catalog entries"
  nm_price_book ||--o{ nm_provider_model : "cost pricing (by code)"
  nm_route ||--o{ nm_route_version : versions
  nm_price_book ||--o{ nm_route : "sell pricing (by code)"
  nm_client ||--o{ nm_client_app_key : owns
  nm_client_template ||--o{ nm_client : "instantiated as (optional)"
  nm_client ||--o{ nm_request_log : receives
  nm_route ||--o{ nm_request_log : "routes (denormalized)"
```

> `nm_route.config_json.members[]` 以 `providerModelId` 引用 `nm_provider_model`（JSON 内引用，不建关联表）；`model_family` 用于跨供应商的模型目录聚合。

## 4. 实体明细

### 4.1 Provider 域

> **初始数据与模板来源**：全新安装/初始化不写入任何 `nm_provider`、`nm_provider_model`、`nm_provider_credential` 记录，迁移/启动不预置供应商，也不新建供应商模板表。常用供应商定义（`ProviderTemplate`）由已安装的供应商插件（官方 `plugins/providers/default-providers/`，一个插件可含多个供应商）在注册表中提供；用户从模板创建供应商时才把模板默认值复制到 `nm_provider`/可选的 `nm_provider_model`，`source_template` 仅记录模板 code 的逻辑引用，模板后续升级不改写已有实例。

#### `nm_provider`

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `provider_id` | varchar(32) | PK | 供应商主键（前缀 `prv_`） |
| `code` | varchar(64) | UNIQUE | 供应商标识（`openai`/`relay-acme`） |
| `name` | varchar(128) | NOT NULL | 名称 |
| `icon` | varchar(128) | | 图标标识 |
| `category` | varchar(32) | INDEX | `vendor`/`cloud`/`relay`/`local`/`custom` |
| `description` | varchar(512) | | 描述 |
| `protocol` | varchar(64) | NOT NULL | 默认协议 |
| `base_url` | varchar(512) | NOT NULL | 上游 Base URL |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `key_status` | varchar(16) | | `pending` / `configured` / `invalid` |
| `available` | tinyint(1) | | 可用状态（派生快照） |
| `health_status` | varchar(16) | | `healthy`/`degraded`/`down`/`unknown` |
| `health_checked_at` / `models_synced_at` | datetime(3) | | 健康检查/目录同步时间 |
| `source_template` | varchar(64) | | 来源供应商库模板 code（模板由供应商插件提供，仅逻辑引用，不建并列表） |
| `advanced_json` | json | | 高级配置：协议能力、默认参数、路由容错、限额费用、请求头/透传/UA、代理/隐私脱敏、订阅授权选项等 |
| `created_by` / `updated_by` / `created_at` / `updated_at` | varchar(64)/varchar(64)/datetime(3)/datetime(3) | | 通用（受信上下文赋值；全局表无 tenant_id 作用域列） |

索引：`uk_provider_code(code)`、`idx_provider_status(status)`、`idx_provider_category(category)`。

#### `nm_provider_credential`

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `credential_id` | varchar(32) | PK | 凭证主键（前缀 `pcr_`） |
| `provider_id` | varchar(32) | INDEX, 逻辑 FK | 供应商 |
| `name` | varchar(128) | | 凭证名称 |
| `secret_cipher` | text | NOT NULL | 加密后的 API Key/Secret（AES-256-GCM；主密钥/KMS/框架 Secret 保护） |
| `secret_hint` | varchar(16) | | 掩码提示（末 4 位） |
| `key_version` | int | | 加密/轮换版本 |
| `weight` | int | | 权重（默认 100） |
| `priority` | int | | 优先级（可空） |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` / `INVALID` |
| `expires_at` / `last_used_at` / `last_verified_at` | datetime(3) | | 过期/最近使用/校验 |
| `extra_json` | json | | 非敏感扩展（账号标识、订阅状态摘要、授权元数据等） |

索引：`idx_pcred_provider_status(provider_id, status)`。订阅型供应商的 OAuth 访问/刷新令牌属于 Key/凭证数据，加密存于 `secret_cipher`（或框架 SecretStore 引用 + `extra_json` 元数据），不另建订阅账号表。

#### `nm_provider_model`（供应商模型目录 / 模型实例）

> 一个 provider 的 `nm_provider_model` 集合就是该供应商的模型目录；不存在独立 ModelCatalog 表。权重/优先级/角色/成员状态属于路由成员，不放在本表。

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `provider_model_id` | varchar(32) | PK | 供应商模型实例主键（前缀 `pmd_`；路由成员引用） |
| `provider_id` | varchar(32) | INDEX, 逻辑 FK | 供应商 |
| `upstream_model_id` | varchar(256) | NOT NULL | 上游模型 ID（`o4-mini`、`claude-sonnet-4-20250514`） |
| `model_family` | varchar(256) | INDEX, NOT NULL | 跨供应商模型型号聚合键（如 `openai:gpt-4o`）；ModelCatalog 只读视图按它分组，非外键 |
| `display_name` | varchar(256) | | 展示名 |
| `series` | varchar(64) | | 产品系列展示 |
| `context_window` | int | | 上下文窗口 |
| `max_output` | int | | 最大输出 |
| `enabled` | tinyint(1) | | 目录条目启用/可被路由选用 |
| `is_custom` | tinyint(1) | | 手动添加 |
| `synced_at` | datetime(3) | | 最近同步 |
| `config_json` | json | | 目录属性与单模型设置：模态/能力/推理档位/默认参数 `defaultParams`/目录参考价格/列名/图片输入/思考等级/请求头/系统提示词等 |
| `cost_price_book_code` | varchar(64) | INDEX, 可空 | 成本价格方案 code（`nm_price_book.purpose=COST`，按 ACTIVE 版本解析；空=未定价） |
| `cost_rate` | decimal(12,4) | | 成本调整倍率（相对成本方案，默认 1；表达中转/账号差异） |
| `created_at` / `updated_at` | datetime(3) | | 通用 |

唯一索引：`uk_pmodel_provider_upstream(provider_id, upstream_model_id)`；查询索引：`idx_pmodel_provider_enabled(provider_id, enabled)`、`idx_pmodel_family_enabled(model_family, enabled)`、`idx_pmodel_cost_book(cost_price_book_code)`。

### 4.2 Pricing 域

> `nm_price_book` 与业务表按 **`price_domain + purpose + code`** 逻辑关联（非物理 FK）：`nm_provider_model.cost_price_book_code` 指向 `MODEL_GATEWAY + COST` 方案；`nm_route.config_json.pricing.sellPriceBookCode`、成员 `sellPriceBookCode` 与网关 `nm_client.config_json.billingPolicy.sellPriceBookCode` 指向 `MODEL_GATEWAY + SELL` 方案。关联说明、`code/version` 含义、优先级与领域隔离见 §1.2 Q2/Q3。

#### `nm_price_book`（价格方案版本）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `price_book_id` | varchar(32) | PK | 价格方案版本主键（前缀 `pbr_`） |
| `code` | varchar(64) | NOT NULL | 价格方案业务编码（跨版本稳定，如 `sell-o4-mini`、`cost-openai-o4-mini`）；业务表引用的就是这个 code |
| `name` | varchar(128) | | 方案名称 |
| `price_domain` | varchar(32) | INDEX | **业务定价领域**：`MODEL_GATEWAY`（模型网关；当前）、`TOOL_INVOKE`（工具调用，预留）、`PLUGIN_SERVICE`（插件服务，预留）等；同 code 版本共享 |
| `purpose` | varchar(8) | INDEX | **领域内用途**：`COST`（成本，供 `nm_provider_model.cost_price_book_code` 引用）/ `SELL`（对客售价，供路由/成员 `sellPriceBookCode` 引用） |
| `version` | int | | 版本号（同 code 内递增） |
| `status` | varchar(16) | INDEX | `DRAFT` / `ACTIVE` / `ARCHIVED` |
| `pricing_unit` | varchar(16) | NOT NULL, DEFAULT `CURRENCY` | **计费单位**：`CURRENCY`（档位=币种/1M tokens）/ `CREDIT`（档位=每 1 积分可兑换的 Token 数，仅 `SELL` 允许） |
| `currency` | varchar(8) | | `USD` / `CNY` / `EUR`（`CREDIT` 模式下为成本对照币种） |
| `effective_at` | datetime(3) | | 生效时间（UTC） |
| `tiers_json` | json | NOT NULL | 分档价格数组：`[{ "upto": 128000, "input": "2.5", "output": "10", "cacheRead": "1.25", "cacheWrite": null }]`（`upto=null` 表示 ∞；按 input_tokens 分档）。`pricing_unit=CURRENCY` 时数值为每 1M tokens 的币种单价；`pricing_unit=CREDIT` 时数值为每 1 积分可兑换的 Token 数（`input`/`output`/`cacheRead`/`cacheWrite` 分别设置且必须 > 0） |
| `time_rules_json` | json | | 时段倍率数组：`[{ "days":["MON",...], "start":"09:00", "end":"18:00", "multiplier":"1.2" }]`；空=全天标准价 |
| `note` | varchar(512) | | 变更说明 |
| `created_by` / `created_at` | varchar(64)/datetime(3) | | 通用 |

唯一索引：`uk_pbook_code_version(code, version)`；查询索引：`idx_pbook_domain_purpose_status(price_domain, purpose, status, effective_at)`。`code` 全局唯一（跨领域不重复），同 code 的版本共享同一 `price_domain` 与 `purpose`；已发布版本不可修改，调价新建版本并激活；同 code 仅一个 ACTIVE 版本进入快照。**与谁关联**：不直接关联逻辑模型（无 model 表），按 `price_domain + purpose + code` 被 `nm_provider_model`（`MODEL_GATEWAY/COST`）、`nm_route`/成员与 `nm_client.config_json.billingPolicy`（`MODEL_GATEWAY/SELL`）引用；请求开始时按 ACTIVE 版本固化到 `nm_request_log.cost_json`（记录 `priceDomain + cost/sell priceBookCode + version + sellPriceBookSource + billingUnit + billingMultiplier` 与换算快照）。

### 4.3 Route 域

#### `nm_route`（路由主数据 + 当前配置，含模型成员）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `route_id` | varchar(32) | PK | 路由主键（前缀 `rte_`） |
| `code` | varchar(64) | UNIQUE | 内部编码 |
| `name` | varchar(128) | NOT NULL | 名称 |
| `alias` | varchar(128) | UNIQUE | 对外模型 ID（客户端 model 字段） |
| `remark` | varchar(1024) | | 备注 |
| `type` | varchar(16) | | `single` / `pool` |
| `path` | varchar(256) | | 入口路径（如 `/v1/chat/completions`） |
| `protocol` | varchar(64) | | 对外协议 |
| `operation` | varchar(64) | | 操作（chat.completions/responses/embeddings） |
| `strategy` | varchar(32) | | 策略编码（FIXED/PRIORITY/WEIGHTED/BALANCED/CHEAPEST/FASTEST/FAILOVER/ROUND_ROBIN） |
| `status` | varchar(16) | INDEX | `DRAFT` / `ENABLED` / `DISABLED` |
| `config_json` | json | | 路由当前配置：`members[]`（直接引用供应商模型：`providerModelId/providerCode/modelFamily/upstreamModelId/memberRole/weight/priority/order/status/sellPriceBookCode?/override`）、`pricing`（默认售价方案 `sellPriceBookCode`）、`rules[]`（分发规则，目标为 `providerModelId`）、`intentModels[]`、`scheduling`、`context`、`session`、`modelList`、`content` 等（Zod schema） |
| `current_route_version_id` | varchar(32) | 逻辑 FK | 当前发布版本 id（`nm_route_version.route_version_id`） |
| `published_at` / `published_by` | datetime(3)/varchar(64) | | 最近发布 |
| `has_unpublished_changes` | tinyint(1) | | 草稿与发布版本差异标记 |
| `created_by` / `updated_by` / `created_at` / `updated_at` | varchar(64)/varchar(64)/datetime(3)/datetime(3) | | 通用（受信上下文赋值；全局表无 tenant_id 作用域列） |

索引：`uk_route_code(code)`、`uk_route_alias(alias)`、`idx_route_status(status)`。
> 路由成员/规则等全部随路由配置整体读写并进配置版本，不单独建 `route_member`/`route_rule` 表；成员引用校验（`providerModelId` 存在且启用）由服务层读取路由配置/快照完成。

#### `nm_route_version`（不可变发布版本）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `route_version_id` | varchar(32) | PK | 路由发布版本主键（前缀 `rts_`） |
| `route_id` | varchar(32) | INDEX, 逻辑 FK | 路由 |
| `version` | int | | 版本号（route 内递增） |
| `status` | varchar(16) | | `DRAFT` / `PUBLISHED` / `ARCHIVED` |
| `snapshot_json` | json | | 完整不可变快照：路由元信息 + `config_json`（含成员/规则/策略/售价方案引用等）+ 引用对象快照；Runtime 发布与回滚使用 |
| `change_summary` | varchar(512) | | 变更摘要 |
| `based_on_version` | int | | 基线版本（diff） |
| `created_by` / `created_at` / `published_at` | varchar(64)/datetime(3)/datetime(3) | | 通用 |

唯一索引：`uk_rver_route_version(route_id, version)`；索引：`idx_rver_route_status(route_id, status)`。

### 4.4 Access / Gateway 域

#### `nm_client`（网关主数据 + 配置）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `client_id` | varchar(32) | PK | 网关主键（前缀 `clt_`） |
| `code` | varchar(64) | UNIQUE | 网关标识 |
| `name` | varchar(128) | NOT NULL | 网关名称 |
| `customer_name` | varchar(128) | | 客户/渠道名称 |
| `gateway_type` | varchar(32) | | 网关类型（openai-chat/openai-responses/agent 等） |
| `gateway_type_label` | varchar(64) | | 类型展示 |
| `description` | varchar(512) | | 描述 |
| `external_protocols_json` | json | | 对外协议数组（openai-chat/openai-responses/anthropic-messages/openai-embeddings 等） |
| `external_path` | varchar(256) | | 对外路径（可选） |
| `allow_model_list` | tinyint(1) | | 是否允许 `/v1/models` 模型列表 |
| `config_json` | json | | 网关配置数据：`routeGrants[]`（路由授权：routeId/routeCode/enabled）、`quotaRules[]`（配额规则：quotaRuleId/name/status/quotaType/metric/limitValue/cycle/cycleConfig/mode）、`rateLimitRules[]`（限流规则：rateLimitRuleId/name/status/limitType/limitValue/burst/scope）、`billingPolicy`（网关级定价与计费策略：`sellPriceBookCode`（可选，覆盖路由/成员的 SELL 方案）+ `billingMultiplier`（正数倍率，默认 `1`））、`toolGrants[]`（运行时工具调用白名单：`*`/`pluginId:tool`/`{ toolId, enabled }`）、其他网关选项 |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `expires_at` | datetime(3) | | 有效期（NULL 长期） |
| `client_template_id` | varchar(32) | 逻辑 FK | 来源模板（可选） |
| `last_used_at` | datetime(3) | | 最近调用时间 |
| `created_by` / `updated_by` / `created_at` / `updated_at` | varchar(64)/varchar(64)/datetime(3)/datetime(3) | | 通用（受信上下文赋值；全局表无 tenant_id 作用域列） |

索引：`uk_client_code(code)`、`idx_client_status(status)`。
> 路由授权与配额/限流规则属于网关配置数据，随网关整体保存在 `config_json`（规则带内部业务 id 供快照/审计/指标使用）；写操作提交框架审计并触发配置快照刷新；不单独建 `client_policy_rule`/`client_route_grant` 表。配额/限流用量窗口不存配置：单实例在进程内内存维护，多实例使用 `nm_limit_counter` 共享计数（过期清理，不作为配置/历史账单）。

#### `nm_client_app_key`（AppKey key 数据）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `app_key_id` | varchar(32) | PK | AppKey 主键/对外可见 AppKey ID（前缀 `cak_`，如 `cak_...`）；不使用裸 id |
| `client_id` | varchar(32) | INDEX, 逻辑 FK | 所属网关 |
| `name` | varchar(128) | | 名称 |
| `secret_hash` | varchar(256) | NOT NULL | Secret 哈希（HMAC-SHA-256 + pepper） |
| `secret_hint` | varchar(16) | | 尾部提示 |
| `secret_version` | int | | 轮换版本 |
| `is_default` | tinyint(1) | | 默认 Key |
| `status` | varchar(16) | INDEX | `ACTIVE` / `REVOKED` / `EXPIRED` |
| `expires_at` / `last_used_at` | datetime(3) | | 过期/最近使用 |
| `last_used_ip` | varchar(64) | | 最近使用 IP |
| `created_by` / `created_at` / `rotated_at` / `revoked_at` | varchar(64)/datetime(3)/datetime(3)/datetime(3) | | 生命周期 |

索引：`idx_cak_client_status(client_id, status)`；主键 `app_key_id` 即对外 AppKey ID 查找键。Secret 明文只在创建/轮换响应出现一次。

#### `nm_client_template`（网关模板）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `client_template_id` | varchar(32) | PK | 网关模板主键（前缀 `ctp_`） |
| `code` | varchar(64) | UNIQUE | 模板标识 |
| `name` | varchar(128) | | 名称 |
| `description` | varchar(512) | | 描述 |
| `snapshot_json` | json | | 模板配置快照：网关基础字段（不含密钥）、对外协议/路径、路由授权、配额/限流规则定义 |
| `created_by` / `created_at` / `updated_at` | varchar(64)/datetime(3)/datetime(3) | | 通用 |

### 4.5 Ops / 计费域

#### `nm_request_log`（请求日志主表）

> 单表承载请求级日志、用量、费用与执行追踪：请求级一行；尝试/决策/计费快照为请求内子结构，内聚 JSON 避免多张高基数子表与 join；高频筛选/聚合维度保留标量列/索引。**明细正文不落库**：`logContentPolicy=FULL` 时由 Runtime 写本地明细日志文件，数据库仅在 `detail_ref_json` 保存来源引用（节点、文件、到期时间等），过期由独立任务清理文件，`nm_request_log` 行仍保留来源记录、摘要、成本与聚合依据；详情不可用/已过期由引用状态与文件存在性判断，不做跨表大字段存储。

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `request_log_id` | varchar(32) | PK | 请求日志主键（前缀 `rlg_`） |
| `request_id` | varchar(64) | UNIQUE | 请求追踪/业务 ID（如 `req_...`，独立于主键） |
| `trace_id` | varchar(64) | INDEX | W3C trace id |
| `source` | varchar(16) | INDEX | `GATEWAY` / `DEBUG` / `SIMULATE` / `PLUGIN` |
| `client_id` | varchar(32) | INDEX, 逻辑 FK | 网关 id（可空） |
| `app_key_id` | varchar(32) | INDEX, 逻辑 FK | AppKey id（非密钥） |
| `route_id` | varchar(32) | INDEX, 逻辑 FK | 路由 id（可空） |
| `route_code` | varchar(64) | INDEX | 路由编码（聚合维度） |
| `provider_model_id` | varchar(32) | INDEX, 逻辑 FK | 实际命中的供应商模型实例 id（可空） |
| `model_family` | varchar(256) | INDEX | 模型型号聚合键（统计/目录维度，可空） |
| `provider_id` | varchar(32) | INDEX, 逻辑 FK | 最终命中供应商 id |
| `protocol_in` / `protocol_out` | varchar(64) | | 入站/出站协议 |
| `operation` | varchar(64) | | chat.completions / responses / embeddings |
| `stream` | tinyint(1) | | 是否流式 |
| `status` | varchar(16) | INDEX | `SUCCESS` / `ERROR` / `UNFINISHED` / `CANCELLED` |
| `http_status` | int | | 返回 HTTP 状态码 |
| `error_code` | varchar(64) | INDEX | 规范化错误码（`NMX_*`/上游映射码） |
| `error_type` | varchar(64) | | 错误分类 |
| `latency_ms` | int | | 端到端耗时 |
| `ttft_ms` | int | | 首 token 延迟（可空/0） |
| `attempts` | int | | 上游尝试次数 |
| `failover` | tinyint(1) | INDEX | 是否发生切换 |
| `input_tokens` / `output_tokens` / `total_tokens` | bigint | | Token 用量（cache 等明细在 `usage_json`） |
| `cost` / `billed` | decimal(20,8) | | 成本 / 计费（毛利在 `cost_json`） |
| `currency` | varchar(8) | | 币种 |
| `priced` | tinyint(1) | INDEX | 是否成功定价（未定价单列） |
| `requested_at` / `completed_at` | datetime(3) | `requested_at` INDEX | 请求/完成时间（UTC） |
| `session_id` | varchar(128) | INDEX | 会话 id（可空） |
| `agent` | varchar(128) | INDEX | Agent 名（可空） |
| `project` | varchar(128) | | 项目标识（可空） |
| `subject_json` | json | | 主体/路由/模型/供应商展示快照：clientCode/clientName、routeName/routeAlias/routeVersionId、requestedModel、resolvedProviderModel、providerCode/providerName、gatewayEntrance、routeGroupName 等 |
| `usage_json` | json | | 用量扩展：`usageSource(UPSTREAM|ESTIMATED)`、`cacheReadTokens/cacheWriteTokens`、模型侧原始 usage 摘要 |
| `cost_json` | json | | 计费/定价快照：`priceDomain/costPriceBookCode/costPriceVersion/costRate/sellPriceBookCode/sellPriceVersion/sellPriceBookSource(GATEWAY_POLICY\|ROUTE_MEMBER\|ROUTE)/billingUnit(CURRENCY\|CREDIT)/billingMultiplier/pricingUnit/effectiveAt/tierIndex/tier/tokensPerCredit(积分模式)/timeMultiplier/formulaVersion(v2\|v2-credit)/standardCost/cost/billed/margin/currency/pricingSnapshot/unpricedReason` 等（完整证据链；积分模式 `margin=null`、`billed` 为积分数值、`billedCredits` 同值） |
| `trace_json` | json | | 执行追踪：`attempts[]`（每次上游尝试：provider/providerModelId/modelFamily/credentialId/status/httpStatus/errorCode/latencyMs/ttftMs/upstreamRequestId/时间/错误摘要）、`decision`（strategy/ruleCode/ruleName/ruleSummary/ruleDetail/steps[]/matchedRuleId/candidates摘要/fallbackChain/outcome/summary）、`clientIp/userAgent` |
| `meta_json` | json | | 其他小型扩展元数据（不存正文/密钥） |
| `detail_ref_json` | json | | 明细日志来源引用（仅 `logContentPolicy=FULL`）：`storage`(`LOCAL_FILE`)/`nodeId`/`file`/`locator`（requestId/行号或本地索引）/`size`/`sha256`/`expiresAt`/`status`；不含正文；文件被清理/节点不可用时据此返回明细已过期/不可用 |

索引：`idx_rlog_time(requested_at)`、`idx_rlog_client_time(client_id, requested_at)`、`idx_rlog_route_time(route_code, requested_at)`、`idx_rlog_family_time(model_family, requested_at)`、`idx_rlog_provider_model_time(provider_model_id, requested_at)`、`idx_rlog_provider_time(provider_id, requested_at)`、`idx_rlog_status_time(status, requested_at)`、`idx_rlog_trace(trace_id)`、`idx_rlog_session(session_id, requested_at)`。分区/归档按时间。

#### `nm_metric_aggregate`（指标预聚合）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `metric_aggregate_id` | varchar(32) PK | 聚合记录主键（前缀 `mag_`） |
| `bucket` | varchar(8) | `MINUTE` / `HOUR` / `DAY` |
| `bucket_start` | datetime(3) INDEX | 时间桶起点（UTC；日桶按配置时区口径实现并测试） |
| `dimension_type` | varchar(16) | `OVERALL` / `MODEL` / `PROVIDER` / `GATEWAY` / `ROUTE` / `SESSION`；`MODEL` 以 `model_family` 为维度（跨供应商型号聚合） |
| `dimension_key` | varchar(128) | 维度标识（model_family/provider code/client code/route code/...） |
| `metrics_json` | json | 指标集合（requests/success/failures/latency_sum/latency_p95/ttft/tokens/cost/billed/...；金额为字符串化 decimal） |
| `updated_at` | datetime(3) | |

唯一索引：`uk_magg_bucket_type_key(bucket, bucket_start, dimension_type, dimension_key)`。

#### `nm_limit_counter`（多实例共享限流/配额计数）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `counter_id` | varchar(32) | PK（前缀 `lmc_`） |
| `counter_key` | varchar(256) | UNIQUE；运行时构造的维度键（规则 id + 维度/作用域 + 时间窗口起点；TPM/请求/配额等场景） |
| `used` | decimal(20,8) | 当前窗口已用量（points/token/请求数等，Decimal 字符串化写入） |
| `window_start` | datetime(3) | 窗口起点（UTC） |
| `expires_at` | datetime(3) | INDEX；窗口过期时间，过期行由清理任务物理删除 |
| `updated_at` | datetime(3) | 最后更新 |

唯一索引：`uk_limit_counter_key(counter_key)`；清理索引：`idx_limit_counter_expires(expires_at)`。仅在多实例共享限流/配额时启用；单实例默认进程内内存计数，不写此表。原子累加/预扣通过单条条件 UPSERT（`used = used + delta`）保证并发安全；不存规则定义、不做长期报表（报表走 `nm_request_log`/`nm_metric_aggregate`）。SQLite 本地 dev 单机场景仅单进程访问，也无需该表；多实例共享数据库（MySQL/PostgreSQL）时生效。

### 4.6 监控告警域

#### `nm_alert_rule`

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `alert_rule_id` | varchar(32) | PK | 告警规则主键（前缀 `alr_`） |
| `name` | varchar(128) | NOT NULL | 规则名称 |
| `metric` | varchar(64) | | 监控指标 |
| `operator` | varchar(16) | | 比较运算符 |
| `threshold` | decimal(20,8) | | 阈值 |
| `window_seconds` | int | | 评估窗口（秒） |
| `dimension_json` | json | | 维度过滤条件 |
| `severity` | varchar(16) | | 严重级别 |
| `enabled` | tinyint(1) | | 是否启用 |
| `notify_channels_json` | json | | 通知渠道配置 |
| `created_by` / `updated_by` / `created_at` / `updated_at` | varchar(64)/varchar(64)/datetime(3)/datetime(3) | | 通用（受信上下文赋值；全局表无 tenant_id 作用域列） |

#### `nm_alert_event`

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `alert_event_id` | varchar(32) | PK | 告警事件主键（前缀 `ale_`） |
| `alert_rule_id` | varchar(32) | INDEX, 逻辑 FK | 关联告警规则 |
| `fingerprint` | varchar(128) | INDEX | 事件指纹（去重/聚合） |
| `status` | varchar(16) | | `FIRING` / `RESOLVED` |
| `value` / `threshold` | decimal(20,8) | | 当前值 / 阈值 |
| `dimension_json` | json | | 触发维度 |
| `started_at` / `resolved_at` / `last_evaluated_at` | datetime(3) | | 生命周期时间 |
| `summary` | varchar(512) | | 摘要 |
| `notify_state_json` | json | | 通知状态：`{ firing?: AlertNotificationState, resolved?: AlertNotificationState }`，含 `phase/status(SENT|PARTIAL|FAILED)/attempts/lastAttemptAt/deliveredAt/lastError/channels[]` 用于重试与去重；webhook target 脱敏（不含 query/userinfo） |

索引：`idx_alert_event_rule_status(alert_rule_id, status)`、`idx_alert_event_started(started_at)`。告警事件按保留策略清理。

### 4.7 插件实例

#### `nm_plugin_instance`（插件实例/配置/授权状态）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `plugin_instance_id` | varchar(32) PK | 插件实例主键（前缀 `pin_`） |
| `plugin_id` | varchar(128) | 插件业务 id（如 `privacy-search`，manifest `id`）；与 `instance_key` 联合唯一 |
| `plugin_version` | varchar(32) | 已安装插件版本（与 `plugin-lock` 对齐；诊断/漂移检测） |
| `artifact_digest` | varchar(128) | 已安装插件制品摘要（sha256；多节点一致性校验，不含密钥） |
| `instance_key` | varchar(64) | 实例键（默认 `default`；多供应商账号/多连接时区分） |
| `display_name` | varchar(128) | 实例展示名/账号标签 |
| `status` | varchar(16) | `INSTALLED`/`NEEDS_CONFIG`/`NEEDS_AUTH`/`AUTHORIZING`/`READY`/`ERROR`/`DISABLED` |
| `config_json` | json | 非敏感设置表单值（`setup`/`config` 非 secret 字段，按插件 manifest 的 `configSchema` 标准 Schema（JSON Schema 语义、YAML 表达）校验） |
| `secret_refs_json` | json | 密钥/令牌引用与提示（`{ "apiKey": { "secretId": "...", "hint": "****abcd" } }`），不存明文 |
| `secret_cipher_json` | json | 可选：无外部 SecretStore 时加密后的密钥密文（AES-256-GCM） |
| `auth_json` | json | 授权状态：`type`/`status`/`account`/`scopes`/`expiresAt`/`lastRefreshedAt`/`error`（不含明文 token/refreshToken）；可含 `pendingAuth`（一次性/带 TTL 的 OAuth state 摘要、nonce、加密 PKCE verifier、过期时间，回调后消费清除；多实例共享 DB 一致） |
| `last_error` | varchar(512) | 最近配置/授权/校验错误摘要（脱敏） |
| `installed_at` / `configured_at` / `authorized_at` / `updated_at` | datetime(3) | 生命周期时间 |
| `updated_by` | varchar(64) | 最近操作者 |

索引：`uk_plugin_instance(plugin_id, instance_key)`、`idx_plugin_instance_status(status)`、`idx_plugin_instance_version(plugin_id, plugin_version)`。唯一插件通用运行时表：配置、secret 引用、授权状态统一管理，避免插件各自建配置/授权表；插件业务数据表按需由插件迁移（确需时评审）。

### 4.8 框架 Settings（不建 Nexmux 表）

以下数据存 Comlino 框架 Settings 表，由框架 Settings 服务/API 读写；Nexmux 不定义表与实体：

| 设置 Key（示例） | 内容 | 使用方 |
| --- | --- | --- |
| `nexmux.service`（或 `nexmux.service.*` 分组键） | 平台服务设置：timezone、language、displayName、currency、currencyDecimals、tokenDisplay、dateFormat、timeFormat、logContentPolicy、logRetentionDays（默认 30，≥1）、detailLogRetentionDays（默认 7，1~90，本地明细最大归档清理天数）、liveMonitorMode（默认 `MEMORY_FIRST`，枚举 `MEMORY_FIRST`/`DATABASE_ONLY`）、defaultRequestTimeoutMs、upstreamConnectTimeoutMs、debugEnabled、debugDailyQuota 等（Zod/设置 schema 校验，范围与 04 端点一致） | Console 设置页、Runtime 配置快照（超时/日志策略/实时监控模式/币种等） |
| `nexmux.appearance` | 外观与导航配置（Pactor Appearance：schemaVersion、appearance.colorMode/theme/density/font、navigation 配置等） | 外观设置页、Console 壳/Pactor 运行时 |

- 修改设置通过框架 Settings API/服务提交框架审计；影响运行时行为的设置变更触发配置快照重建（`snapshotHash` 变化，Runtime 按 hash 刷新）。
- 避免重复造 `service_setting`/`appearance_setting` 表；如框架 Settings 支持作用域/用户级外观，按框架作用域模型使用。

## 5. 状态机

### 5.1 Provider / ProviderModel / Route / PriceBook

- **Provider**：`ENABLED ⇄ DISABLED`；`key_status: pending → configured → invalid`；`health_status: unknown → healthy ⇄ degraded → down`；删除需无关联模型/引用。
- **ProviderModel（供应商模型/目录条目）**：`ENABLED ⇄ DISABLED`；停用/删除前由服务层校验路由配置/快照中的 `providerModelId` 成员引用；被路由引用时优先停用并提示。
- **PriceBook**：`DRAFT → ACTIVE → ARCHIVED`；同 code 仅一个 ACTIVE；新版本激活写框架审计并触发配置快照重建（`snapshotHash` 变化）；已发布版本不可修改。
- **Route**：`DRAFT → ENABLED ⇄ DISABLED`；发布时生成 `nm_route_version` 并更新 `current_route_version_id`；回滚复制历史版本为新 `nm_route_version`；成员/规则随 `config_json` 与快照保存。

```text
Route: DRAFT ──publish──▶ ENABLED ──disable──▶ DISABLED
          ▲                   │
          └────rollback───────┘
RouteVersion: DRAFT → PUBLISHED → ARCHIVED（同 route 仅一个当前 PUBLISHED）
```

### 5.2 Client / AppKey / 规则

- **Client**：`ENABLED ⇄ DISABLED`；过期按 `expires_at` 运行时判断。
- **AppKey**：`ACTIVE → REVOKED`（立即失效）/ `ACTIVE → EXPIRED`；轮换更新 `secret_hash/secret_version/rotated_at` 旧 Secret 立即失效。
- **Client 内规则（config_json）**：每条规则带内部业务 id（`quotaRuleId`/`rateLimitRuleId`）与 status（`ENABLED`/`DISABLED`）；随网关配置整体保存/发布；写操作提交框架审计并触发配置快照刷新；运行时不修改配置内规则。

### 5.3 RequestLog

`IN_PROGRESS`（可选）→ `SUCCESS` / `ERROR` / `UNFINISHED` / `CANCELLED`；`priced=false` 未定价（单列报表）。

## 6. JSON 结构约定

### 6.1 `nm_route.config_json`

```json
{
  "members": [
    { "providerModelId": "pmd_...", "providerCode": "openai", "modelFamily": "openai:o4-mini", "upstreamModelId": "o4-mini", "memberRole": "PRIMARY", "weight": 100, "priority": 1, "order": 1, "status": "ENABLED", "sellPriceBookCode": null, "override": {} },
    { "providerModelId": "pmd_...", "providerCode": "relay-acme", "modelFamily": "openai:o4-mini", "upstreamModelId": "o4-mini", "memberRole": "BACKUP", "weight": 0, "priority": 2, "order": 2, "status": "ENABLED", "sellPriceBookCode": null, "override": {} }
  ],
  "pricing": { "sellPriceBookCode": "sell-o4-mini" },
  "rules": [
    { "ruleId": "rule_...", "name": "代码类问题", "priority": 10, "enabled": true, "conditions": [{ "type": "last_user_message", "operator": "contains_any", "value": ["代码", "review"] }], "targets": [{ "providerModelId": "pmd_..." }] }
  ],
  "intentModels": [{ "providerModelId": "pmd_..." }],
  "scheduling": { "whenRateLimited": "queue|reject|fallback", "firstTokenTimeoutMs": 60000, "maxConcurrency": 100, "whenAllBusy": "queue|reject" },
  "context": { "contextWindow": 128000, "compressionThreshold": 0.8, "maxOutput": 4096 },
  "session": { "sticky": true, "review": false, "reasoningEffort": "medium", "reasoningLevels": ["low", "high"] },
  "modelList": { "mode": "all", "dynamicMatch": "openrouter/*:free" },
  "content": { "privacyMasking": true, "imageMode": "auto", "intentConfidence": 40 }
}
```

- `members[]` 即"路由包含哪些供应商模型"：按 order/priority 顺序、主/备角色、权重、启用状态、成员级覆盖与售价方案覆盖；发布时整体复制到 `nm_route_version.snapshot_json`。路由是唯一的选路层，成员不经过逻辑模型。
- `pricing.sellPriceBookCode` 是路由默认对客售价方案；成员 `sellPriceBookCode` 非空时覆盖。成本价由成员指向的 `nm_provider_model.cost_price_book_code` + `cost_rate` 决定，彼此独立。

### 6.2 `nm_client.config_json`

```json
{
  "routeGrants": [{ "routeId": "rte_...", "routeCode": "general-chat", "enabled": true }],
  "quotaRules": [{ "quotaRuleId": "qr_...", "name": "月度总 Token", "status": "ENABLED", "quotaType": "PERIOD", "metric": "TOTAL_TOKEN", "limitValue": 10000000, "cycle": "MONTH", "cycleConfig": {}, "mode": "HARD" }],
  "rateLimitRules": [{ "rateLimitRuleId": "rl_...", "name": "RPM 限制", "status": "ENABLED", "limitType": "RPM", "limitValue": 1000, "burst": 50, "scope": "CLIENT" }]
}
```

### 6.3 `nm_request_log.trace_json` / `cost_json`

```json
{
  "attempts": [
    { "attemptIndex": 1, "providerId": "prv_...", "providerCode": "openai", "providerModelId": "pmd_...", "modelName": "gpt-4o", "credentialId": "pcr_...", "status": "ERROR", "httpStatus": 502, "errorCode": "NMX_UPSTREAM_5XX", "latencyMs": 812, "ttftMs": null, "upstreamRequestId": "req_...", "startedAt": "...", "finishedAt": "..." }
  ],
  "decision": {
    "strategy": "PRIORITY", "ruleCode": "PRIORITY", "ruleName": "优先级策略", "ruleSummary": "按优先级规则命中 gpt-4o",
    "ruleDetail": "优先级 · 主路由优先，失败自动降级",
    "steps": ["鉴权通过 · 入口网关 mobile-app", "命中路由组 企业通用对话 · 策略 优先级", "按优先级规则命中 gpt-4o", "上游 OpenAI · gpt-4o 返回 HTTP 200"],
    "matchedRuleId": null, "fallbackChain": [{ "attempt": 1, "model": "o4-mini", "reason": "upstream_502", "switchedTo": "gpt-4o" }],
    "outcome": "FALLBACK", "summary": "主路由超时自动切换至备用路由，最终 gpt-4o 返回 200"
  },
  "clientIp": "203.0.113.10", "userAgent": "OpenAI-Node/4.x"
}
```

```json
{
  "priceDomain": "MODEL_GATEWAY",
  "costPriceBookCode": "cost-openai-o4-mini", "costPriceVersion": 2, "costRate": "1.0000",
  "sellPriceBookCode": "sell-o4-mini", "sellPriceVersion": 5, "effectiveAt": "2026-12-01T00:00:00Z",
  "tierIndex": 0, "tier": { "upto": 128000, "input": "2.50000000", "output": "10.00000000", "cacheRead": "1.25000000", "cacheWrite": null },
  "timeMultiplier": "1.2000", "cost": "0.00421", "billed": "0.00505", "margin": "0.00084", "formulaVersion": "v1",
  "pricingSnapshot": { "...": "请求开始时的完整成本/售价快照（方案 code/version、档位、时段倍率、币种、来源）" }
}
```

## 7. 索引与分区策略

- 热索引：列表过滤（时间 + status/gateway/model/provider/route）、会话维度、日志详情（request_id/trace_id）。
- 大表：`nm_request_log` 按月分区/归档（不存正文大字段）；Runtime 本地明细日志由独立定时任务 `detail-log-cleanup` 按 `detailLogRetentionDays` 清理；`nm_metric_aggregate` 维度×时间桶长期保留（分钟/小时桶按策略归档）；`nm_provider_model`/`nm_client_app_key` 数据量小。
- JSON 不建索引（保持 SQLite/MySQL/PostgreSQL 三方言一致；PostgreSQL `jsonb` 同样不建 JSON 路径索引）；需要过滤/排序/聚合的字段保持标量列；统计走 `nm_metric_aggregate`。
- 写入模式：请求完成批量写入 `nm_request_log`（`request_id` 幂等 upsert）；`FULL` 时异步写 Runtime 本地明细日志文件并把来源引用写入 `detail_ref_json`；聚合任务批量 upsert `nm_metric_aggregate`；单实例配额/限流窗口状态在进程内存（不写 `nm_limit_counter`）；多实例共享计数写 `nm_limit_counter`（`expires_at < now` 的过期行由 `retention-cleanup` 分批条件删除，`quota-counter-reconcile` 从 `nm_request_log` 重算/修复）；规则定义仍只在配置中，不落历史账单表；`nm_plugin_instance.auth_json.pendingAuth` 过期条目由 `retention-cleanup` 清理。

## 8. 三方言迁移与兼容（SQLite 本地/快速启动 + MySQL/PostgreSQL 测试与生产）

- 迁移目录：`packages/nm-core/migrations/{sqlite,mysql,postgresql}/`（三方言脚本必须齐全，共享统一 logical migration id 与变更意图；SQL 按方言分别实现，不要求文本相同）；`nm-core` 通过扩展贡献（`persistence.migrations` / `contributions`）把迁移注册给 `comlino db migrate`，执行记录写入 `cm_extension_migration(extension_id, migration_id, dialect, checksum, status, applied_at)`；不手改已发布迁移，修正需追加新迁移；校验和不可变，MySQL DDL 部分失败标记 `DIRTY` 不盲目重试。
- 框架默认 schema（Comlino Console/Portal 自带）走 `schemas/database/latest` 与 `schemas/database/versions/<YYYY-MM-DD>_<NN>-<slug>/` 的带校验和日期版本；**Nexmux 业务表迁移属于扩展迁移，不放 `schemas/database/versions` 也不与框架默认 schema 混用**。
- 环境分工：**本地开发/原型（dev profile）/单机快速体验使用嵌入式 SQLite 文件**（单进程、零外部依赖；当前第一阶段为 SQLite 基线 + Mock）；**测试、多实例与正式生产使用 MySQL（推荐）或 PostgreSQL**（共享数据库、容量与运维标准；Comlino 配置生产守卫拒绝 SQLite 用于 `test`/`prod` profile）；SQLite 仅支持单进程访问，多实例共享限流计数与 session 必须使用 MySQL/PostgreSQL。从 SQLite 切换到 MySQL/PostgreSQL 不是只改配置：需要新建库、执行三方言迁移，如需保留数据使用独立数据迁移工具导入并验证，不是 ORM 自动切换。
- 方言差异处理（贯穿实体、迁移与查询）：JSON（SQLite `TEXT` / MySQL `JSON` / PostgreSQL `jsonb`）、时间（SQLite `datetime` / MySQL `datetime(3)` / PostgreSQL `timestamptz`）、布尔（SQLite integer / MySQL `tinyint(1)` / PostgreSQL `boolean`）、大整数/`DECIMAL`、唯一索引与索引名长度前缀（MySQL 64 / PostgreSQL 63）、事务/DDL 原子性差异；避免引擎特有生成列/部分索引/存储过程，复杂约束在应用层 + 测试保证；SQL 写法以三方言均可运行且语义一致为准。
- 测试：SQLite 内存/临时文件跑全部仓储/迁移/契约测试；`schema` 目录测试校验三方言迁移文件/manifest/索引/长度/命名；CI 在有 MySQL/PostgreSQL 环境时运行真实迁移与关键查询测试（如 `COMLINO_TEST_MYSQL_URL`、`COMLINO_TEST_POSTGRES_URL`）；未运行 live 方言测试必须报告 `skipped/unverified`，不得声称已验证；每个迁移提供三方言变更与回滚说明（不可逆须标注）。

## 9. 第一阶段 Mock 数据映射

| MockStore | 目标表/字段 |
| --- | --- |
| `providers`、`providerModelCache`、`models`（只读目录视图） | `nm_provider`、`nm_provider_credential`、`nm_provider_model`；`models` 不作为表，由 `nm_provider_model` 按 `model_family` 聚合；价格历史对应 `nm_price_book` |
| `routes`、`routeGroups`、`routeDecisions`、`routeMetrics` | `nm_route`（members/rules 在 `config_json`）、`nm_route_version`、`nm_request_log`（decision/usage 聚合生成） |
| `clients`、`templates` | `nm_client`（`config_json` 含 routeGrants/quotaRules/rateLimitRules）、`nm_client_app_key`、`nm_client_template` |
| `callLogs`、`costs` | `nm_request_log`（标量 + subject/usage/cost/trace/meta JSON + `detail_ref_json` 明细来源引用）；prompt/response 正文来自 Runtime 本地明细日志（FULL 时，页面 mock 内容仅原型模拟） |
| `stats` 聚合 | `nm_request_log` + `nm_metric_aggregate` |
| `roles`、`roleGrants`、`roleBindings`、`profile`、`audits`、`loginLogs`、`settings`、`appearance` | **不建表**：IAM/Audit/LoginAudit/Settings 由 Comlino 框架提供；`service-settings`/`appearance-settings` 通过框架 Settings key 读写；Nexmux 仅保留 `nm_plugin_instance` |

## 10. 关联文档

- [整体架构](./01-overall-architecture.md) · [接口与契约设计](./04-api-and-interface-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
- [监控体系](./06-monitoring-design.md) · [日志体系](./07-logging-and-audit.md) · [安全与权限](./10-security-and-permissions.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md)
