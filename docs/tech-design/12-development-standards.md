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
  - 新增表/列前先评审：是否可合并到已有 JSON（但不要变成巨表/热点字段），是否有索引与查询需求；数据库设计以 [02 文档](./02-data-model-and-entity-design.md) 的 14 张表清单为基线，新增需说明理由。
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
- 新增依赖需说明用途/体积/维护状态/版本锁定；优先使用本设计指定的运行库（Pino、prom-client、HdrHistogramJS、Cockatiel、Croner、Undici、P-Queue、rate-limiter-flexible、eventsource-parser、systeminformation、decimal.js、Zod）。

### 2.1 常用命令（当前仓库）

```bash
pnpm install
pnpm typecheck
pnpm test                    # setup + vitest run（当前 29 测试）
pnpm build:console           # build nm-console（server + client）
node scripts/install-extension.mjs
pnpm --filter @nexmux/shell dev
pnpm exec comlino extension validate packages/nm-console
pnpm exec comlino extension explain packages/nm-console
```

目标阶段新增命令（建议）：`pnpm --filter @nexmux/nm-core test`、`pnpm --filter @nexmux/nm-runtime test`、`pnpm --filter @nexmux/nm-core migrate:validate`、`pnpm test:e2e`、`pnpm test:load`。

## 3. 仓库与目录规范

- **feature-first**：`nm_provider`、`model`（只读模型目录聚合，无实体/表）、`pricing`、`nm_route`、`access`、`ops`、`monitor`、`stats`、`audit`、`settings`、`debug`、`plugin` 等；禁止全局 `components/`、`endpoints/`、`services/`、`pages/` 大桶（当前 `nm-console/src/client/shared` 为第一阶段共享目录，新增优先按 feature 分目录）。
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
- **Repository 按聚合/查询职责拆分**：一个聚合一个 `XxxRepository`（基础读写、按 ID/唯一键读取）；复杂只读查询、统计聚合、跨表列表拆到独立的 `XxxQueryRepository` / `XxxStatsRepository` 或 `<feature>/domain/repository/` 同目录的 `queries/<name>.query.ts` 独立文件；不得把几十个查询方法塞进一个 Repository；查询条件构建放同目录独立 `*.query.ts` 辅助文件。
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
- `extension.yaml`、`package.json`、`pactor.module.json`、`resource-catalog.yaml` 四文件一致；改名同步 `comlino extension explain`；版本/ID/资源码前缀一致。
- 扩展生命周期固定 `validate → pack → install → plan → apply → migrate → restart`；`plan` 无副作用；`apply` 只写 lock；不在线热装；启动不自动迁移。
- 新功能需要被其他扩展消费时，只导出必要服务接口/模型/契约（保持公开 API 最小），消费者通过 `ctx.get(key)` 使用契约接口，不引用内部实现。

### 4.3 端点与数据域

- 统一 `ApiRegistry` 注册；禁止裸 Fastify 路由；Handler 顺序：认证 → 数据域/归属校验 → 资源授权 → schema/参数校验 → handler → 字段策略/脱敏 → 审计（按框架管线执行；业务补充校验在 Service）。
- 显式 `access`：`public`（匿名）/`authenticated`（仅登录）/`resource`（登录+资源）/`service`/`internal`。管理面新端点默认 `resource`；`public` 仅登录等必要场景。
- 数据域：Nexmux 平台全局表路由声明 `dataScope: { require: 'none', reason: '...' }` 并使用 `globalRepository`；不得绕过仓储直接使用 `EntityManager`/`db.raw`；租户过滤（如需）显式写。
- 请求校验：请求 DTO + JSON Schema（ApiRegistry `schema`）与 Zod/领域校验一致；外部输入不信任；错误使用 `ValidationError`/领域状态码。
- 错误：业务错误用 `<Feature>Codes`（`domain/status/`）与统一 HTTP 映射；框架码不重复定义；错误消息面向用户可读但不泄露内部/密钥/上游敏感信息。
- 写操作：事务包裹业务写 + 框架审计；影响运行时配置的写成功后使配置快照缓存失效（`snapshotHash` 变化），不设 `config_revision` 表/全局修订号；幂等/乐观锁按接口设计（`version`/`Idempotency-Key`）；冲突返回 409 `RESOURCE.VERSION_CONFLICT`；删除/停用前引用校验。
- 观测：端点错误/耗时统一日志/指标；密钥/正文不可进日志；审计写失败必须使业务失败/回滚（强一致场景）或可靠补偿。

### 4.4 数据与迁移

