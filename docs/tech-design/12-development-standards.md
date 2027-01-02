# 12 开发规范与质量门禁

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（规范落地约定；与仓库 `AGENTS.md`、`comlino/skills`、`pactor/skills` 一致） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口设计](./04-api-and-interface-design.md) · [扩展与插件](./05-extension-and-plugin-system.md) |

## 0. 建模与基础框架边界（必读）

- **先查基础框架已有能力，不重复建设**：登录日志、操作审计（访问日志）、用户/角色/权限、会话认证由 Comlino（Identity/IAM/Resource/Audit/LoginAudit）提供；Nexmux 不建重复表/实体/端点/页面后端逻辑，只在产品页面/端点中复用，并通过框架审计服务记录业务操作。当前第一阶段 Mock 的 `/api/d/iam-*`、`audit-*`、`login-*` 仅作页面原型，目标实现移除。
- **表设计原则（不唯范式论）**：
  - 表数量不多、单表不过宽：无独立查询需求的值对象/快照/子项（定价档位与时段、路由规则/意图/策略参数、请求尝试/决策/成本快照、配额/限流规则参数）内聚为 JSON 列，不为"范式正确"拆成一堆小表；
  - 安全凭证/独立生命周期数据独立成表（如 `nm_provider_credential`、`nm_client_app_key`）；路由成员/客户端规则等聚合内配置进所属主表 `config_json`，不单独拆关联表/规则表；
  - 大字段与生命周期不同（Prompt/Response 正文明细）不落 MySQL：`logContentPolicy=FULL` 时写 Runtime 本地明细日志文件，数据库仅在 `nm_request_log.detail_ref_json` 保存来源引用；本地明细由独立任务 `detail-log-cleanup` 按 `detailLogRetentionDays` 清理；
  - 新增表/列前先评审：是否可合并到已有 JSON（但不要变成巨表/热点字段），是否有索引与查询需求；数据库设计以 [02 文档](./02-data-model-and-entity-design.md) 的 15 张表清单为基线，新增需说明理由。
  - 模型相关不得新增 `model`/`model_catalog` 逻辑资产表：`nm_provider_model` 即供应商模型目录条目（模型实例），ModelCatalog 按 `model_family` 只读聚合；路由成员直接引用 `providerModelId`；成本/售价用 `nm_price_book`（COST/SELL）版本化，不建 `model_price`。
- **务实分层**：领域服务/实体/Mapper 等遵循 Comlino 规范，但不为形式过度设计模式（无独立行为的类/包装/接口不加；一个能力保持单一清晰边界即可）。

## 1. 规范来源与优先级

1. **当前源码与测试**（实现事实）。
2. **`AGENTS.md` + Comlino 技能**：`cml-design`、`cml-dev`、`cml-check`、`cml-scaffold`、`cml-page`（`../comlino/skills/` 或 GitHub）。
3. **`AGENTS.md` + Pactor 技能**：`pactor-dsl`、`pactor-module`、`pactor-prd`、`pactor-project`（`../pactor/skills/` 或 GitHub）。
4. 本技术设计文档（目标架构/接口/实体设计）。
5. 通用框架惯例（不得覆盖上层规范）。

出现冲突时：先报告冲突，不臆造 API/目录；以仓库源码/测试和技能 references 为准，并同步更新本目录文档。

## 2. 技术栈与工程基线

- TypeScript strict ESM；Node 22 LTS；pnpm workspace（`catalog:` 统一版本）；相对导入带 `.js` 后缀。
- 后端：Comlino（Cordis、Fastify、ApiRegistry、MikroORM）、Zod；前端：Pactor（DSL、Module、Navigation）。
- 不拷贝/fork Comlino/Pactor 源码；框架依赖以发布版本接入；不引入额外包管理器/运行时（Bun 等）。
- `nm-console` 与 `nm-runtime` 互不依赖；`nm-core` 不依赖 HTTP/UI；目标阶段 `apps/*` 只包含 `apps/console` 与 `apps/gateway` 两个应用组合根（不设 `apps/shell` 壳；当前第一阶段 `apps/shell` 为待移除过渡壳）。**运行时全部逻辑/功能在 `packages/nm-runtime`**；`apps/gateway` 只是超轻量启动/装配壳，不得含业务逻辑；`nm-runtime` 可同时装配进 `apps/gateway` 与 `apps/console`，不部署 gateway 时 console 内嵌 runtime 对外提供完整 `/v1/**` 能力，两种部署形态共用同一实现与契约测试。
- 新增依赖需说明用途/体积/维护状态/版本锁定；优先使用本设计指定的运行库（Pino、prom-client、HdrHistogramJS、Cockatiel、Croner、Undici、P-Queue、rate-limiter-flexible（仅单实例内存限流）、eventsource-parser、systeminformation、decimal.js、Zod）。

### 2.1 常用命令（当前仓库）

> 环境配置约定：仓库仅跟踪 `env.example` 模板；复制为 `env.sqlite`、`env.local` 或其他 `env.*` 后仅本地生效，均被 `.gitignore` 忽略，禁止提交（含 `env.<任意>.example` 等变体）。本地启动示例：`cp env.example env.sqlite && pnpm --filter @nexmux/console-app exec tsx --env-file=../../env.sqlite src/server/dev.ts`。

```bash
pnpm install
pnpm typecheck
pnpm test                    # setup + vitest run（当前 29 测试）
pnpm build:console           # build nm-console（server + client）
node scripts/install-extension.mjs
pnpm --filter @nexmux/console-app dev
pnpm exec comlino extension validate packages/nm-console
pnpm exec comlino extension explain packages/nm-console
```

