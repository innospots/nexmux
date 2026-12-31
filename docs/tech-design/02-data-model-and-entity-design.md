# 02 数据模型与数据库实体设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；逻辑模型，落地时按 MikroORM 实体 + SQLite/MySQL 双引擎迁移实现） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [接口设计](./04-api-and-interface-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md) · [安全与权限](./10-security-and-permissions.md) |
| 数据库 | 开发/测试：嵌入式 SQLite（文件/内存）；正式环境：MySQL；MikroORM 双引擎迁移 |

## 1. 设计原则与边界

### 1.1 务实建模原则

1. **复用基础框架能力**：登录日志、操作审计（访问日志）、用户/角色/权限等由 Comlino 基础框架提供（Identity / IAM / Resource / Audit / LoginAudit 及其表与 API），**Nexmux 不重复定义表、实体、服务或接口**；控制台对应页面直接复用框架能力/UI 或调用框架接口。
2. **表数量可控、单表不过宽**：
   - 不为范式过度拆表：无独立查询/过滤需求的值对象、快照、子项（规则/档位/时段倍率/尝试/决策/定价快照）内聚为 JSON 列，减少 join 与表数量；
   - 也不做"一张巨表"：安全凭证、列表主数据、子项集合、高频大字段（请求正文）按读写模式与生命周期合理拆分（如 `request_payload` 与 `request_log` 分离，便于留存策略与清理）。
3. **围绕查询与写入模式设计索引**：所有高频列表/聚合查询有明确索引或走预聚合表；JSON 列用于展示/快照/低选择性配置，不承担高频复杂过滤（需要过滤的维度保留标量列）。
4. **不可变快照优先**：路由版本、定价、请求计费快照、配置 revision 以不可变数据/JSON 固化，保证历史可追溯，避免多表关联重建历史。
5. **全局平台表**：Nexmux 业务表为平台级全局表（预留 `tenant_id VARCHAR(40) DEFAULT ''`，`''` 表示系统/平台）；路由使用 `dataScope: { require: 'none', reason }` + `globalRepository` 显式过滤。后续多租户再评估。

### 1.2 通用字段规范

| 项 | 约定 |
| --- | --- |
| 主键 | `id VARCHAR(40)`：3 位前缀 + ULID（`prv_` provider、`pcr_` credential、`pmd_` provider_model、`mod_` model、`mpr_` model_price、`rt_` route、`rts_` route_version、`clt_` client、`cak_` app_key、`cpr_` client_policy_rule、`qws_` quota_window_snapshot、`ctp_` client_template、`rlog_` request_log、`rpl_` request_payload、`mag_` metric_aggregate、`alr_` alert_rule、`ale_` alert_event、`cfg_` config_revision、`svs_` service_setting、`aps_` appearance_setting、`pin_` plugin_instance） |
| 业务编码 | `provider.code`、`model.code`、`route.code`、`route.alias`、`client.code`、`client_template.code` 唯一索引；长度/字符由领域校验 |
| 时间 | 全部 `DATETIME(3)` UTC 存储；`created_at`/`updated_at` 由实体基类维护；业务时间显式命名 |
| 审计列 | 配置类实体带 `created_by`、`updated_by`、`created_at`、`updated_at`（操作者 id/用户名快照）；实际审计记录由 Comlino Audit 负责 |
| 金额/Token | 金额 `DECIMAL(20,8)` + `currency`；Token `BIGINT`；延迟 `INT` 毫秒；Decimal.js 计算后落定点字符串/定点数 |
| 状态字段 | 短稳定字符串枚举（`ENABLED`/`DISABLED`、`DRAFT`/`ENABLED`/`DISABLED` 等）；业务错误码在 `domain/status` 定义，与持久化状态分离 |
| JSON | MySQL `JSON` / SQLite `TEXT`（应用层统一 JSON 序列化/解析）；结构由 Zod 校验并带 `schema_version`（放入 JSON 或实体常量） |
| 删除 | 有引用关系的对象优先停用；物理删除前校验引用；配置变更写 `config_revision`（影响运行时） |

### 1.3 复用 Comlino 基础框架（不建表、不定义实体/接口）

以下能力由 `@comlino/*` 提供，Nexmux 只在产品页面/端点中消费：

| 能力 | 框架提供 | Nexmux 使用方式 | Nexmux 不做 |
| --- | --- | --- | --- |
| 用户管理 | Admin IAM Identity/User 实体、用户 CRUD、状态、密码重置、首次改密 | 产品「系统 → 用户」页面/接口复用框架；Nexmux 业务表仅记录 `created_by` 等操作者 id | 不建 `user`/`password` 表，不写用户 API/重置密码服务 |
| 角色与权限 | IAM Role / Grant / Binding / ResourceCatalog / 会话角色解析 | 资源码注册到框架 ResourceCatalog；角色/授权/成员页面复用框架接口与组件 | 不建 `role`/`grant`/`binding` 表，不重复实现授权判定 |
| 登录日志 | 框架 LoginAudit（登录成功/失败记录、查询） | 「系统 → 登录日志」复用框架日志管理与查询 | 不建 `login_log` 表，不写登录日志接口 |
| 操作审计（访问日志） | 框架 Audit（操作记录、操作者/动作/资源/结果、变更前后/差异/上下文、查询） | 「系统 → 访问日志」复用框架审计页面/API；Nexmux 写操作通过框架审计钩子/服务记录（含 resource/action/before/after/context） | 不建 `audit_operation` 表，不写审计表/详情接口；不在业务表复制审计记录 |
| 会话认证 | Admin 身份会话、Cookie/CSRF、密码策略 | 控制台登录、页面/端点鉴权复用 | 不重复实现 Session/登录认证体系 |
| 字典/设置基础设施（如有） | 框架 Settings/Dictionary 能力 | 可复用以减少重复表；Nexmux 仅保留平台业务专用设置（见设置域） | 不重复造框架已有的字典/配置存储 |