- 实体位于 `nm-core`；表名/列名 snake_case，**所有业务表统一 `nm_` 前缀**（如 `nm_provider`、`nm_request_log`）；**遵循 Comlino 库表结构规范**：业务命名主键 `<entity>_id`（禁止裸 `id`），`varchar(32)`（`FIELD_LENGTH.id`），值为 `<3 位 prefix>_<12 位 Base36 Snowflake>`（总长 16，每个实体唯一 3 位 `static idPrefix()`）；字符串长度仅 2 的幂（`8/16/32/64/128/256/512/1024`）；外键/引用列 `<entity>_id` + 逻辑关联（无物理 FK）；审计列、状态字段、JSON 类型按 [02 文档](./02-data-model-and-entity-design.md)。
- 迁移位于 `nm-core/migrations/{sqlite,mysql}/`；**开发/测试环境使用嵌入式 SQLite，正式环境使用 MySQL**；双引擎迁移同步并保持语义一致；禁止修改已发布迁移；命名/执行遵循 Comlino 数据库迁移规范；迁移独立部署执行（生产禁止启动自动建表/迁移）。不在本项目引入 PostgreSQL。
- 索引/约束：唯一索引覆盖业务唯一键；外键关联尽量用应用层 + 查询索引（或按框架规范）；大表时间索引/分区；新增查询必须评估执行计划/索引。
- repository 单元测试使用 SQLite 内存/临时文件库；CI 使用 MySQL 容器验证 MySQL 迁移与关键查询；测试数据隔离/回滚；同一查询/约束在 SQLite 与 MySQL 双引擎测试通过。

## 5. 前端开发规范（Pactor + Comlino Page）

- 页面 YAML 只存在服务端；不拷贝到 `public`/`dist`/静态目录；`src/pages/sitemap.yaml` 只声明页面路由，菜单由应用 sitemap 定义。
- 页面契约：
  - 一级页面首块 `PageHeader`（不写页面级面包屑）；详情页返回按钮放在 PageHeader 右侧/规范位置；页面显式 `access`（`public` / `resource`；缺省私有/需登录；当前第一阶段 mock 页面多为 public，目标迁移）。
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
- 模块与打包：`pactor.module.json` 的 `id`/`basePath`/`targets` 与扩展一致；`pactor module build` 产物 `dist-module/`；修改后运行 `pactor module validate`/契约测试；模块页面 basePath 稳定。

## 6. 扩展/插件开发规范