目标阶段门禁命令（第二阶段接入）：`pnpm --filter @nexmux/nm-core test`、`pnpm --filter @nexmux/nm-runtime test`、`pnpm --filter @nexmux/nm-core migrate:validate`、`pnpm schema:test`（或等价三方言迁移/catalog 测试）、`pnpm test:e2e`、`pnpm test:load`。

## 3. 仓库与目录规范

- **feature-first**：`provider`、`model`（只读模型目录聚合，无实体/表）、`pricing`、`route`、`access`、`ops`、`monitor`、`stats`、`settings`、`debug`、`plugin`、`shared` 等；用户/角色/登录日志/操作审计不是业务 feature（复用 Comlino 框架，最多薄页面适配）；禁止全局 `components/`、`endpoints/`、`services/`、`pages/` 大桶（当前 `nm-console/src/client/shared` 为第一阶段共享目录，新增优先按 feature 分目录）。
- 文件/目录命名 kebab-case；类/类型 PascalCase；函数/变量 camelCase；常量 UPPER_SNAKE_CASE。
- 命名模板（详见 AGENTS）：
  - 实体 `<Feature>Entity`、模型 `<Feature>Model`、请求 `<Action><Feature>Request`、VO `<Feature>Vo`；
  - 仓储 `<Feature>Repository`（按聚合拆分）/ `<Capability>QueryRepository`（复杂只读查询）；服务 `<Capability>Service`（按能力拆多个，一文件一个实现类）；禁止单文件多实现类；
  - 端点 `register<Action><Feature>Endpoint` + 聚合 `register-<feature>-endpoints.ts`；
  - 资源码 `<extension>.<entity>:<action>`；端点 `id` `<extension>.<feature>.<action>`。
- 目录归属：页面 YAML 只放 `src/pages/<feature>`；客户端组件 `src/client/<feature>/components`；服务端端点/服务/领域按 feature；测试在包 `test/`。
- 禁止：`any`、`as never`、注释掉的代码、魔法字符串（用常量/枚举/status code）；服务端源码内相对导入必须 `.js`。

### 3.1 文件与模块粒度（最小模块原则）

**一个文件只承担一个清晰职责；按职责拆分优先于按行数拆分，规模阈值只作为强制拆分的信号。** 禁止把大量实现类、定义类、方法堆进单个源码文件；禁止"一个 feature 一个大 Service / 一个大 Repository / 一个大端点文件"。

硬性阈值（源码文件；不含迁移 SQL、生成代码、fixtures/快照数据）：

| 维度 | 推荐 | 硬上限（必须拆分） | 说明 |
| --- | --- | --- | --- |
| 单文件行数 | ≤ 200 行 | > 300 行 | 空行/注释计入；超 300 行必须按职责拆成多个文件 |
| 单文件实现类 | 1 个 | > 1 个 | 禁止一个文件放多个 Service/Repository/Endpoint/组件实现；紧密相关的 Request 与枚举等同主题小定义可同文件 |
| 单方法/函数行数 | ≤ 30 行 | > 50 行 | 超长方法拆为私有步骤方法或独立纯函数，主流程保持可读 |
| 单类方法数 | ≤ 10 个 | > 15 个 | 超限说明职责过多，按能力拆为多个类/服务 |
| 圈复杂度 / 嵌套深度 | ≤ 8 / ≤ 3 | > 15 / > 4 | 早返回、提取策略/领域函数，禁止深层嵌套 `if`/`for` |
| 参数个数 | ≤ 3 | > 5 | 超出改用参数对象（Command/Query/Options） |

拆分要求：

- **Service 按能力/用例拆分**：禁止一个模块只有一个"上帝 Service"。以 provider 为例拆为 `ProviderQueryService`（查询）、`ProviderLifecycleService`（新建/更新/启停/删除）、`ProviderCredentialService`（凭证与连通性）、`ProviderModelSyncService`（模型目录同步）；一个文件一个 Service，只依赖所需 Repository/领域对象；跨 Service 复用通过构造注入，不互相 `new`。
- **Repository 按聚合/查询职责拆分**：位于 `<feature>/repository/`（不在 `domain/` 下）；一个聚合一个 `XxxRepository`（基础读写、按 ID/唯一键读取）；复杂只读查询、统计聚合、跨表列表拆到独立的 `XxxQueryRepository` / `XxxStatsRepository` 或 `repository/queries/<name>.query.ts` 独立文件；不得把几十个查询方法塞进一个 Repository；查询条件构建放同目录独立 `*.query.ts` 辅助文件。
- **Endpoint 一文件一路由且只做边界**：`endpoint/<verb>-<name>.endpoint.ts` 每个文件仅注册一个路由，handler 只做解包 → 调 Service → Mapper → VO，不写业务分支；`register-<feature>-endpoints.ts` 只做注册清单聚合，端点较多时按子资源拆多个注册文件（如 `register-provider-endpoints.ts`、`register-provider-model-endpoints.ts`），聚合文件不得包含 handler/schema 细节；请求/响应 schema 与 request/vo 定义放各自独立文件，不内联大段 schema。
- **定义类/类型一文件一个主题**：实体、Model、Request、VO、Mapper、状态码、常量分别按 Comlino 约定独立文件，禁止一个文件堆多个实体定义或多个无关 DTO；同主题的小枚举/字面量可随主类型放一个文件。
- **辅助代码禁止大杂烩**：不新建全局 `utils.ts` / `helpers.ts` / `common.ts`；辅助函数按领域命名放同 feature 目录（如 `provider-url.policy.ts`、`route-match.helper.ts`），被 2 个以上 feature 使用才提升到 `shared/`。
- **拆分不牺牲内聚**：不为凑行数制造无意义的一行转发/包装或过度抽象（禁止为了拆而拆）；优先按变化原因/业务能力拆；拆出的文件必须可独立单测。
- **新增/改动纪律**：存量超限文件不要求一次性重写，但触碰时须拆分或至少不得继续增长；新增文件从第一天起满足阈值；拆出的类型/常量/纯函数文件同样纳入评审。
- **度量与门禁**：ESLint 开启 `max-lines`（300）、`max-lines-per-function`（50）、`max-classes-per-file`（1，类型文件除外）、`max-depth`（4）、`complexity`（15）、`max-params`（5）；当前仓库未配置 ESLint，第二阶段随 `nm-core` 骨架接入并纳入 9.1 门禁（`pnpm lint`）。