> 当前第一阶段 mock 中出现的 `/api/d/iam-*`、`audit-*`、`users` 等模拟端点仅用于页面原型；目标实现应替换为 Comlino 框架能力，不进入真实 `nm-core` 表结构。

## 2. 表清单与分组（共 22 张业务表）

> 控制原则：Provider/Model/Route/Access 主数据各自 2~5 张；运行数据将尝试/决策/计费快照内聚到 `request_log`（JSON），仅保留 `request_log` + `request_payload` + `metric_aggregate`；设置/修订 3 张；告警 2 张。无重复的 IAM/Audit/Login 表。

| 域 | 表 | 说明 |
| --- | --- | --- |
| Provider（3） | `provider` | 供应商主体与连接/高级配置（advanced JSON） |
| | `provider_credential` | 供应商凭证（加密密钥/权重/状态/轮换） |
| | `provider_model` | 供应商模型目录 + 模型资产绑定（合表：目录属性 + `model_id` 绑定权重/倍率） |
| Model（2） | `model` | 逻辑模型资产（基本信息、默认参数、能力） |
| | `model_price` | 定价版本（档位、时段倍率内聚 JSON，单表版本化） |
| Route（3） | `route` | 路由主数据 + 当前草稿配置（规则/意图/策略参数内聚） |
| | `route_version` | 不可变发布快照（含成员/规则）与变更摘要 |
| | `route_member` | 路由成员关系（引用模型、权重/优先级/顺序/状态，便于引用校验与索引） |
| Access（5） | `client` | 网关主数据（对外协议、路径、路由授权、有效期等） |
| | `client_app_key` | AppKey（ID、哈希、提示、状态、过期、轮换） |
| | `client_policy_rule` | 统一规则表（配额 QUOTA / 限流 RATE_LIMIT，kind + config JSON） |
| | `quota_window_snapshot` | 配额窗口用量快照（对账/多实例同步） |
| | `client_template` | 网关模板（配置快照 JSON） |
| Ops / 计费（3） | `request_log` | 调用日志主表（核心标量 + usage/cost/trace JSON，替代原 request_attempt/route_decision/billing_record） |
| | `request_payload` | Prompt/Response 正文留存（按策略、独立生命周期与清理） |
| | `metric_aggregate` | 指标预聚合（minute/hour/day × 维度） |
| Monitor（2） | `alert_rule` | 告警规则 |
| | `alert_event` | 告警事件/状态/通知摘要 |
| 设置/修订（3） | `service_setting` | 平台服务设置（单行） |
| | `appearance_setting` | 外观与导航配置（单行/作用域） |
| | `config_revision` | 配置修订/发布记录与快照摘要（可选正文） |
| Plugin（1） | `plugin_instance` | 插件实例通用状态：配置（非敏感）/密钥引用/授权状态/生命周期（唯一插件运行时表） |

## 3. 实体关系概览

```mermaid
erDiagram
  PROVIDER ||--o{ PROVIDER_CREDENTIAL : has
  PROVIDER ||--o{ PROVIDER_MODEL : supplies
  MODEL ||--o{ PROVIDER_MODEL : "bound as (nullable)"
  MODEL ||--o{ MODEL_PRICE : "versions"
  ROUTE ||--o{ ROUTE_VERSION : versions
  ROUTE ||--o{ ROUTE_MEMBER : contains
  MODEL ||--o{ ROUTE_MEMBER : "referenced by"
  CLIENT ||--o{ CLIENT_APP_KEY : owns
  CLIENT ||--o{ CLIENT_POLICY_RULE : policies
  CLIENT ||--o{ QUOTA_WINDOW_SNAPSHOT : quotaWindows
  CLIENT_TEMPLATE ||--o{ CLIENT : "instantiated as (optional)"
  CLIENT ||--o{ REQUEST_LOG : receives
  ROUTE ||--o{ REQUEST_LOG : "routes (denormalized)"
  REQUEST_LOG ||--o| REQUEST_PAYLOAD : "payload (optional)"
```

## 4. 实体明细

### 4.1 Provider 域

#### `provider`

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `code` | varchar(64) | UNIQUE | 供应商标识（`openai` / `relay-acme`） |
| `name` | varchar(128) | NOT NULL | 名称 |
| `icon` | varchar(128) | | 图标标识 |
| `category` | varchar(32) | INDEX | `vendor` / `cloud` / `relay` / `local` / `custom` |
| `description` | varchar(512) | | 描述 |
| `protocol` | varchar(64) | NOT NULL | 默认协议 |
| `base_url` | varchar(512) | NOT NULL | 上游 Base URL |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `key_status` | varchar(16) | | `pending` / `configured` / `invalid` |
| `available` | tinyint(1) | | 可用状态（派生快照，便于列表） |
| `health_status` | varchar(16) | | `healthy` / `degraded` / `down` / `unknown` |
| `health_checked_at` | datetime(3) | | 最近健康检查 |
| `models_synced_at` | datetime(3) | | 最近模型目录同步 |
| `source_template` | varchar(64) | | 来源供应商库模板 |
| `advanced_json` | json | | 高级配置：协议能力、默认模型参数、路由容错、限额费用、请求头/标签/透传/User-Agent、代理/隐私脱敏等（按产品分组结构，Zod 校验） |
| `tenant_id` / `created_by` / `updated_by` / `created_at` / `updated_at` | | | 通用 |

索引：`uk_provider_code(code)`、`idx_provider_status(status)`、`idx_provider_category(category)`。