- 扩展开发按 `comlino generate extension` / `pactor-module` 完整骨架：四配置文件、`contributions.ts`/`component.ts`、`resource-catalog.yaml`、`resources/i18n`、页面/客户端/测试；不得只丢几个文件。
- 官方插件统一放仓库根目录 `plugins/<type>/<name>/`：`providers/`（供应商，含订阅/OAuth 授权）、`tools/`（工具/技能/提示词/MCP 功能，可按需附带页面/插槽）、`monitors/`（监控）、`middleware/`（中间件）；页面不是独立插件类型（任何插件可按需声明页面/插槽）；每个插件独立扩展包（package.json/nexmux.plugin.ts/源码/test），纳入 pnpm workspace `plugins/*/*`，经 SDK 构建/校验/打包，不享受绕过权限/审计的特权。
- **核心包零内置可选能力**：`nm-core`/`nm-console`/`nm-runtime` 只提供插件契约、registry、调用入口与通用页面容器，不定义具体工具、技能、提示词、搜索、MCP、默认供应商模板、监控或可选中间件实现；`plugins/` 下所有插件停用/移除后系统仍能启动、配置、路由与基础模型调用。工具/技能/提示词/MCP 等常用能力以 **tool-skill 类型**插件放 `plugins/tools/<name>/`（一个插件可含相关多个定义，但一工具/一技能/一提示词一文件、配置按能力拆文件、`nexmux.plugin.ts` 只聚合，遵循 3.1 最小模块原则，禁止单文件堆大量定义与配置）。**不要机械按示例建包**：MCP 不是独立插件类型（通用 `mcp-connector` 一个插件管多个 MCP Server，仅在特殊鉴权/精选工具/领域提示词时才拆 `mcp-<name>`）；搜索只是工具插件；PromptSkill 是工具/技能类插件的提示词能力形态，按主题组织成包，不按单条提示词建插件。
- **供应商插件按能力域组织，一个插件可包含多个供应商**：禁止按供应商逐个拆插件包；官方默认供应商库为 `plugins/providers/default-providers/`，在一个插件内聚合多个 `ProviderTemplate` 与所需 `ProviderAdapter`（复用内置协议适配器，特殊厂商才自带 adapter）。模板按供应商拆文件（如 `src/server/providers/<provider>.ts`），`nexmux.plugin.ts` 只做聚合声明（遵循 3.1 最小模块原则）。系统初始化不预置任何供应商，模板仅在插件注册表中，用户从模板创建后才写入 `nm_provider`。
- **MCP 功能插件**：核心不内置 MCP 宿主；通用接入放 `plugins/tools/mcp-connector/`，具体 MCP Server 功能可拆 `plugins/tools/mcp-<name>/`；连接配置/认证走插件 `setup`/`auth`，MCP tools/prompts 映射到 `tools`/`promptSkills` 注册表，沿用统一权限/配额/审计与清理，不新增核心表/接口。
- 插件开发：优先使用 `@nexmux/plugin-sdk` 的 `defineNexmuxPlugin` 与声明式定义（`defineProviderAdapter` / `defineProviderTemplate` / `defineTool` / `definePromptSkill` / `defineMonitor` / `defineMiddleware` / `defineRoutingStrategy` / `definePricingRule` / `defineNotifier`；任何插件可按需附加 `definePage` / `defineToolPage` / `defineSlot` 页面贡献）——SDK 负责封装 Cordis registry 注册/清理、Zod 配置校验、`setup` 设置字段与 `auth` 授权定义、资源码/四文件生成与页面组件导出；也可按底层契约手写 Cordis 组件，但仍须依赖 `nm-core` 契约接口。
- 安装后初始化：需要配置/授权的插件必须声明 `setup` 字段（text/password/select/switch/number/url 等，secret 用 secret 字段只存密文/引用）与/或 `auth`（api_key 校验、oauth2 授权码+PKCE 回调、device_code、custom）；状态机落 `nm_plugin_instance`（INSTALLED/NEEDS_CONFIG/NEEDS_AUTH/AUTHORIZING/READY/ERROR），密钥/Token 存框架 SecretStore 或加密列，页面/日志/响应不回显明文；OAuth 必须校验 state、限制 redirect 白名单、使用 PKCE；授权/配置变更写框架审计。
- 插件能力可同时覆盖**后端功能扩展**（供应商适配、工具/提示词技能、监控采集、中间件等）与**页面展示扩展**（独立页面、插槽组件/页签/工具页）；页面插槽组件仅通过 SDK client/标准 API 取数，不直接访问宿主内部。
- 插件交付与安装：必须按 Comlino 扩展规范输出四文件与不可变制品；支持 NPM 包/代码仓库（Git tag/commit）/本地 tgz 安装（经 `nexmux-plugin add/pack` 封装，默认走扩展生命周期，不在线热装）；插件配置走 `extension.yaml.configuration`（Zod/JSON Schema）+ 环境 secret 引用；生产签名/lock 校验；版本兼容（`compatibility`）与依赖声明正确。
- 插件执行约束：失败/超时隔离、有界队列/Observer 丢弃计数、工具输入/输出校验与权限、超时/取消、指标/日志脱敏与诊断按 [05 文档](./05-extension-and-plugin-system.md)；插件不得绕过鉴权/限流/计费/审计。
- 版本与兼容：`extension.yaml` 的 `compatibility`（comlino/cordis/pactor/databases）与依赖声明正确；升级框架/插件需运行 `comlino extension explain` 检查跨文件契约与 lock 更新；生产锁签名/verifyLock。
- 插件测试：注册/卸载清理、命名冲突（禁止覆盖官方/已有插件，第三方 `<plugin>/<name>`）、超时/异常/熔断/降级、配置校验、资源码/页面契约。

## 7. 安全与日志规范（开发视角）

- 凭证/密钥（Provider API Key、AppKey Secret、密码、Token）：不落日志/事件/监控标签/Trace；不以明文入库；响应只展示一次或掩码；`redact` 清单与脱敏工具统一使用；代码评审必查。
- 权限：每个新端点/页面必须同时声明并测试 access/资源码；禁止用菜单/前端隐藏代替服务端授权；权限矩阵测试覆盖未登录/无权限/有权限。
- 审计：所有管理写操作（创建/更新/启停/删除/发布/设置/插件变更、AppKey 轮换等）通过 Comlino Audit 服务记录（脱敏 before/after、diff、context、requestId/IP/UA）；敏感操作确认弹窗与提示；Nexmux 不建审计表/审计接口，登录日志/用户/角色/权限同样复用基础框架。
- 输入与输出：校验 schema/Zod；限制 body 大小/字符串长度/数值范围；日志/错误脱敏；避免在日志记录完整 prompt/response（`logContentPolicy=FULL` 时明细写入 Runtime 本地明细日志，受单条上限/截断/脱敏/`detailLogRetentionDays` 策略与独立清理任务控制，不落 MySQL）。
- SSRF/外链：Provider URL/图标/模型拉取/Webhook 等外部请求做 URL 校验（协议/内网拒绝/重定向限制）；出站代理/超时/取消。
- 依赖安全：lockfile 固定版本；新增依赖评估/审计；生产扩展签名/lock 校验，`allowUnsigned` 仅限本地/非生产。