## 4. 后端开发规范（Comlino）

### 4.1 分层与职责

| 层 | 职责 | 禁止 |
| --- | --- | --- |
| Entity | 持久化映射（表/列/索引/关联），MikroORM 装饰器；不做业务规则 | 暴露到 HTTP/VO；直接返回给前端；跨领域编排 |
| Model | 不可变领域对象、realm/transport-neutral、值对象；封装领域状态与不变量 | 依赖 Fastify/Request/JSON Schema/ORM 实体生命周期 |
| Repository | 数据访问（`globalRepository` 或领域仓储接口）；显式过滤/查询 | 业务规则；绕过仓储用 `EntityManager`/`db.raw` 裸写 |
| Service | 规则、校验、事务、编排；返回 Model；依赖 Repository/其他 Service 接口 | 感知 HTTP/Request/Response；直接返回 VO |
| Mapper | Model → VO（端点边界纯函数）；请求 DTO→Model/Command 转换 | 反向依赖服务/持久化 |
| Endpoint | 一个文件一个路由；解包请求（params/query/body）→ 调 Service → Mapper→VO；声明 `access/schema/resource/successStatus` | 在 handler 写业务逻辑/直接 repository；裸 Fastify 路由 |

> 各层均按 [3.1 最小模块原则](#31-文件与模块粒度最小模块原则) 拆分：Service/Repository/Endpoint 一个文件一个实现类或一个路由；单个类/文件/方法超限时按能力拆分为多个文件，不得继续堆大文件。

### 4.2 Cordis 组件/扩展

- 三类边界：Contribution（启动前纯声明，无副作用）/ Component（`apply(ctx)` 创建服务、注册端点、持有清理）/ Extension（`extension.yaml` 打包、targets、依赖、入口）。
- `inject` 声明真实 Cordis 服务键；`provides`/`ctx.provide` 发布服务；启动失败传播；定时器/监听器/连接必须在 disposer 清理。
- 每个 feature 有 `component.ts`；包级只做组合（`nm-console` 为 `src/server/component.ts`；`nm-runtime` 仅服务端、不设 `src/server/`，为 `src/component.ts`）；不把业务逻辑写进 `apps/console`、`apps/gateway` 或当前过渡 `apps/shell` 等应用入口。`apps/gateway` 只装配/启动 `nm-runtime` 与加载配置；`apps/console` 可在组合根按需装配 `nm-console` + `nm-runtime`（单应用模式），不得在应用内复制端点/管线/适配/计费等 runtime 实现。
- 平台 fullstack 扩展（`nm-console`）的 `extension.yaml`、`package.json`、`pactor.module.json`、`resource-catalog.yaml` 四文件一致；backend-only 扩展（`nm-core`/`nm-runtime`）按实际声明 `backend`/`persistence`（无前端模块时不建 `pactor.module.json`；无对外资源目录时不建 `resource-catalog.yaml`）；改名同步 `comlino extension explain`；版本/ID/资源码前缀一致。
- 扩展生命周期固定 `validate → pack → install → plan → apply → migrate → restart`；`plan` 无副作用；`apply` 只写 lock，不迁移/不激活/不重启；制品不可变、内容摘要校验，生产启动使用 `loadDeployment({ verifyLock: true })` 并拒绝 unsigned；不在线热装；启动不自动迁移。
- 新功能需要被其他扩展消费时，只导出必要服务接口/模型/契约（保持公开 API 最小），消费者通过 `ctx.get(key)` 使用契约接口，不引用内部实现。

### 4.3 端点与数据域

- 管理面与内部业务路由统一经 `ApiRegistry` 注册；禁止裸 Fastify 路由；显式声明 `id/method/path/access/schema/dataScope`，补 `summary/tags/successStatus`。Handler 顺序：认证 → 数据域/归属校验 → 资源授权 → schema/参数校验 → handler → 字段策略/脱敏 → 审计（按框架管线执行；业务补充校验在 Service）。**`/v1/**` 外部协议入口**因 `ApiRegistry` 要求 `/api/` 前缀，由 `nm-runtime` 声明式 `GatewayRouteRegistry` 注册（统一 id/method/path/access/responseMode/schema/契约测试，受控架构例外，需评审）；**不得**用裸 Fastify 路由绕过声明与审计。`/api/d/**`、`/api/internal/**` 必须走 `ApiRegistry`。
- 显式 `access`：`public`（匿名）/`authenticated`（仅登录）/`resource`（登录+资源）/`service`/`internal`。管理面新端点默认 `resource`；`authenticated` 仅表示已登录、不代表业务/租户授权；`public` 仅显式匿名场景（如依赖签名 state 的 OAuth 回调）；Console↔Runtime 内部接口使用 `internal`（service 主体 + 资源码 + 网络策略），不以 `authenticated` 代替。
- 数据域：Nexmux 平台全局表路由声明 `dataScope: { require: 'none', reason: '...' }` 并使用 `globalRepository`；不得绕过仓储直接使用 `EntityManager`/`db.raw`；租户过滤（如需）显式写。
- 请求校验：请求 DTO + JSON Schema（ApiRegistry `schema`）与 Zod/领域校验一致；外部输入不信任；错误使用 `ValidationError`/领域状态码。
- 错误：业务错误用 `<Feature>Codes`（`domain/status/<feature>.status.ts`，`defineCodes('NEXMUX_<FEATURE>', ...)`，含 `httpStatus`/`messageKey`/可选 `retryable`，全部语言文案齐备）与统一 HTTP 映射；框架码（`AUTH.*`/`RESOURCE.*`/`COMMON.*`/`SERVICE.*`/`SYSTEM.*`）不重复定义；Runtime 对外错误保持 `NMX*` 语义兼容；`retryable: true` 仅用于瞬时可重试失败；错误消息不泄露内部/密钥/上游敏感信息。
- 写操作：事务包裹业务写 + 框架审计；影响运行时配置的写成功后使配置快照缓存失效（`snapshotHash` 变化），不设 `config_revision` 表/全局修订号；幂等/乐观锁按接口设计（配置实体用 `updated_at` 条件更新 + `If-Match`/`Idempotency-Key`；不设通用 `version` 列）；冲突返回 409 `RESOURCE.VERSION_CONFLICT`；删除/停用前引用校验，无通用软删除列（先停用，无引用物理删除并审计）。
- 观测：端点错误/耗时统一日志/指标；密钥/正文不可进日志；审计写失败必须使业务失败/回滚（强一致场景）或可靠补偿。

### 4.4 数据与迁移

- 实体位于 `nm-core`；表名/列名 snake_case，**所有业务表统一 `nm_` 前缀**（如 `nm_provider`、`nm_request_log`）；**遵循 Comlino 库表结构规范**：业务命名主键 `<entity>_id`（禁止裸 `id`），`varchar(32)`（`FIELD_LENGTH.id`），值为 `<3 位 prefix>_<12 位 Base36 Snowflake>`（总长 16，每个实体唯一 3 位 `static idPrefix()`）；字符串长度仅 2 的幂（`8/16/32/64/128/256/512/1024`）；外键/引用列 `<entity>_id` + 逻辑关联（无物理 FK）；审计列、状态字段、JSON/时间/布尔类型按 [02 文档](./02-data-model-and-entity-design.md) 与方言映射。
- **平台全局表**继承 Comlino 全局基类（`BaseEntity`/`AuditableEntity`），不声明 `tenant_id`/`workspace_id`/`project_id` 作用域列；路由声明 `dataScope: { require: 'none', reason }`，Repository 使用 `globalRepository` 显式过滤，禁止 `db.em()`/`db.raw`/空作用域边界仓储；系统/启动任务需 `runAsSystem({reason, actor})` 或显式边界仓储并审计。
- 迁移位于 `nm-core/migrations/{sqlite,mysql,postgresql}/`：**三方言必须齐全**（共享 logical migration id 与变更意图，SQL 按方言分别实现）；扩展迁移由 `comlino db migrate` 独立执行并记录到 `cm_extension_migration`（校验和不可变、已发布迁移不可编辑/删除/重排、修正追加新迁移、MySQL 部分失败标 DIRTY 不盲目重试）；`schemas/database/latest|versions` 属于框架默认 schema，Nexmux 业务表迁移不混入其中。
- 环境分工：**本地 dev/原型/单机快速体验使用嵌入式 SQLite 文件（单进程）**；**测试、多实例与生产使用共享 MySQL（推荐）或 PostgreSQL**（Comlino 方言规范与配置守卫拒绝 SQLite 用于 `test`/`prod`）；三方言在类型/JSON/时间/布尔/索引长度（MySQL 64、PostgreSQL 63）/事务语义上保持一致。禁止把 Redis/MQ/独立 Collector 等外部中间件作为运行必需依赖。从 SQLite 切换 MySQL/PostgreSQL 不是只改配置：需新建库、执行三方言迁移并使用独立数据迁移工具导入数据（如需）。
- 索引/约束：唯一索引覆盖业务唯一键；外键关联用应用层 + 查询索引；大表时间索引/分区；新增查询必须评估执行计划/索引；PostgreSQL `jsonb` 也不建 JSON 路径索引（与三方言一致，保持标量列）。
- 测试：repository 单元测试使用 SQLite 内存/临时文件库；CI 运行三方言迁移目录/索引/长度/命名 catalog 测试；真实 MySQL/PostgreSQL 迁移与关键查询由 live dialect 测试验证（如 `COMLINO_TEST_MYSQL_URL`/`COMLINO_TEST_POSTGRES_URL` 提供时），未运行时必须报告 `skipped/unverified`，不得声称已验证；测试数据隔离/回滚。

## 5. 前端开发规范（Pactor + Comlino Page）

- 页面 YAML 只存在服务端；不拷贝到 `public`/`dist`/静态目录；`src/pages/sitemap.yaml` 只声明页面路由，菜单由应用 sitemap 定义。
- 页面契约：
  - 一级页面首块 `PageHeader`（不写页面级面包屑）；详情页返回按钮位于 `PageHeader` 之前；页面显式 `access`（`public` / `resource`；缺省私有/需登录；显式页面 `authenticated` 未实现；当前第一阶段 mock 页面多为 public，目标迁移）；页面 DataSource 只引用真实注册端点，页面授权与 API 授权分别校验。
  - 表单：一组「字段 + 校验 + 提交」用 `Form` + `Field`（搜索区 `Form layout: inline`）；字段 `props.name` + `rules`；不散放控件手写校验；弹窗表单 `name` 供 `overlay.open`/`form.setValues`/提交使用。
  - 列表：操作列用 `Button variant: link`（`size: small`，`fitContent: true` 居中）；空态/loading 明确；分页与筛选参数进 `dataSources`。
  - 动作：`request`/`util.request` 结果语义注意：Pactor 命名 action `id` 成功时记录 `result.data`（可直接 `actions.x.field` 访问），失败记录 `{ok:false,error}`（判断 `.error != null`）；`util.request` 返回 `{ok,data|error}` 用 `.ok`/`.data` 判断。弹窗/流程动作 `overlay.open` 会等待关闭，链内顺序需注意；跨组件状态用页面 state。
  - DSL 表达式保持简洁，不在 YAML 写复杂逻辑（放客户端 actions/组件）；不要用未注册组件/端点；`For`/`Grid` 等按框架版本使用。
- 客户端组件：
  - 放 `src/client/<feature>/components/`（当前共享组件在 `shared/components`，新增优先 feature 目录）；props 类型与端点 VO 对齐但本地声明（不 import 服务端）。
  - 只跑浏览器：不得 import Node API、ORM、服务端代码或 `@comlino/*` 后端内部；TSX 显式 `import React from 'react'`（当前组件风格）；异步请求用 `fetch` 并处理 `{success,data,code,message}` envelope。
  - 样式：使用主题 CSS 变量（`var(--...)`）和现有类名前缀（如 `.rlb`/`.rlm`/`.dash-*`/`.cl-*`）；支持浅/深色主题；新增组件样式放对应 feature `styles.css` 或共享 styles；避免硬编码颜色（除语义色）。
  - 文案：feature `.messages.ts` 与服务端 `resources/i18n`；DSL `$i18n{}` 只用已登记字段；普通 props 用 `t()`/文本；不把未解析 `$i18n` 对象传给普通组件。
  - 客户端 actions：仅浏览器侧需要（复杂交互、流式模拟、图表/剪贴板等）；无状态优先，注意清理定时器/监听器；不要绕过 API 直接读 mock 数据。
- 模块与打包：`pactor.module.json` 的 `id`/`basePath` 与扩展 `frontend.modules[].id`/路由一致，`basePath` 非根（如 `/console`）且稳定；`extension.yaml.frontend.modules[].targets` 必须为 `extension.targets` 的子集；`pactor.module.json` 的 `target` 是 Pactor 底座 profile（如 `innospots-web-shell@3`），不是 realm target；`pactor module build` 产物 `dist-module/`；修改后运行 `pactor module validate`/契约测试；模块页面 basePath 稳定。

## 6. 扩展/插件开发规范

- **两类交付物区分**：平台扩展（`nm-console`/`nm-runtime` 等）仍按 Comlino 扩展规范（四文件、Cordis Component、Pactor Module、`comlino generate extension`/`pactor-module`）；可选能力插件（`plugins/` 或第三方插件包）采用**函数式插件契约**，不需要 Comlino Extension、Cordis Component、`@nexmux/plugin-sdk` 或任何宿主包依赖。
- **函数式插件包结构（必需/可选）**：`manifest.yaml`（唯一必需描述文件：`apiVersion`/`id`/`name`/`version`/`description`/`targets`/`entry`/`capabilities`/`configSchema`/`setup`/`auth`；**v1 不含 `ui`**，meta-schema `plugin-manifest.v1.schema.yaml` 严格校验未知字段/必填/能力约束/路径）；入口 ESM 文件（有函数能力时导出标准函数 `(input, ctx) => output`，可为 `.js`/`.mjs`，TS 自行编译；纯数据插件可无 `entry`）；`schemas/*.yaml`（标准 Schema，YAML：入参/出参/config）；可选模板/提示词/数据文件与 `test/`。不需要 `extension.yaml`/`pactor.module.json`/`resource-catalog.yaml`/`nexmux.plugin.ts`。
- **插件代码约束**：不 import `@nexmux/*`、`@comlino/*`、Cordis、宿主内部或应用代码；输入/输出只用 JSON-like 普通数据；入参/出参必须由 `manifest.yaml` 声明的标准 Schema（YAML 表达）描述并由宿主校验；尊重 `ctx.signal`；错误用普通 Error（可选 `code`）；不直接访问数据库/仓储/其他插件状态；不读取未声明 secret；有状态的连接/定时器在 `activate(ctx)`/`deactivate(ctx)` 中创建/清理（`ctx.state` 保存实例状态）；不依赖全局单例。
- **能力与描述文件保持最小**：插件只声明真实需要的四类后端能力（`providers` / `tools`+`promptSkills` / `monitors` / `middleware`），并声明 `targets`（`console`/`gateway`；依赖数据面的适配器/监控/中间件必须含 `gateway`）；权限使用宿主固定静态资源码（`nexmux.console.plugin:view`/`manage`、`nexmux.console.tool:view`/`invoke`），不按插件动态追加资源码；配置/授权由宿主 `manifest.yaml` 的 `configSchema`/`setup`/`auth` 渲染与保存（落 `nm_plugin_instance`/SecretStore；OAuth 临时状态存 `auth_json.pendingAuth`，TTL/一次性/共享 DB），插件不自定义配置表/授权表；**v1 不含插件 UI/页面/插槽**（`ui` 为 v2 规划）。
- **分层职责**：外部插件 = 纯 JS 函数与 `manifest.yaml`/YAML Schema；宿主内部（`nm-core` 插件契约/加载、`nm-runtime`/`nm-console` 的 `FunctionPluginAdapter` Cordis Component 包装）负责生命周期、Cordis 注入/清理、Schema 校验、超时/取消/错误隔离、权限/审计/限流/计费约束、配置/授权/诊断；宿主内部代码仍遵循 Cordis 组件规范，插件不感知 Cordis。
- **官方插件放置**：仓库根 `plugins/<type>/<name>/`：`providers/`、`tools/`（工具/技能/提示词/MCP）、`monitors/`、`middleware/`；插件类型仍为四类，MCP/搜索/PromptSkill 不是独立类型。每个插件独立包/目录，可纳入 pnpm workspace `plugins/*/*` 统一测试；所有插件（官方/第三方）使用同一契约/宿主包装/权限约束，无特权。
- **核心包零内置可选能力**：`nm-core`/`nm-console`/`nm-runtime` 只提供插件描述/函数契约、宿主加载/适配、registry、调用入口与通用页面容器，不定义具体工具、技能、提示词、搜索、MCP、默认供应商模板、监控或可选中间件实现；`plugins/` 全部停用/移除后系统仍能启动、配置、路由与基础模型调用。
- **插件内定义拆分（最小模块原则）**：一个插件可含相关多个定义，但每个工具/技能/提示词/供应商模板独立文件，配置/Schema 按能力域拆文件，`manifest.yaml` 只做声明聚合、`index.js` 只导出/转导出；禁止单文件堆大量定义与配置（遵循 3.1）。不相关能力拆独立插件；不按“一个外部服务一个插件包”或“一条提示词一个插件包”机械拆分。
- **MCP 插件**：核心不内置 MCP 宿主；通用接入放 `plugins/tools/mcp-connector/`，需要特殊鉴权/精选工具/领域提示词时才拆 `mcp-<name>/`；通过动态能力函数 `listHandler`/`invokeHandler` 将 MCP tools/prompts 映射到宿主 `tools`/`promptSkills` 注册表，配置/授权走 `setup`/`auth`，不新增核心表/接口。
- **安装/配置/授权**：宿主 PluginManager 支持本地目录/NPM/Git 固定 tag/tgz 安装（校验 manifest meta-schema/`targets`/入口导出/标准 Schema/路径/摘要/签名，写入内容摘要寻址的不可变插件目录与 `config/plugins.lock.yaml`）；`plugin-lock` 记录 `id/version/digest/targets/source`，Console/Gateway 各节点启动/加载校验一致，漂移在诊断报告；Runtime 缺失快照所需 `gateway` 插件时对应能力不可用并明确诊断（不静默降级）；状态 `INSTALLED → NEEDS_CONFIG → NEEDS_AUTH → AUTHORIZING → READY/ERROR` 存 `nm_plugin_instance`（含 `plugin_version`/`artifact_digest`）；密钥/Token 存 SecretStore/加密列，日志/响应/页面不回显明文；OAuth 由宿主校验一次性签名 state（绑定 operator/实例/过期）、redirect 白名单、PKCE（verifier 加密存 `pendingAuth`），回调事务消费并清除；配置/授权/启停写框架审计；插件代码不热替换（重新加载适配器或重启）。
- **插件执行约束**：宿主包装层统一 Schema 校验、超时/取消、有界队列/Observer 丢弃计数、错误隔离、权限/配额/审计/脱敏；插件不得绕过鉴权/限流/计费/审计。
- **测试**：函数式插件可脱离宿主用 Node 直接单测（纯函数 + mock ctx）；宿主侧测 manifest meta-schema 正/负例（未知字段、缺 targets、能力约束、路径穿越、纯数据插件无 entry）、标准 Schema 校验、函数导出匹配、targets 过滤、plugin-lock digest/target 漂移、激活/停用清理、超时/取消/异常隔离、配置/授权状态、OAuth pendingAuth 单次消费/TTL、宿主固定资源码；命名冲突（禁止覆盖官方/已有插件）；无需 SDK 的纯 JS 示例插件通过加载/卸载测试。

## 7. 安全与日志规范（开发视角）

- 凭证/密钥（Provider API Key、AppKey Secret、密码、Token）：不落日志/事件/监控标签/Trace；不以明文入库；响应只展示一次或掩码；`redact` 清单与脱敏工具统一使用；代码评审必查；生产环境启用 Comlino 配置守卫（弱 Cookie、HMR、credentials+通配 CORS 均拒绝）。
- 权限：每个新端点/页面必须同时声明并测试 access/资源码；禁止用菜单/前端隐藏代替服务端授权；权限矩阵测试覆盖未登录/无权限/有权限。
- 审计：所有管理写操作（创建/更新/启停/删除/发布/设置/插件变更、AppKey 轮换等）通过 Comlino Audit 服务记录（`eventId` 幂等、脱敏 before/after、diff、context、requestId/IP/UA）；关键操作审计失败 fail closed；敏感操作确认弹窗与提示；Nexmux 不建审计表/审计接口，登录日志/用户/角色/权限同样复用基础框架。
- 输入与输出：校验 schema/Zod；限制 body 大小/字符串长度/数值范围；日志/错误脱敏；避免在日志记录完整 prompt/response（`logContentPolicy=FULL` 时明细写入 Runtime 本地明细日志，受单条上限/截断/脱敏/`detailLogRetentionDays` 策略与独立清理任务控制，不落数据库）；内部接口 `internal` access（service 主体 + 静态内部资源码 + 网络策略）不暴露公网。
- SSRF/外链：Provider URL/图标/模型拉取/Webhook 等外部请求做 URL 校验（协议/内网拒绝/重定向限制）；出站代理/超时/取消。
- 依赖安全：lockfile 固定版本；新增依赖评估/审计；生产扩展签名/lock 校验，`allowUnsigned` 仅限本地/非生产。

## 8. 测试体系

| 层级 | 范围 | 工具/位置 | 要求 |
| --- | --- | --- | --- |
| 单元测试 | 领域 Model/Service 规则、计费/路由策略/协议转换、客户端组件逻辑 | Vitest，`test/` 与源码同包 | 覆盖边界/错误分支；纯函数优先；不依赖网络/真实时钟（假时钟/注入） |
| 契约测试 | 页面 YAML ↔ `/api/d/**` 端点、资源目录/打包、扩展四文件一致性、插件 manifest meta-schema/标准 Schema/lock 摘要、`/v1/**` GatewayRouteRegistry 路由契约、OpenAPI schema | `nm-console/test/contract.test.ts`、`mock-endpoints.test.ts`、`nm-core/test`、schema/插件契约测试 | 新页面/端点必须更新契约；页面引用的所有 API 必须注册；权限声明存在；插件 manifest 正/负例与 targets 过滤覆盖；`comlino extension explain` 通过 |
| 集成测试 | 网关管线（Mock 上游 SSRF/流式/错误/超时/重试/熔断/限流/配额）、快照发布刷新、DB 仓储/三方言迁移（SQLite 本地 + MySQL/PostgreSQL live 条件执行）、内部接口（快照/实时监控/明细拉取）、多节点插件 lock 一致性 | `nm-runtime/test`、`nm-core/test`、`nm-console/test` | 覆盖成功/失败/取消/边界；`snapshotHash` 条件拉取/原子切换/失败保留旧快照；内部接口超时/回退/降级；未跑 live 方言测试标注 `skipped/unverified` |
| 端到端/浏览器 | 关键页面流程（登录、供应商接入、路由编排、网关创建/对话、监控看板、框架用户/角色页面复用） | 统一使用 `ego-browser` 技能（先加载并按技能要求操作） | 至少验证页面可加载、关键交互/文案/无控制台错误；分别验证匿名/受限/有权限主体与 API 拒绝（401/403/400 无副作用）；SSE/长流场景稳定 |
| 性能/压测 | 网关吞吐/延迟/并发/内存、SSE 并发、限流开销、聚合查询/索引 | k6/autocannon 等（可选） | 建立基线并纳入发布前检查；回归对比 |
| 安全测试 | 权限矩阵、密钥不泄漏（日志/响应/监控）、SSRF、越权、脱敏、注入/超长输入 | 单测 + 手工/扫描 | 每次权限/认证/凭证改动必跑；生产前渗透自测 |

- 测试原则：确定性（固定 fixtures/时间/随机种子）、隔离（每个用例独立状态/无残留定时器）、快速（单测毫秒级）、失败可诊断（断言信息明确）。
- 覆盖率：核心领域/计费/路由/策略/安全路径高覆盖（目标行覆盖≥80%，关键模块≥90%）；不以覆盖率为唯一标准，重点路径/边界/异常必须有断言。
- 必测负例：权限矩阵（匿名 401、无资源 403、有资源成功，拒绝时 handler 未执行/无副作用）；页面 `public`/缺省私有/`resource` 与 `pageResources` 仅收紧；跨域数据访问拒绝；迁移校验和/三方言文件齐全/日期版本连续（框架默认 schema）；插件 manifest 非法/路径穿越/targets 不匹配/lock digest 漂移；OAuth state 重放/过期/跨实例；扩展 lock/target 不匹配；内部接口无 service 身份/网络策略拒绝。
- 现有测试保持绿色：`packages/nm-console/test/contract.test.ts`、`mock-endpoints.test.ts`、当前过渡壳 `apps/shell/test/app.test.ts`（目标阶段改为 `apps/console`/`apps/gateway` 测试）；新增功能同步新增测试；修改契约/资源/打包后更新对应断言。

## 9. 质量门禁与提交流程

### 9.1 每批改动（本地/CI）

1. `pnpm typecheck` 全仓通过（ESLint 接入后追加 `pnpm lint`，含 3.1 文件粒度规则）；
2. 相关包 `vitest run`（当前根 `pnpm test` 含 setup 构建/安装 + 29 测试）；
3. `pnpm build:console` / 目标 `pnpm build` 通过；扩展 `comlino extension validate/explain` 通过；`node scripts/install-extension.mjs` 安装并 lock 更新（若扩展/前端/服务端产物变更）；涉及迁移时执行 `pnpm schema:test` 或等价三方言迁移/catalog 测试；
4. 页面/API 变更：契约测试通过；浏览器验收关键页面；
5. 数据模型/迁移：SQLite/MySQL/PostgreSQL 三方言迁移测试与审查（live 未跑标注 skipped/unverified）；权限/审计影响评估；
6. 观测/日志/敏感数据：隐私与脱敏自检；
7. 文档：更新对应 `docs/tech-design/*` 与 `docs/product-features.md`（如功能变化）；`AGENTS.md` 如规范变化同步（经确认）。

### 9.2 评审清单（PR / Review）

- 边界：是否放在正确包/feature？是否引入禁止依赖（console↔runtime、core→HTTP/UI、client→server）？runtime 功能是否全部在 `nm-runtime`、`apps/gateway` 是否保持超轻量壳？`nm-runtime` 双挂载（gateway / console）是否都可装配且契约测试覆盖？
- 粒度：新增/改动文件是否满足 3.1 阈值（单文件 ≤ 300 行、单方法 ≤ 50 行、一文件一实现类/一路由）？Service/Repository/Endpoint 是否按能力拆分，而非一个大文件堆多个实现类/定义类？是否存在超长方法、过多方法或 `utils.ts` 大杂烩？
- 架构：平台功能是否以 Cordis component/extension 接入、函数式插件是否按 `manifest.yaml`（meta-schema + targets）+ 标准函数 + 标准 Schema 交付？端点是否走 ApiRegistry（`/v1/**` 是否走 GatewayRouteRegistry 受控例外）并声明 access/schema/dataScope/资源码？配置变更是否提交审计并正确触发快照失效/刷新？
- 数据：实体/索引/迁移三方言齐全（SQLite/MySQL/PostgreSQL）？全局表不声明 tenant_id 作用域列且 dataScope none？事务/并发/幂等？查询是否走索引/避免 N+1？大表/分区/清理？
- 架构例外：`/v1/**` 是否经 GatewayRouteRegistry 声明且未散落裸 Fastify 路由？`/api/d/**` 与 `/api/internal/**` 是否全部经 ApiRegistry 且 `internal` 声明正确？插件 manifest 是否含 targets、通过 v1 meta-schema 且无 `ui`（v1）？plugin-lock/digest 是否校验？
- 运行时：热路径是否零 DB？超时/取消/资源释放？熔断/重试/限流语义与错误映射？流式首 token 后不重试？并发/队列有界？
- 安全：密钥/凭证不泄漏？权限四层？SSRF/输入校验/脱敏/审计？AppKey 生命周期正确？
- 观测：指标标签基数可控？日志结构化且无敏感信息？Trace/requestId 关联？告警/健康检查？
- 前端：YAML 规范（PageHeader/Form+Field/列表操作/空态）？access 声明？主题/暗色适配？客户端仅浏览器安全代码？i18n？
- 测试：新增/修改测试是否覆盖规则与边界？契约/权限/失败场景是否覆盖？测试确定性？
- 文档/版本：接口/实体/权限/资源码/插件契约变更同步文档；扩展版本/兼容/lock 更新正确。

### 9.3 新功能交付检查清单

- [ ] 文件粒度：新增/改动文件满足 3.1 阈值（单文件 ≤ 300 行、单方法 ≤ 50 行、一文件一实现类/一路由），超限已拆分
- [ ] 可选能力边界：工具/技能/提示词/搜索/MCP 等功能以 `plugins/` 函数式插件交付（`manifest.yaml` 含 `targets` 并通过 v1 meta-schema + 标准函数 + 标准 Schema），未写入 `nm-core`/`nm-console`/`nm-runtime` 包内；v1 无 `ui`；插件不依赖宿主/Cordis/Comlino；plugin-lock 摘要/targets 校验；插件内定义/配置按文件拆分、入口只声明/转导出；移除插件不影响核心运行
- [ ] 设计文档（本目录对应文档）已更新并评审
- [ ] 包/feature 目录骨架完整（feature-first）
- [ ] Cordis component/extension 装配与清理正确
- [ ] 端点：ApiRegistry、access/schema/resource、错误码、审计、快照刷新（`snapshotHash`）
- [ ] 数据：实体/仓储/服务/迁移（SQLite 本地 dev/快速体验 + MySQL/PostgreSQL 测试与生产，三方言齐全）/索引
- [ ] 前端：页面 YAML、客户端组件/样式/文案、权限声明、空态/loading
- [ ] 测试：单元/契约/集成/权限/浏览器验收通过
- [ ] 观测：指标/日志/Trace 接入，无敏感信息
- [ ] 文档：产品功能文档 + 技术设计文档同步
- [ ] 质量门禁命令全部通过

## 10. 阶段实施建议

| 阶段 | 规范/质量重点 |
| --- | --- |
| 第一阶段（当前） | 保持现有页面 + mock 绿色：`pnpm typecheck`、`pnpm test`（29）、扩展 validate/explain；新页面/端点同步契约测试与 `product-features.md`；禁止把阶段一 mock 逻辑当目标实现（后续替换） |
| 第二阶段 | 建 `nm-core` 完整骨架（实体/三方言迁移/仓储/服务/契约）；`nm-console` 端点接真实 Service/IAM；`nm-runtime` 网关骨架；严格按 feature-first/分层规范与 3.1 最小模块原则（Service/Repository 按能力拆分）；接入 ESLint 文件粒度门禁；权限矩阵与三方言迁移测试；开始替换 mock |
| 第三阶段 | 计费/监控/日志/清理/告警按 06/07/08/11 落地；性能基线与测试；SQLite/MySQL/PostgreSQL 三方言迁移与 SQL 审查（live 方言按环境执行/标注）；运行库接入（Pino/prom-client/Cockatiel 等） |
| 第四阶段 | 扩展/插件规范与示例插件；插件配置注入/诊断；权限/安全评审；第三方扩展接入流程 |
| 第五阶段 | 落地 Console/Gateway 应用并移除过渡 shell；验证 `nm-runtime` 双挂载（gateway 独立数据面 + console 单应用内嵌 runtime 无 gateway）与部署规范/灰度回滚/容量与故障演练；生产签名/lock 校验；运维手册与安全合规检查；发布门禁 |

## 11. 关联文档

- [发布门禁与运维手册](../operations/release-and-runbook.md) · [第三阶段验收报告](../reports/2027-01-02-phase3-acceptance.md) · [压测与故障演练报告](../reports/2027-01-02-phase3-load-test.md)
- [README 文档索引](./README.md) · [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口与契约](./04-api-and-interface-design.md)
- [扩展与插件](./05-extension-and-plugin-system.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [安全与权限](./10-security-and-permissions.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md)