#### `provider_credential`

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `provider_id` | varchar(40) | INDEX, 逻辑 FK | |
| `name` | varchar(128) | | 凭证名称 |
| `secret_cipher` | text | NOT NULL | 加密后的 API Key/Secret（AES-256-GCM，主密钥/KMS 保护） |
| `secret_hint` | varchar(32) | | 掩码提示（末 4 位） |
| `key_version` | int | | 加密/轮换版本 |
| `weight` | int | | 权重（默认 100） |
| `priority` | int | | 优先级（可空） |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` / `INVALID` |
| `expires_at` | datetime(3) | | 可选过期 |
| `last_used_at` / `last_verified_at` | datetime(3) | | 最近使用/校验 |
| `extra_json` | json | | 非敏感扩展元数据 |

索引：`idx_pcred_provider_status(provider_id, status)`。唯一（可选）：`uk_pcred_provider_name(provider_id, name)`。

#### `provider_model`（供应商模型目录 + 模型资产绑定）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `provider_id` | varchar(40) | INDEX, 逻辑 FK | 供应商 |
| `upstream_model_id` | varchar(160) | NOT NULL | 上游模型 ID（如 `o4-mini`、`claude-sonnet-4-20250514`） |
| `display_name` | varchar(160) | | 展示名 |
| `series` | varchar(80) | | 系列分组 |
| `context_window` | int | | 上下文窗口 |
| `max_output` | int | | 最大输出 |
| `enabled` | tinyint(1) | | 目录条目是否启用/被选用 |
| `is_custom` | tinyint(1) | | 手动添加 |
| `synced_at` | datetime(3) | | 最近同步 |
| `config_json` | json | | 模型目录属性与单模型设置：模态/能力/推理档位/目录价格/列名与上游模型 ID/图片输入/思考等级/请求头/系统提示词等 |
| `model_id` | varchar(40) | INDEX, 可空 | 绑定到逻辑 Model（模型资产） |
| `weight` | int | | 绑定分流权重（默认 100） |
| `priority` | int | | 绑定优先级 |
| `cost_rate` | decimal(12,4) | | 成本倍率（默认 1） |
| `billing_rate` | decimal(12,4) | | 计费倍率（默认 1） |
| `binding_status` | varchar(16) | | 绑定状态 `ENABLED` / `DISABLED` |
| `binding_config_json` | json | | 绑定级时段倍率/参数覆盖等 |

唯一索引：`uk_pmodel_provider_upstream(provider_id, upstream_model_id)`；查询索引：`idx_pmodel_model(model_id, binding_status)`、`idx_pmodel_provider_enabled(provider_id, enabled)`。

> 合表说明：目录条目天然属于某个供应商；逻辑模型绑定到目录条目时在同一行记录 `model_id` 及绑定策略，避免为"目录表 + 绑定表"两张高度重合的表。未绑定的目录条目 `model_id=NULL`；删除模型前校验 `model_id` 引用。

### 4.2 Model 域

#### `model`（模型资产）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `code` | varchar(160) | UNIQUE | 模型编码（如 `openai~o4-mini`） |
| `name` | varchar(160) | NOT NULL | 名称 |
| `type` | varchar(32) | INDEX | 类型（单模型/推理/嵌入/多模态等） |
| `vendor` | varchar(64) | INDEX | 厂商展示 |
| `description` | varchar(1024) | | 描述 |
| `context_window` | int | | 上下文窗口 |
| `max_output` | int | | 最大输出 |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `default_params_json` | json | | 默认参数（temperature/top_p/top_k/max_tokens/penalties/reasoning_effort/seed/stop/response_format 等，Zod schema） |
| `capabilities_json` | json | | 能力开关（stream/vision/tools/cache/reasoning…） |
| `source_provider_model_id` | varchar(40) | | 来源供应商模型（可空） |
| `current_price_version_id` | varchar(40) | | 当前生效定价版本（冗余指针） |
| `last_updated_at` | datetime(3) | | 最近变更 |
| `tenant_id` / `created_by` / `updated_by` / `created_at` / `updated_at` | | | 通用 |

- 规格摘要/定价摘要等展示字段由上下文字段派生，不冗余存储（避免双写不一致）。

#### `model_price`（定价版本，档位/时段倍率内聚 JSON）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `model_id` | varchar(40) | INDEX, 逻辑 FK | 模型 |
| `version` | int | | 版本号（model 内递增） |
| `status` | varchar(16) | INDEX | `DRAFT` / `ACTIVE` / `ARCHIVED` |
| `currency` | varchar(8) | | `USD` / `CNY` / `EUR` |
| `effective_at` | datetime(3) | | 生效时间（UTC） |
| `tiers_json` | json | NOT NULL | 分档价格数组：`[{ "upto": 128000, "input": "2.5", "output": "10", "cacheRead": "1.25", "cacheWrite": null }]`（`upto=null` 表示 ∞；按 input_tokens 分档） |
| `time_rules_json` | json | | 时段倍率数组：`[{ "days": ["MON",...], "start": "09:00", "end": "18:00", "multiplier": "1.2" }]`；空数组=全天标准价 |
| `note` | varchar(512) | | 变更说明 |
| `created_by` / `created_at` | | | 通用 |

唯一索引：`uk_mprice_model_version(model_id, version)`；查询索引：`idx_mprice_model_active(model_id, status, effective_at)`。

> 定价永远按版本整体读取/快照，不会单独查询某档位/某时段；因此档位与时段规则内聚 JSON，不单独建 `price_tier` / `price_time_rule` 表。

### 4.3 Route 域

#### `route`（路由主数据 + 当前草稿配置）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `code` | varchar(64) | UNIQUE | 内部编码（页面/日志/监控使用） |
| `name` | varchar(128) | NOT NULL | 名称 |
| `alias` | varchar(128) | UNIQUE | 对外模型 ID（客户端 model 字段） |
| `remark` | varchar(1024) | | 备注说明 |
| `type` | varchar(16) | | `single` / `pool` |
| `path` | varchar(256) | | 入口路径（如 `/v1/chat/completions`） |
| `protocol` | varchar(64) | | 对外协议（OpenAI Chat/Responses/Embeddings） |
| `operation` | varchar(64) | | 操作（chat.completions/responses/embeddings） |
| `strategy` | varchar(32) | | `FIXED` / `PRIORITY` / `WEIGHTED` / `BALANCED` / `CHEAPEST` / `FASTEST` / `FAILOVER` / `ROUND_ROBIN` |
| `status` | varchar(16) | INDEX | `DRAFT` / `ENABLED` / `DISABLED` |
| `config_json` | json | | 路由配置（当前草稿）：`rules[]`（分发规则：条件+目标数组）、`intentModels[]`、`scheduling`（限流/繁忙/首字超时/并发）、`context`（上下文/压缩/最大输出）、`session`（粘性/审查/推理强度/可选档位）、`modelList`（展示方式/动态匹配模式）、`content`（脱敏/图像/意图置信度）、其他扩展；Zod schema 校验 |
| `current_version_id` | varchar(40) | | 当前发布版本 id（草稿与发布可不同，页面显示未发布标记） |
| `published_at` / `published_by` | datetime(3)/varchar(40) | | 最近发布 |
| `has_unpublished_changes` | tinyint(1) | | 草稿与发布版本差异标记 |
| `tenant_id` / `created_by` / `updated_by` / `created_at` / `updated_at` | | | 通用 |

索引：`uk_route_code(code)`、`uk_route_alias(alias)`、`idx_route_status(status)`。策略/规则/调度等配置作为一个整体读写与快照，放 `config_json`，避免为每条规则/枚举项拆多张低价值表；需要条件匹配的规则在快照构建时编译缓存。

#### `route_member`（路由成员关系）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `route_id` | varchar(40) | INDEX, 逻辑 FK | 路由 |
| `model_id` | varchar(40) | INDEX, 逻辑 FK | 逻辑模型 |
| `member_role` | varchar(16) | | `PRIMARY` / `BACKUP` / `MEMBER` |
| `weight` | int | | 分流权重 |
| `priority` | int | | 优先级顺序（越小越先） |
| `status` | varchar(16) | | `ENABLED` / `DISABLED` |
| `order_index` | int | | 展示/尝试顺序 |
| `override_json` | json | | 成员级参数覆盖/约束（可选） |

唯一索引：`uk_rmember_route_model(route_id, model_id)`；查询索引：`idx_rmember_model(model_id)`（用于删除/停用模型前引用校验）、`idx_rmember_route_order(route_id, order_index)`。

> `route_member` 单独成表而非 JSON 的理由：它是模型被路由引用检查与统计（模型详情「路由引用」）的关联维度，需要索引与唯一约束；规则/意图模型等纯配置项内聚在 `route.config_json`。

#### `route_version`（不可变发布版本）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `route_id` varchar(40) INDEX | | 路由 |
| `version` int | | 版本号（route 内递增） |
| `status` varchar(16) | | `DRAFT` / `PUBLISHED` / `ARCHIVED` |
| `snapshot_json` json | | 完整快照：route 元信息 + `config_json` + `members[]`（包含模型/权重/优先级/状态）+ 引用名称快照；Runtime 发布与回滚用 |
| `change_summary` varchar(512) | | 变更摘要 |
| `based_on_version` int | | 基线版本（diff） |
| `created_by` / `created_at` / `published_at` | | |

唯一索引：`uk_rver_route_version(route_id, version)`；索引：`idx_rver_route_status(route_id, status)`。

### 4.4 Access / Gateway 域

#### `client`（网关 / 客户端）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `code` | varchar(64) | UNIQUE | 网关标识 |
| `name` | varchar(128) | NOT NULL | 网关名称 |
| `customer_name` | varchar(128) | | 客户/渠道名称 |
| `gateway_type` | varchar(32) | | 网关类型（如 openai-chat/openai-responses/agent） |
| `gateway_type_label` | varchar(64) | | 类型展示（可派生，缓存可选） |
| `description` | varchar(512) | | 描述 |
| `external_protocols_json` | json | | 对外协议数组（openai-chat/openai-responses/openai-embeddings 等） |
| `external_path` | varchar(256) | | 对外路径（可选） |
| `allow_model_list` | tinyint(1) | | 是否允许 `/v1/models` 读取模型列表 |
| `route_grants_json` | json | | 路由授权数组：`[{ "routeId": "...", "routeCode": "...", "enabled": true }]`；路由 id/code 随快照校验；写操作保存前校验路由存在 |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `expires_at` | datetime(3) | | 有效期（NULL 长期） |
| `template_id` | varchar(40) | | 来源模板（可选） |
| `config_json` | json | | 网关级可选扩展（如 legacy route_group_name、其他策略参数） |
| `last_used_at` | datetime(3) | | 最近调用时间 |
| `tenant_id` / `created_by` / `updated_by` / `created_at` / `updated_at` | | | 通用 |

索引：`uk_client_code(code)`、`idx_client_status(status)`。
> 路由授权存客户端 `route_grants_json`：网关授权是"网关配置的一部分"，写操作随网关整体保存并进 config revision/审计；查询某路由被哪些网关授权时，在快照构建/管理校验时从内存/数据库 JSON 解析（规模可控）。不单独建 `client_route_grant` 关联表，减少一张纯关联表。

#### `client_app_key`（AppKey）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | AppKey 内部 id |
| `client_id` | varchar(40) | INDEX, 逻辑 FK | 所属网关 |
| `app_key_id` | varchar(64) | UNIQUE | 对外可见 AppKey ID（如 `gw-ak-...` / `ak_live_...`） |
| `name` | varchar(128) | | 名称 |
| `secret_hash` | varchar(256) | NOT NULL | Secret 哈希（HMAC-SHA-256 + pepper） |
| `secret_hint` | varchar(16) | | 尾部提示 |
| `secret_version` | int | | 轮换版本 |
| `is_default` | tinyint(1) | | 默认 Key |
| `status` | varchar(16) | INDEX | `ACTIVE` / `REVOKED` / `EXPIRED` |
| `expires_at` / `last_used_at` / `last_used_ip` | | | 过期/最近使用 |
| `created_by` / `created_at` / `rotated_at` / `revoked_at` | | | 生命周期 |

索引：`uk_cak_app_key_id(app_key_id)`、`idx_cak_client_status(client_id, status)`。Secret 明文只在创建/轮换响应出现一次。

#### `client_policy_rule`（配额 / 限流统一规则表）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `client_id` | varchar(40) | INDEX, 逻辑 FK | 所属网关 |
| `kind` | varchar(16) | INDEX | `QUOTA`（配额）/ `RATE_LIMIT`（限流） |
| `name` | varchar(128) | | 规则名称 |
| `status` | varchar(16) | | `ENABLED` / `DISABLED` |
| `order_index` | int | | 展示顺序 |
| `config_json` | json | NOT NULL | 规则参数（按 kind 的 Zod schema）：QUOTA：`quotaType(TOTAL|PERIOD)/metric/limitValue/cycle/cycleConfig/mode(SOFT|HARD)`；RATE_LIMIT：`limitType(RPM|TPM|CONCURRENCY)/limitValue/burst/scope(CLIENT|ROUTE|MODEL)` |
| `created_by` / `created_at` / `updated_at` | | | 通用 |

索引：`idx_cprule_client_kind_status(client_id, kind, status)`。
> 配额与限流共享 client 归属、名称、状态、排序和生命周期；按 `kind` 区分并用 JSON 承载各自字段，避免两张结构相似的小表。

#### `quota_window_snapshot`（配额窗口用量快照）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `client_id` | varchar(40) | INDEX | 网关 |
| `policy_rule_id` | varchar(40) | INDEX, 逻辑 FK→client_policy_rule | 配额规则 |
| `window_start` | datetime(3) | | 窗口起点（UTC） |
| `window_end` | datetime(3) | | 窗口终点 |
| `used_value` | decimal(24,6) | | 已用量（token/请求数） |
| `updated_at` | datetime(3) | | 最近同步 |

唯一索引：`uk_qws_rule_window(policy_rule_id, window_start)`。用于对账、报表与 Redis 同步回写。

#### `client_template`（网关模板）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `code` varchar(64) UNIQUE | | 模板标识 |
| `name` varchar(128) | | 名称 |
| `description` varchar(512) | | 描述 |
| `snapshot_json` json | | 模板配置快照：网关基础字段（不含密钥）、对外协议/路径、路由授权（routeCode/routeId）、配额/限流规则定义（不含 id） |
| `created_by` / `created_at` / `updated_at` | | |

### 4.5 Ops / 计费域

#### `request_log`（请求日志主表）

> 单表承载请求级日志、用量、费用与追踪快照：请求级数据量最大但均为"一请求一行"；尝试/决策/定价快照为请求内子结构（通常 1~3 个），内聚 JSON 避免 3 张高基数子表与多表 join。高频筛选/聚合维度保留标量列和索引，其余展示/快照进 JSON，控制单表宽度。

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 日志 id |
| `request_id` | varchar(64) | UNIQUE | 请求追踪 ID（响应头/日志/计费关联） |
| `trace_id` | varchar(64) | INDEX | W3C trace id |
| `source` | varchar(16) | INDEX | `GATEWAY` / `DEBUG` / `SIMULATE` |
| `client_id` | varchar(40) | INDEX | 网关 id（可空） |
| `app_key_id` | varchar(64) | INDEX | AppKey ID（非密钥） |
| `route_id` | varchar(40) | INDEX | 路由 id（可空） |
| `route_code` | varchar(64) | INDEX | 路由编码（查询/聚合维度） |
| `resolved_model_id` | varchar(40) | INDEX | 实际模型 id（可空） |
| `provider_id` | varchar(40) | INDEX | 最终命中供应商 id |
| `protocol_in` / `protocol_out` | varchar(64) | | 入站/出站协议 |
| `operation` | varchar(64) | | chat.completions / responses / embeddings |
| `stream` | tinyint(1) | | 是否流式 |
| `status` | varchar(16) | INDEX | `SUCCESS` / `ERROR` / `UNFINISHED` / `CANCELLED` |
| `http_status` | int | | 返回 HTTP 状态码 |
| `error_code` | varchar(64) | INDEX | 规范化错误码（`NMX_*` / 上游映射码） |
| `error_type` | varchar(64) | | 错误分类 |
| `latency_ms` | int | | 端到端耗时 |
| `ttft_ms` | int | | 首 token 延迟（可空/0） |
| `attempts` | int | | 上游尝试次数 |
| `failover` | tinyint(1) | INDEX | 是否发生切换 |
| `input_tokens` / `output_tokens` / `total_tokens` | bigint | | Token 用量（默认 0；cache 等明细在 `usage_json`） |
| `cost` / `billed` | decimal(20,8) | | 成本 / 计费（毛利等在 `cost_json`） |
| `currency` | varchar(8) | | 币种 |
| `priced` | tinyint(1) | INDEX | 是否成功定价（未定价单列） |
| `requested_at` / `completed_at` | datetime(3) | `requested_at` INDEX | 请求/完成时间（UTC） |
| `session_id` | varchar(128) | INDEX | 会话 id（可空，会话用量） |
| `agent` | varchar(128) | INDEX | Agent 名（可空） |
| `project` | varchar(128) | | 项目标识（可空） |
| `subject_json` | json | | 主体/路由/模型/供应商展示快照：clientCode/clientName、routeName/routeAlias/routeVersionId、requestedModel、resolvedModelName、providerCode/providerName、gatewayEntrance、routeGroupName 等 |
| `usage_json` | json | | 用量扩展：`usageSource(UPSTREAM|ESTIMATED)`、`cacheReadTokens/cacheWriteTokens`、模型侧原始 usage 摘要（可选） |
| `cost_json` | json | | 计费/定价快照：`priceVersionId/priceEffectiveAt/tierIndex/tierPrices/timeMultiplier/formulaVersion/standardCost/margin/pricingSnapshot` 等（完整证据链） |
| `trace_json` | json | | 执行追踪：`attempts[]`（每次上游尝试：providerId/model/credentialId/status/httpStatus/errorCode/latencyMs/ttftMs/upstreamRequestId/startedAt/finishedAt/错误摘要）、`decision`（strategy/ruleCode/ruleName/ruleSummary/ruleDetail/steps[]/matchedRuleId/candidates摘要/fallbackChain/outcome/summary）、`clientIp/userAgent` |
| `meta_json` | json | | 其他小型扩展元数据（不存正文/密钥） |

索引：`idx_rlog_time(requested_at)`、`idx_rlog_client_time(client_id, requested_at)`、`idx_rlog_route_time(route_code, requested_at)`、`idx_rlog_model_time(resolved_model_id, requested_at)`、`idx_rlog_provider_time(provider_id, requested_at)`、`idx_rlog_status_time(status, requested_at)`、`idx_rlog_trace(trace_id)`、`idx_rlog_session(session_id, requested_at)`。分区/归档按时间（按月或按日分区/归档）。

> 职责合并说明：原 `request_attempt`、`route_decision`、`billing_record` 三表分别是一请求内 1~N 条子记录，单独建表导致表数量膨胀、写入放大与多表 join；现内聚到 `request_log.trace_json` / `cost_json`（`margin`、缓存 token 等非高频标量也放 JSON，避免表过宽）；`request_payload` 因正文体积大/留存策略独立而保持单表分离。

#### `request_payload`（请求/响应正文留存）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `request_id` varchar(64) PK | | 与 request_log 1:1 |
| `prompt_json` json | | 请求 Prompt/消息（仅 `log_content_policy=FULL` 时保存） |
| `response_json` json | | 响应内容（仅 FULL） |
| `redaction_json` json | | 脱敏标记/规则 |
| `created_at` datetime(3) | | |
| `expires_at` datetime(3) INDEX | | 到期时间（按保留天数清理） |

#### `metric_aggregate`（指标预聚合）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `bucket` varchar(8) | | `MINUTE` / `HOUR` / `DAY` |
| `bucket_start` datetime(3) INDEX | | 时间桶起点（UTC；日桶按配置时区生成需文档固定口径） |
| `dimension_type` varchar(16) | | `OVERALL` / `MODEL` / `PROVIDER` / `GATEWAY` / `ROUTE` / `SESSION` |
| `dimension_key` varchar(128) | | 维度标识（model code/provider code/client code/route code/...） |
| `metrics_json` json | | 指标集合（requests/success/failures/latency_sum/latency_p95/ttft/tokens/cost/billed/...；金额以字符串存储 decimal 值） |
| `updated_at` datetime(3) | | |

唯一索引：`uk_magg_bucket_type_key(bucket, bucket_start, dimension_type, dimension_key)`。

### 4.6 监控告警域

#### `alert_rule` / `alert_event`

| 表 | 关键字段 |
| --- | --- |
| `alert_rule` | `id`, `name`, `metric`, `operator`, `threshold`(decimal), `window_seconds`, `dimension_json`, `severity`, `enabled`, `notify_channels_json`, `tenant_id`/`created_by`/`updated_by`/`created_at`/`updated_at` |
| `alert_event` | `id`, `rule_id` INDEX, `fingerprint` INDEX, `status`(`FIRING`/`RESOLVED`), `value` decimal, `threshold` decimal, `dimension_json`, `started_at`, `resolved_at`, `last_evaluated_at`, `summary`, `notify_state_json` |

索引：`idx_alert_event_rule_status(rule_id, status)`、`idx_alert_event_started(started_at)`。告警事件按保留策略清理。

### 4.7 设置与配置修订域

#### `service_setting`（平台服务设置，单行）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | 固定单行（如 `default`） |
| `display_json` json | | 展示与格式配置：`timezone/language/displayName/currency/currencyDecimals/tokenDisplay/dateFormat/timeFormat`（由 Zod schema 校验） |
| `log_content_policy` varchar(16) | | `METADATA_ONLY` / `FULL` |
| `log_retention_days` int | | 调用日志保留天数（≥1） |
| `default_request_timeout_ms` int | | 默认请求超时（≥1000） |
| `upstream_connect_timeout_ms` int | | 上游连接超时（≥1000） |
| `debug_enabled` tinyint(1) | | 调试台开关 |
| `debug_daily_quota` int | | 调试日配额（-1 不限量） |
| `ext_json` json | | 其他平台扩展设置（按需） |
| `updated_by` / `updated_at` | | |

> 单行表保持精简：展示类低查询配置内聚 `display_json`，运行时常用标量保留列；若 Comlino 提供统一 Settings 存储，优先复用其机制并只保留 Nexmux 业务键（不重复造表）。

#### `appearance_setting`（外观与导航）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `scope_key` varchar(64) UNIQUE | | `global` / 可扩展 `user:<id>` |
| `config_json` json | | Pactor Appearance 配置（schemaVersion、appearance.colorMode/theme/density/font、navigation 配置等） |
| `updated_by` / `updated_at` | | |

#### `config_revision`（配置修订）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `revision` bigint UNIQUE | | 单调递增修订号 |
| `scope` varchar(32) | | `GLOBAL`（可扩展） |
| `status` varchar(16) | | `PENDING` / `ACTIVE` / `FAILED` / `ARCHIVED` |
| `snapshot_hash` varchar(128) | | 快照摘要/完整性校验 |
| `change_type` varchar(32) | | `PROVIDER` / `MODEL` / `ROUTE` / `CLIENT` / `PRICING` / `SETTINGS` / `ROLLBACK` / `MIXED` |
| `change_summary` varchar(512) | | 变更摘要（不含敏感值） |
| `published_by` / `published_at` | | 发布者/时间 |
| `snapshot_json` json | | 可选：压缩/精简快照（用于回滚/审计；或仅保存 hash + 可按需重建） |

### 4.8 Plugin 实例状态域

#### `plugin_instance`（插件实例/配置/授权状态）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | varchar(40) PK | 主键 |
| `plugin_id` | varchar(128) | 插件/扩展 id（如 `nexmux.plugin.privacy-search`）；与 `instance_key` 联合唯一 |
| `instance_key` | varchar(64) | 实例键（默认 `default`；支持多订阅账号/多服务连接时区分） |
| `display_name` | varchar(128) | 实例展示名/账号标签（如已授权账号名） |
| `status` | varchar(16) | `INSTALLED` / `NEEDS_CONFIG` / `NEEDS_AUTH` / `AUTHORIZING` / `READY` / `ERROR` / `DISABLED` |
| `config_json` | json | 非敏感设置表单值（`setup`/`config` 中非 secret 字段；Zod 校验） |
| `secret_refs_json` | json | 密钥字段引用/元数据（`{ "apiKey": { "secretId": "...", "hint": "****abcd" } }`），不存明文 |
| `secret_cipher_json` | json | 可选：无外部 SecretStore 时加密后的密钥密文（AES-256-GCM，主密钥保护） |
| `auth_json` | json | 授权状态：`type`、`status`、`account`、`scopes`、`expiresAt`、`lastRefreshedAt`、`error`（不含明文 token/refreshToken） |
| `last_error` | varchar(512) | 最近配置/授权/校验错误摘要（脱敏） |
| `installed_at` / `configured_at` / `authorized_at` / `updated_at` | datetime(3) | 生命周期时间（UTC） |
| `updated_by` | varchar(40) | 最近操作者（框架 principal） |

索引：`uk_plugin_instance(plugin_id, instance_key)`、`idx_plugin_instance_status(status)`。
> 这是插件系统的唯一通用运行时表：配置、密钥引用、授权状态统一在此管理，避免每个插件各自建配置/授权表；插件业务数据表按需由插件迁移（确需时明确评审，不与核心表混用）。Token/Secret 明文存框架 SecretStore（或加密列），`auth_json`/`secret_refs_json` 只存元数据。

## 5. 状态机

### 5.1 Provider / Model / Route

- **Provider**：`ENABLED ⇄ DISABLED`（停用后模型不可用于路由/网关）；`key_status: pending → configured → invalid`；`health_status: unknown → healthy ⇄ degraded → down`。删除需无关联模型/引用。
- **Model**：`ENABLED ⇄ DISABLED`；删除前校验 `provider_model.model_id` 与 `route_member.model_id`（活跃路由引用时页面警告/服务限制）。
- **Route**：`DRAFT → ENABLED ⇄ DISABLED`；发布时生成 `route_version` 并更新 `current_version_id`；回滚复制历史版本为新 revision/version。
- **ProviderModel 绑定**：`binding_status ENABLED ⇄ DISABLED`；`model_id` 可空。

```text
Route: DRAFT ──publish──▶ ENABLED ──disable──▶ DISABLED
          ▲                   │
          └────rollback───────┘