## 8. 测试体系

| 层级 | 范围 | 工具/位置 | 要求 |
| --- | --- | --- | --- |
| 单元测试 | 领域 Model/Service 规则、计费/路由策略/协议转换、客户端组件逻辑 | Vitest，`test/` 与源码同包 | 覆盖边界/错误分支；纯函数优先；不依赖网络/真实时钟（假时钟/注入） |
| 契约测试 | 页面 YAML ↔ `/api/d/**` 端点、资源目录/打包、扩展四文件一致性、OpenAPI schema | `nm-console/test/contract.test.ts`、`mock-endpoints.test.ts`、schema 测试 | 新页面/端点必须更新契约；页面引用的所有 API 必须注册；权限声明存在 |
| 集成测试 | 网关管线（Mock 上游 SSRF/流式/错误/超时/重试/熔断/限流/配额）、快照发布刷新、DB 仓储/迁移（SQLite 内存 + MySQL 容器） | `nm-runtime/test`、`nm-core/test` | 覆盖成功/失败/取消/边界；`snapshotHash` 条件拉取/原子切换/失败保留旧快照 |
| 端到端/浏览器 | 关键页面流程（登录、供应商接入、路由编排、网关创建/对话、监控看板、框架用户/角色页面复用） | Playwright/ego-browser 或现有验收脚本 | 至少验证页面可加载、关键交互/文案/无控制台错误；SSE/长流场景稳定 |
| 性能/压测 | 网关吞吐/延迟/并发/内存、SSE 并发、限流开销、聚合查询/索引 | k6/autocannon 等（可选） | 建立基线并纳入发布前检查；回归对比 |
| 安全测试 | 权限矩阵、密钥不泄漏（日志/响应/监控）、SSRF、越权、脱敏、注入/超长输入 | 单测 + 手工/扫描 | 每次权限/认证/凭证改动必跑；生产前渗透自测 |

- 测试原则：确定性（固定 fixtures/时间/随机种子）、隔离（每个用例独立状态/无残留定时器）、快速（单测毫秒级）、失败可诊断（断言信息明确）。
- 覆盖率：核心领域/计费/路由/策略/安全路径高覆盖（目标行覆盖≥80%，关键模块≥90%）；不以覆盖率为唯一标准，重点路径/边界/异常必须有断言。
- 现有测试保持绿色：`packages/nm-console/test/contract.test.ts`、`mock-endpoints.test.ts`、当前过渡壳 `apps/shell/test/app.test.ts`（目标阶段改为 `apps/console`/`apps/gateway` 测试）；新增功能同步新增测试；修改契约/资源/打包后更新对应断言。

## 9. 质量门禁与提交流程

### 9.1 每批改动（本地/CI）

1. `pnpm typecheck` 全仓通过（ESLint 接入后追加 `pnpm lint`，含 3.1 文件粒度规则）；
2. 相关包 `vitest run`（当前根 `pnpm test` 含 setup 构建/安装 + 29 测试）；
3. `pnpm build:console` / 目标 `pnpm build` 通过；扩展 `comlino extension validate/explain` 通过；`node scripts/install-extension.mjs` 安装并 lock 更新（若扩展/前端/服务端产物变更）；
4. 页面/API 变更：契约测试通过；浏览器验收关键页面；
5. 数据模型/迁移：SQLite/MySQL 双引擎迁移测试与审查；权限/审计影响评估；
6. 观测/日志/敏感数据：隐私与脱敏自检；
7. 文档：更新对应 `docs/tech-design/*` 与 `docs/product-features.md`（如功能变化）；`AGENTS.md` 如规范变化同步（经确认）。

### 9.2 评审清单（PR / Review）