RouteVersion: DRAFT → PUBLISHED → ARCHIVED（同 route 仅一个当前 PUBLISHED）
```

### 5.2 Client / AppKey / 规则

- **Client**：`ENABLED ⇄ DISABLED`；过期按 `expires_at` 在运行时判断（可选定时更新/提示）。
- **AppKey**：`ACTIVE → REVOKED`（删除/手动吊销，立即失效）；`ACTIVE → EXPIRED`（到期）；轮换更新 `secret_hash/secret_version/rotated_at`，旧 Secret 立即失效。
- **PolicyRule**：`ENABLED ⇄ DISABLED`；可删除（写配置 revision/审计，运行时不加载）。
- **ConfigRevision**：`PENDING → ACTIVE` 或 `PENDING → FAILED`。

### 5.3 RequestLog

`IN_PROGRESS`（可选，通常只写终态）→ `SUCCESS` / `ERROR` / `UNFINISHED`（流中断/上游提前结束）/ `CANCELLED`（客户端取消/断开）。`priced=false` 表示未定价（不计入收入/成本汇总，单列报表）。

## 6. JSON 结构约定

### 6.1 `route.config_json`

```json
{
  "rules": [
    {
      "id": "rule_...",
      "name": "代码类问题",
      "priority": 10,
      "enabled": true,
      "conditions": [
        { "type": "last_user_message", "operator": "contains_any", "value": ["代码", "review"] }
      ],
      "targets": [{ "modelId": "mod_...", "modelCode": "openai~o4-mini" }]
    }
  ],
  "intentModels": [{ "modelId": "mod_..." }],
  "scheduling": { "whenRateLimited": "queue|reject|fallback", "firstTokenTimeoutMs": 60000, "maxConcurrency": 100, "whenAllBusy": "queue|reject" },
  "context": { "contextWindow": 128000, "compressionThreshold": 0.8, "maxOutput": 4096 },
  "session": { "sticky": true, "review": false, "reasoningEffort": "medium", "reasoningLevels": ["low", "high"] },
  "modelList": { "mode": "all", "dynamicMatch": "openrouter/*:free" },
  "content": { "privacyMasking": true, "imageMode": "auto", "intentConfidence": 40 }
}
```

### 6.2 `request_log.trace_json`

```json
{
  "attempts": [
    {
      "attemptIndex": 1,
      "providerId": "prv_...",
      "providerCode": "openai",
      "providerModelId": "pmd_...",
      "modelName": "gpt-4o",
      "credentialId": "pcr_...",
      "status": "ERROR",
      "httpStatus": 502,
      "errorCode": "NMX_UPSTREAM_5XX",
      "latencyMs": 812,
      "ttftMs": null,
      "upstreamRequestId": "req_...",
      "startedAt": "2026-12-31T08:30:00.000Z",
      "finishedAt": "2026-12-31T08:30:00.812Z"
    }
  ],
  "decision": {
    "strategy": "PRIORITY",
    "ruleCode": "PRIORITY",
    "ruleName": "优先级策略",
    "ruleSummary": "按优先级规则命中 gpt-4o",
    "ruleDetail": "优先级 · 主路由优先，失败自动降级",
    "steps": ["鉴权通过 · 入口网关 mobile-app", "命中路由组 企业通用对话 · 策略 优先级", "按优先级规则命中 gpt-4o", "上游 OpenAI · gpt-4o 返回 HTTP 200"],
    "matchedRuleId": null,
    "fallbackChain": [{ "attempt": 1, "model": "o4-mini", "reason": "upstream_502", "switchedTo": "gpt-4o" }],
    "outcome": "FALLBACK",
    "summary": "主路由超时自动切换至备用路由，最终 gpt-4o 返回 200"
  },
  "clientIp": "203.0.113.10",
  "userAgent": "OpenAI-Node/4.x"
}
```

### 6.3 `request_log.cost_json`

```json
{
  "priceVersionId": "mpr_...",
  "priceVersion": 3,
  "priceEffectiveAt": "2026-12-01T00:00:00Z",
  "tierIndex": 0,
  "tier": { "upto": 128000, "input": "2.50000000", "output": "10.00000000", "cacheRead": "1.25000000", "cacheWrite": null },
  "timeMultiplier": "1.2000",
  "costRate": "1.0000",
  "billingRate": "1.2000",
  "standardCost": "0.00421",
  "formulaVersion": "v1",
  "pricingSnapshot": { "...": "请求开始时的完整定价快照（档位/时段/倍率/币种/来源）" }
}
```

> `cost` / `billed` / `margin` 同时保留标量列（高频汇总/筛选/排序），`cost_json` 提供完整证据链；`pricingSnapshot` 不可变，后续改价不影响历史。

## 7. 索引与分区策略

- **热索引**：列表/过滤（时间 + status/gateway/model/provider/route）、会话（session_id/agent/project，按需加组合索引）、日志详情（request_id/trace_id）。
- **大表**：`request_log` 按月分区/归档（时间范围筛选可裁剪）；`request_payload` 按 `expires_at` 清理；`metric_aggregate` 维度×桶很小，长期保留（分钟/小时桶按策略归档）；`provider_model`/`client_app_key` 数据量小。
- **JSON 查询约束**：JSON 列不建数据库索引（MySQL/SQLite 均不依赖表达式索引，保持双引擎一致）；需要过滤/排序的字段保持在标量列；统计走 `metric_aggregate`，不直接对 request_log JSON 做全表聚合。
- **写入模式**：请求完成批量写入 `request_log`（带 JSON 字段），按 `request_id` 幂等 upsert；`request_payload` 按策略仅写一次；聚合任务批量 upsert `metric_aggregate`。

## 8. 双引擎迁移与兼容（SQLite 嵌入式开发 + MySQL 生产）

- 迁移目录：`packages/nm-core/migrations/{sqlite,mysql}/`；一版本双引擎同步；不手改已发布迁移；迁移由部署流程 `comlino db migrate` 独立执行，不在应用启动时建表。
- 环境分工：**开发/测试环境使用嵌入式 SQLite**（本地文件或内存，零外部依赖；当前第一阶段为 SQLite 基线 + Mock）；**正式环境统一使用 MySQL**（多副本共享、容量与运维标准）。不在本项目引入 PostgreSQL。
- 差异处理：JSON 列类型（MySQL `JSON` / SQLite `TEXT`）、大整数/`DECIMAL`、唯一索引与索引名前缀、时间精度；避免引擎特有生成列/部分索引/存储过程，复杂约束在应用层 + 测试保证；查询/索引写法以 SQLite 与 MySQL 均可运行且语义一致为准。
- 测试：SQLite（内存/临时文件）跑全部仓储/迁移测试；CI 使用 MySQL 容器验证迁移与关键查询；每个迁移提供双引擎变更与回滚说明（不可逆须标注）。

## 9. 第一阶段 Mock 数据映射

| MockStore | 目标表/字段 |
| --- | --- |
| `providers`、`providerModelCache`、`models`（部分） | `provider`、`provider_credential`、`provider_model`、`model`、`model_price` |
| `routes`、`routeGroups`、`routeDecisions`、`routeMetrics` | `route`（config_json）、`route_member`、`route_version`、`request_log`（decision/usage 聚合生成） |
| `clients`、`templates` | `client`（含 route_grants_json）、`client_app_key`、`client_policy_rule`、`client_template`、`quota_window_snapshot` |
| `callLogs`、`costs` | `request_log`（标量 + trace/cost JSON）、`request_payload` |
| `stats` 聚合 | `request_log` + `metric_aggregate` |
| `roles`、`roleGrants`、`roleBindings`、`profile`、`settings` 中的用户/角色/权限部分 | **不建表**，迁移到 Comlino Admin IAM / Audit / LoginAudit；页面替换为框架能力；仅 `service_setting`、`appearance_setting`、`config_revision` 保留为 Nexmux 业务配置 |
| `audits`、`loginLogs` | **不建表**，由 Comlino Audit / LoginAudit 提供；Mock 数据仅用于阶段一页面原型 |
| `dashboard`/`settings`（显示/币种/日志策略等） | `service_setting`（运行时可放入快照） |

## 10. 关联文档

- [整体架构](./01-overall-architecture.md) · [接口与契约设计](./04-api-and-interface-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md)
- [监控体系](./06-monitoring-design.md) · [日志体系](./07-logging-and-audit.md) · [安全与权限](./10-security-and-permissions.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md)