- 边界：是否放在正确包/feature？是否引入禁止依赖（console↔runtime、core→HTTP/UI、client→server）？runtime 功能是否全部在 `nm-runtime`、`apps/gateway` 是否保持超轻量壳？`nm-runtime` 双挂载（gateway / console）是否都可装配且契约测试覆盖？
- 粒度：新增/改动文件是否满足 3.1 阈值（单文件 ≤ 300 行、单方法 ≤ 50 行、一文件一实现类/一路由）？Service/Repository/Endpoint 是否按能力拆分，而非一个大文件堆多个实现类/定义类？是否存在超长方法、过多方法或 `utils.ts` 大杂烩？
- 架构：是否以 Cordis component/extension 方式接入？端点是否走 ApiRegistry 并声明 access/schema/resource？配置变更是否提交审计并正确触发快照失效/刷新？
- 数据：实体/索引/迁移 SQLite/MySQL 双引擎？事务/并发/幂等？查询是否走索引/避免 N+1？大表/分区/清理？
- 运行时：热路径是否零 DB？超时/取消/资源释放？熔断/重试/限流语义与错误映射？流式首 token 后不重试？并发/队列有界？
- 安全：密钥/凭证不泄漏？权限四层？SSRF/输入校验/脱敏/审计？AppKey 生命周期正确？
- 观测：指标标签基数可控？日志结构化且无敏感信息？Trace/requestId 关联？告警/健康检查？
- 前端：YAML 规范（PageHeader/Form+Field/列表操作/空态）？access 声明？主题/暗色适配？客户端仅浏览器安全代码？i18n？
- 测试：新增/修改测试是否覆盖规则与边界？契约/权限/失败场景是否覆盖？测试确定性？
- 文档/版本：接口/实体/权限/资源码/插件契约变更同步文档；扩展版本/兼容/lock 更新正确。

### 9.3 新功能交付检查清单

- [ ] 文件粒度：新增/改动文件满足 3.1 阈值（单文件 ≤ 300 行、单方法 ≤ 50 行、一文件一实现类/一路由），超限已拆分
- [ ] 可选能力边界：工具/技能/提示词/搜索/MCP 等功能以 `plugins/` 独立插件交付，未写入 `nm-core`/`nm-console`/`nm-runtime` 包内；插件内定义/配置按文件拆分、入口只聚合；移除插件不影响核心运行
- [ ] 设计文档（本目录对应文档）已更新并评审
- [ ] 包/feature 目录骨架完整（feature-first）
- [ ] Cordis component/extension 装配与清理正确
- [ ] 端点：ApiRegistry、access/schema/resource、错误码、审计、快照刷新（`snapshotHash`）
- [ ] 数据：实体/仓储/服务/迁移（SQLite 开发 + MySQL 生产）/索引
- [ ] 前端：页面 YAML、客户端组件/样式/文案、权限声明、空态/loading
- [ ] 测试：单元/契约/集成/权限/浏览器验收通过
- [ ] 观测：指标/日志/Trace 接入，无敏感信息
- [ ] 文档：产品功能文档 + 技术设计文档同步
- [ ] 质量门禁命令全部通过

## 10. 阶段实施建议

| 阶段 | 规范/质量重点 |
| --- | --- |
| 第一阶段（当前） | 保持现有页面 + mock 绿色：`pnpm typecheck`、`pnpm test`（29）、扩展 validate/explain；新页面/端点同步契约测试与 `product-features.md`；禁止把阶段一 mock 逻辑当目标实现（后续替换） |
| 第二阶段 | 建 `nm-core` 完整骨架（实体/迁移/仓储/服务/契约）；`nm-console` 端点接真实 Service/IAM；`nm-runtime` 网关骨架；严格按 feature-first/分层规范与 3.1 最小模块原则（Service/Repository 按能力拆分）；接入 ESLint 文件粒度门禁；权限矩阵与迁移测试；开始替换 mock |
| 第三阶段 | 计费/监控/日志/清理/告警按 06/07/08/11 落地；性能基线与测试；SQLite/MySQL 双引擎迁移与 SQL 审查；运行库接入（Pino/prom-client/Cockatiel 等） |
| 第四阶段 | 扩展/插件规范与示例插件；插件配置注入/诊断；权限/安全评审；第三方扩展接入流程 |
| 第五阶段 | 落地 Console/Gateway 应用并移除过渡 shell；验证 `nm-runtime` 双挂载（gateway 独立数据面 + console 单应用内嵌 runtime 无 gateway）与部署规范/灰度回滚/容量与故障演练；生产签名/lock 校验；运维手册与安全合规检查；发布门禁 |

## 11. 关联文档

- [README 文档索引](./README.md) · [整体架构](./01-overall-architecture.md) · [模块与包结构](./03-module-and-package-structure.md) · [接口与契约](./04-api-and-interface-design.md)
- [扩展与插件](./05-extension-and-plugin-system.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
- [模型调用技术方案](./09-model-invocation-design.md) · [安全与权限](./10-security-and-permissions.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md)
