# 02 数据模型与数据库实体设计

| 项 | 内容 |
| --- | --- |
| 状态 | 技术设计稿（目标生产架构；字段与索引为逻辑模型，落地时按 MikroORM 实体 + 三方言迁移实现） |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [接口设计](./04-api-and-interface-design.md) · [数据采集与聚合](./08-data-collection-and-aggregation.md) · [安全与权限](./10-security-and-permissions.md) |
| 数据库 | MySQL（生产主）/ PostgreSQL（兼容）/ SQLite（本地基线）；MikroORM 三方言迁移 |

## 1. 设计约定

### 1.1 通用字段规范

| 项 | 约定 |
| --- | --- |
| 主键 | `id VARCHAR(40)`：3 位前缀 + ULID/雪花序列（如 `prv_01J...`、`prd_...`、`mod_...`、`rt_...`、`clt_...`、`req_...`）；对外已暴露的 id 使用不可变业务 id（如 `AppKey ID` 可用专用前缀 `ak_` + 随机） |
| 业务编码 | 如 `provider.code`、`route.code`、`route.alias`、`client.code` 使用唯一索引；允许时的字符与长度按各自领域校验 |
| 时间 | 全部 `DATETIME(3)` UTC 存储；`created_at`、`updated_at` 由实体基类维护；业务时间字段显式命名（`published_at`、`expires_at`、`last_used_at`） |
| 审计列 | 配置实体统一带 `created_by`、`updated_by`（Comlino principal id/用户名快照）、`created_at`、`updated_at`；删除使用显式状态或物理删除（按产品操作：角色/用户/网关等提供删除时做引用校验后物理删除并写审计） |
| 软删除 | 有历史引用关系的对象（Provider、Model、Route、Client）优先 `status` 停用而非删除；确需删除时校验引用并要求无活跃引用 |
| 金额/Token | 金额 `DECIMAL(20,8)`（币种单独字段）；Token 计数 `BIGINT UNSIGNED`；延迟/耗时 `INT`（毫秒）或 `DECIMAL` 秒级；聚合金额由 `decimal.js` 计算后以字符串/定点数落库 |
| 大 JSON | `JSON` 列存扩展配置/快照/上下文（MySQL `JSON`、PostgreSQL `JSONB`、SQLite `TEXT` + 应用层序列化）；不把二进制/大量文本放核心业务行 |
| 状态字段 | `<domain>_status` 使用短稳定字符串枚举（`ACTIVE`/`DISABLED`、`DRAFT`/`PUBLISHED`/`ARCHIVED`、`ENABLED`/`DISABLED` 等）；与领域 `StatusCode` 分离 |
| 租户维度 | Nexmux 第一阶段为平台级全局表；实体统一预留 `tenant_id VARCHAR(40) DEFAULT ''`（`''` 表示系统/平台），便于后续多租户扩展。路由声明 `dataScope: { require: 'none', reason }` 并使用 `globalRepository`，租户过滤显式实现 |
| 命名 | 表名/列名 `snake_case`；实体 `<Feature>Entity`、Model `<Feature>Model`、Repository `<Feature>Repository`、Service `<Feature>Service`；迁移文件按 Comlino 三方言规范命名 |

### 1.2 全局表与复用 Comlino 能力

- **用户 / 角色 / 权限**：复用 Comlino Admin realm 的 `USER`、`ROLE`、`GRANT`、`BINDING` 等 IAM 实体与接口（`/api/iam/users`、`/api/iam/roles`、资源目录等）；Nexmux 不重复建设账号体系。控制台页面「系统 → 用户 / 角色」是对 Admin IAM 的产品化视图。
- **Comlino 系统表**（`comlino_*`/框架内部表）不复制、不手改；业务表通过 `actor_id`/`role_id` 引用 IAM 实体 id（不建物理外键到框架表，应用层校验）。
- **平台业务表**为全局表，无租户外键；后续如需租户级业务隔离按 `tenant_id` 扩展。

## 2. 实体关系总览

```mermaid
erDiagram
  PROVIDER ||--o{ PROVIDER_CREDENTIAL : has
  PROVIDER ||--o{ PROVIDER_MODEL : supplies
  MODEL ||--o{ MODEL_PROVIDER_BINDING : "bound via"
  PROVIDER ||--o{ MODEL_PROVIDER_BINDING : provides
  PROVIDER_MODEL ||--o{ MODEL_PROVIDER_BINDING : maps
  MODEL ||--o{ MODEL_PRICE_VERSION : "prices"
  MODEL_PRICE_VERSION ||--o{ MODEL_PRICE_TIER : contains
  MODEL_PRICE_VERSION ||--o{ MODEL_PRICE_TIME_RULE : contains

  ROUTE ||--o{ ROUTE_VERSION : versions
  ROUTE ||--o{ ROUTE_MEMBER : contains
  MODEL ||--o{ ROUTE_MEMBER : "referenced by"
  ROUTE ||--o{ ROUTE_RULE : has
  ROUTE ||--o{ ROUTE_INTENT_MODEL : has
  ROUTE_VERSION }o--|| ROUTE : "published snapshot"

  CLIENT ||--o{ CLIENT_APP_KEY : owns
  CLIENT ||--o{ CLIENT_ROUTE_GRANT : grants
  ROUTE ||--o{ CLIENT_ROUTE_GRANT : granted_to
  CLIENT ||--o{ CLIENT_QUOTA_RULE : quotas
  CLIENT ||--o{ CLIENT_RATE_LIMIT_RULE : limits
  CLIENT_TEMPLATE ||--o{ CLIENT : "instantiated as (optional)"

  CLIENT ||--o{ REQUEST_LOG : receives
  ROUTE ||--o{ REQUEST_LOG : routes
  REQUEST_LOG ||--o{ REQUEST_ATTEMPT : attempts
  REQUEST_LOG ||--o| ROUTE_DECISION : decides
  REQUEST_LOG ||--o| BILLING_RECORD : bills
  REQUEST_LOG ||--o{ REQUEST_PAYLOAD : payloads

  CONFIG_REVISION ||--o{ CONFIG_SNAPSHOT : "optional persisted"
  AUDIT_OPERATION }o--|| ACTOR_IAM : "actor (Comlino IAM)"
  LOGIN_LOG }o--|| ACTOR_IAM : "user"
```

## 3. 领域实体明细

### 3.1 Provider 域

#### `provider`（供应商）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `code` | varchar(64) | UNIQUE | 供应商标识（如 `openai`、`relay-acme`）；具备唯一性，作为模板/页面路由参数 |
| `name` | varchar(128) | NOT NULL | 展示名称 |
| `icon` | varchar(128) | | 图标名/图标标识（或 `icon_url`） |
| `category` | varchar(32) | | `vendor` / `cloud` / `relay` / `local` / `custom` |
| `description` | varchar(512) | | 描述 |
| `protocol` | varchar(64) | NOT NULL | 默认协议（`openai-chat` / `openai-responses` / `anthropic-messages` / `embeddings` 等） |
| `protocols_json` | json | | 可选协议集合（配置/能力） |
| `base_url` | varchar(512) | NOT NULL | 上游 Base URL（禁止内网地址校验见安全设计） |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED`（停用即不可用） |
| `key_status` | varchar(16) | | `configured` / `pending` / `invalid` |
| `available` | tinyint(1) | | 当前可用状态（由密钥+健康探测+启停综合，可计算存储） |
| `advanced_json` | json | | 高级参数：上下文/图片/流式/默认参数/路由容错（failover、重试、暂停策略、备用地址、DNS）/限额费用/请求头/代理/脱敏等（按产品页面分组结构定义 `ProviderAdvancedConfig`） |
| `source_template` | varchar(64) | | 来源模板 code（已有供应商库接入时记录） |
| `health_status` | varchar(16) | | `healthy` / `degraded` / `down` / `unknown` |
| `last_checked_at` | datetime(3) | | 最近连接/健康检查时间 |
| `last_models_synced_at` | datetime(3) | | 最近模型目录同步时间 |
| `tenant_id` / 审计列 | | | 通用规范 |

索引：`uk_provider_code(code)`、`idx_provider_status(status)`、`idx_provider_category(category)`。

#### `provider_credential`（供应商凭证）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `provider_id` | varchar(40) | FK→provider.id, INDEX | 所属供应商 |
| `name` | varchar(128) | | 凭证名称/备注 |
| `secret_cipher` | text | NOT NULL | 加密后的 API Key/Secret 密文（AES-256-GCM；密钥由 KMS/主密钥派生，不解密返回前端） |
| `secret_hint` | varchar(32) | | 掩码提示（如末尾 4 位）用于展示 |
| `key_version` | int | | 密钥/加密版本（轮换） |
| `weight` | int | | 多凭证加权（默认 100） |
| `priority` | int | | 优先级（可空，小于优先） |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` / `INVALID` |
| `last_used_at` / `last_verified_at` | datetime(3) | | 最近使用/校验时间 |
| `expires_at` | datetime(3) | | 可选过期时间 |
| `extra_json` | json | | 自定义请求头/账号等非敏感扩展元数据（敏感值走 secret 加密） |

索引：`idx_pcred_provider_status(provider_id, status)`。

#### `provider_model`（供应商模型目录）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `provider_id` | varchar(40) | FK→provider.id, INDEX | 提供方 |
| `model_key` | varchar(160) | NOT NULL | 上游模型 ID（如 `o4-mini`、`claude-sonnet-4-20250514`） |
| `display_name` | varchar(160) | | 展示名 |
| `series` | varchar(80) | | 系列分组 |
| `modalities_json` | json | | 输入/输出模态（text/image/audio/embedding） |
| `capabilities_json` | json | | 能力标签：stream/tools/reasoning/vision/cache 等 |
| `context_window` | int | | 上下文窗口 |
| `max_output` | int | | 最大输出 |
| `reasoning_efforts` | json | | 可选推理档位 |
| `pricing_json` | json | | 上游目录原始价格/元数据（不替代 Model 定价） |
| `enabled` | tinyint(1) | | 是否在供应商模型中启用/已选用 |
| `config_json` | json | | 单模型属性设置：列名/上游模型 ID、上下文、输出、推理强度、价格、支持图片、思考等级、请求头、系统提示词等 |
| `synced_at` | datetime(3) | | 最近同步时间 |
| `is_custom` | tinyint(1) | | 手动添加（非目录拉取） |
| `raw_json` | json | | 拉取原始数据摘要（可选） |

唯一索引：`uk_pmodel_provider_key(provider_id, model_key)`。

### 3.2 Model 域

#### `model`（模型资产）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `code` | varchar(160) | UNIQUE | 模型标识（如 `openai~o4-mini`；路由引用/对外展示的稳定 key） |
| `name` | varchar(160) | NOT NULL | 模型名称 |
| `type` | varchar(32) | | 类型（单模型/推理/嵌入/多模态等） |
| `vendor` | varchar(64) | | 厂商展示（如 OpenAI/Anthropic） |
| `description` | varchar(1024) | | 描述 |
| `context_window` | int | | 上下文窗口 |
| `max_output` | int | | 最大输出 |
| `spec_summary` | varchar(256) | | 规格摘要（展示用快照字段，可由结构化字段派生） |
| `default_params_json` | json | | 默认执行参数：temperature/top_p/top_k/max_tokens/frequency_penalty/presence_penalty/reasoning_effort/seed/stop_sequences/response_format 等 |
| `capabilities_json` | json | | 能力开关（stream、vision、tools、cache、reasoning 等） |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `source_provider_id` | varchar(40) | | 来源供应商（从供应商目录导入时） |
| `source_provider_model_id` | varchar(40) | | 来源供应商模型 |
| `current_price_version_id` | varchar(40) | | 当前生效定价版本 id（冗余指针） |
| `last_updated_at` | datetime(3) | | 最近变更时间 |

索引：`uk_model_code(code)`、`idx_model_status(status)`、`idx_model_vendor(vendor)`。

#### `model_provider_binding`（模型—供应商上游绑定）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `model_id` | varchar(40) | FK→model.id, INDEX | 模型 |
| `provider_id` | varchar(40) | FK→provider.id, INDEX | 供应商 |
| `provider_model_id` | varchar(40) | FK→provider_model.id | 供应商模型目录条目 |
| `weight` | int | | 绑定权重/分流（如多供应商） |
| `priority` | int | | 优先级（路由/容错使用） |
| `cost_rate` | decimal(12,4) | | 成本倍率（默认 1） |
| `billing_rate` | decimal(12,4) | | 计费倍率（默认 1） |
| `time_multipliers_json` | json | | 绑定级时段倍率（如适用） |
| `status` | varchar(16) | | `ENABLED` / `DISABLED` |
| `extra_json` | json | | 绑定级参数覆盖、供应商模型属性快照等 |

唯一索引：`uk_mpb_model_provider_model(model_id, provider_id, provider_model_id)`；查询索引 `idx_mpb_model_status(model_id, status)`。

#### 定价：`model_price_version` / `model_price_tier` / `model_price_time_rule`

- 一个模型可有多个不可变价格版本；`currency` 支持 `USD` / `CNY` / `EUR`；同一时刻仅一个当前版本（或按生效时间 latest effective）。

| 表 | 关键字段 | 说明 |
| --- | --- | --- |
| `model_price_version` | `id`, `model_id`, `version`(int, 每年递增), `status`(`DRAFT`/`ACTIVE`/`ARCHIVED`), `currency`, `effective_at`, `created_by`, `created_at`, `note` | 唯一 `uk_mpv_model_version(model_id, version)`；`idx_mpv_model_active(model_id, status, effective_at)` |
| `model_price_tier` | `id`, `price_version_id`, `upto`(bigint, NULL=∞), `input_price` decimal(20,8), `output_price`, `cache_read_price`, `cache_write_price`, `order_index` | 按 `input_tokens` 分档（`UPTO` 累计档位）；唯一 `uk_mpt_version_upto(price_version_id, upto)` |
| `model_price_time_rule` | `id`, `price_version_id`, `days_of_week` varchar/json, `start_time` time, `end_time` time, `multiplier` decimal(8,4), `order_index` | 时段倍率；`days_of_week` 可存 `MON,TUE,...` 掩码/JSON；跨天规则由应用层归一 |

#### `model_price_snapshot`（可选：请求时的定价快照）

用于 RequestLog/Cost 证据链，避免仅靠版本号无法还原：可在 `billing_record.pricing_snapshot_json` 中存快照（详见 Ops 域），无需单独物理表。

### 3.3 Route 域

#### `route`（路由主表）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `code` | varchar(64) | UNIQUE | 内部编码（如 `general-chat`；页面/日志/监控使用） |
| `name` | varchar(128) | NOT NULL | 路由名称 |
| `alias` | varchar(128) | UNIQUE | 对外模型 ID（客户端 `model` 字段取值；为空时回退 code） |
| `description` / `remark` | varchar(1024) | | 备注/说明 |
| `type` | varchar(16) | | `single` / `pool`（单模型 / 多模型池） |
| `type_label` | varchar(32) | | 展示标签（可由 type 派生，缓存可选） |
| `path` | varchar(256) | | 入口路径（如 `/v1/chat/completions`） |
| `protocol` | varchar(64) | | 对外协议（OpenAI Chat/Responses/Embeddings） |
| `operation` | varchar(64) | | 操作（chat.completions/responses/embeddings） |
| `strategy` | varchar(32) | | 路由策略编码：`FIXED` / `PRIORITY` / `WEIGHTED` / `BALANCED` / `CHEAPEST` / `FASTEST` / `FAILOVER` / `ROUND_ROBIN` |
| `config_json` | json | | 路由级扩展配置：调度与容错（rateLimitedWhen、memberBusy、firstTokenTimeout、allBusy、concurrency）、上下文与输出（contextWindow、compressionThreshold、maxOutput）、会话与推理（stickySession、review、reasoningEffort、reasoningLevels）、模型列表展示与匹配、内容处理（privacyMasking、imageMode、intentConfidence）、规则集/意图模型配置快照引用等 |
| `model_list_mode` | varchar(32) | | 模型列表展示方式（如全部/显式） |
| `dynamic_match_pattern` | varchar(256) | | 动态纳入成员模式（如 `openrouter/*:free`、`re:/.../`） |
| `tags_json` | json | | 标签 |
| `status` | varchar(16) | INDEX | `DRAFT` / `ENABLED` / `DISABLED` |
| `current_version_id` | varchar(40) | | 当前发布版本 id |
| `published_at` / `published_by` | datetime(3)/varchar(40) | | 最近发布时间/发布人 |
| `has_unpublished_changes` | tinyint(1) | | 草稿与当前发布差异标记（或按 revision 对比计算） |
| `sticky_session` | tinyint(1) | | 会话保持开关（可与 config_json 冗余便于查询） |
| `health_filter` | tinyint(1) | | 健康过滤开关 |
| `last_updated_at` | datetime(3) | | 最近更新 |

索引：`uk_route_code(code)`、`uk_route_alias(alias)`、`idx_route_status(status)`。

#### `route_version`（不可变发布版本）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | varchar(40) PK | 主键 |
| `route_id` | varchar(40) FK→route.id, INDEX | 路由 |
| `version` | int | 版本号（route 内递增） |
| `status` | varchar(16) | `DRAFT` / `PUBLISHED` / `ARCHIVED` |
| `snapshot_json` | json | 版本完整快照：route 元信息 + members + rules + intent models + config + 引用模型/供应商绑定快照 |
| `change_summary` | varchar(512) | 变更摘要 |
| `created_by` / `created_at` / `published_at` | | 创建/发布时间 |
| `based_on_version` | int | 草稿基于版本（diff 用） |

唯一索引：`uk_rver_route_version(route_id, version)`；部分/组合索引 `idx_rver_route_status(route_id, status)`。

#### `route_member`（路由模型成员）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) PK | | 主键 |
| `route_id` | varchar(40) FK→route.id, INDEX | 路由 |
| `model_id` | varchar(40) FK→model.id, INDEX | 模型 |
| `model_code` | varchar(160) | | 冗余展示/快照稳定 |
| `member_role` | varchar(16) | | `PRIMARY` / `BACKUP` / `MEMBER`（展示：主成员/备选成员/唯一成员） |
| `weight` | int | | 权重（如 70/30/100） |
| `priority` | int | | 优先级顺序（越小越先） |
| `status` | varchar(16) | | `ENABLED` / `DISABLED`（仅启用的成员参与调度） |
| `order_index` | int | | 排序（UI 上移/下移） |
| `override_json` | json | | 成员级参数覆盖/约束（可选） |

唯一索引：`uk_rmember_route_model(route_id, model_id)`；`idx_rmember_route_order(route_id, order_index)`。

#### `route_rule`（分发规则）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | 主键 |
| `route_id` varchar(40) FK, INDEX | | 路由 |
| `name` varchar(128) | | 规则名称（可选） |
| `priority` int | | 规则顺序（匹配优先级） |
| `enabled` tinyint(1) | | 是否启用 |
| `conditions_json` json | | 条件组数组：`[{ "type": "body_field|system_prompt|last_user_message|message_content|conversation_length|agent|time_window|...", "operator": "...", "value": ... }]`（同一规则内条件按 AND，多规则 OR/首命中，具体见 09） |
| `targets_json` json | | 目标模型列表：`[{ "model_id": "...", "model_code": "...", "strategy"?: "..." }]`（规则命中后的候选或直接选择） |
| `description` varchar(512) | | 说明 |
| `order_index` int | | 展示顺序 |

索引：`idx_rrule_route_enabled(route_id, enabled, priority)`。

#### `route_intent_model`（意图判断模型）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | 主键 |
| `route_id` varchar(40) FK, INDEX | | 路由 |
| `model_id` varchar(40) FK | | 用于意图判断的模型（通常来自路由成员） |
| `priority` int | | 尝试顺序 |
| `order_index` int | | 展示顺序 |

唯一索引：`uk_rintent_route_model(route_id, model_id)`。

### 3.4 Access / Gateway 域

#### `client`（网关 / 客户端）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键 |
| `code` | varchar(64) | UNIQUE | 网关标识（如 `mobile-app`） |
| `name` | varchar(128) | NOT NULL | 网关名称 |
| `customer_name` | varchar(128) | | 客户/渠道名称 |
| `gateway_type` | varchar(32) | | 网关类型（如 openai-chat / openai-responses / agent / ...） |
| `gateway_type_label` | varchar(64) | | 类型展示 |
| `description` | varchar(512) | | 描述 |
| `external_protocols_json` | json | | 对外协议多选数组（`openai-chat`/`openai-responses`/`openai-embeddings` 等） |
| `external_path` | varchar(256) | | 对外路径（可选，如 `/v1/chat/completions`） |
| `allow_model_list` | tinyint(1) | | 是否允许读取 `/v1/models` 模型列表 |
| `status` | varchar(16) | INDEX | `ENABLED` / `DISABLED` |
| `expires_at` | datetime(3) | | 有效期（NULL 表示长期） |
| `route_group_name` | varchar(128) | | 路由组展示名（兼容旧字段；以授权路由集合为准） |
| `template_id` | varchar(40) | | 来源模板（另存为模板/模板创建） |
| `last_used_at` | datetime(3) | | 最近调用时间 |
| `tenant_id` / 审计列 | | | 通用规范 |

索引：`uk_client_code(code)`、`idx_client_status(status)`。

#### `client_app_key`（网关 AppKey）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | AppKey 内部 id |
| `client_id` | varchar(40) | FK→client.id, INDEX | 所属网关 |
| `app_key_id` | varchar(64) | UNIQUE | 对外可见 AppKey ID（如 `gw-ak-...` 或 `ak_live_...`）；用于请求鉴权与日志关联 |
| `name` | varchar(128) | | 名称（如 移动端主密钥） |
| `secret_hash` | varchar(256) | NOT NULL | Secret 的哈希（高熵随机会话密钥用 HMAC-SHA-256/Argon2id；带 pepper 存系统密钥） |
| `secret_hint` | varchar(16) | | 尾部提示（展示用，如 `...AbCd`） |
| `secret_version` | int | | 轮换版本（旧 Secret 立即失效） |
| `is_default` | tinyint(1) | | 默认 Key 标记 |
| `status` | varchar(16) | INDEX | `ACTIVE` / `REVOKED` / `EXPIRED` |
| `expires_at` | datetime(3) | | 过期时间（可空） |
| `last_used_at` | datetime(3) | | 最近使用时间 |
| `last_used_ip` | varchar(64) | | 最近使用 IP（可选，安全审计） |
| `created_by` / `created_at` / `rotated_at` / `revoked_at` | | | 生命周期时间 |

索引：`uk_cak_app_key_id(app_key_id)`、`idx_cak_client_status(client_id, status)`。Secret 明文只在创建/轮换响应中出现一次，不落库。

#### `client_route_grant`（网关路由授权）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `client_id` varchar(40) FK, INDEX | | 网关 |
| `route_id` varchar(40) FK, INDEX | | 授权路由 |
| `enabled` tinyint(1) | | 授权是否生效 |
| `created_by` / `created_at` | | |
| `extra_json` json | | 授权级扩展（可选） |

唯一索引：`uk_cgrant_client_route(client_id, route_id)`；唯一约束保证同路由不重复授权。

#### `client_quota_rule`（网关配额规则）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `client_id` varchar(40) FK, INDEX | | 所属网关（后续可扩展 route/model 维度） |
| `name` varchar(128) | | 规则名称 |
| `quota_type` varchar(16) | | `TOTAL` / `PERIOD` |
| `metric` varchar(32) | | `TOTAL_TOKEN` / `REQUEST` / `INPUT_TOKEN` / `OUTPUT_TOKEN` 等 |
| `limit_value` bigint | | 上限（单位按 metric） |
| `cycle` varchar(16) | | 周期：`DAY` / `WEEK` / `MONTH` / `CUSTOM`（PERIOD 时有效） |
| `cycle_config_json` json | | 周期配置（如每月 1 日 00:00 重置、自定义表达式） |
| `mode` varchar(8) | | `SOFT`（告警不拦截）/ `HARD`（超限拒绝） |
| `status` varchar(16) | | `ENABLED` / `DISABLED` |
| `order_index` int | | 展示顺序 |
| `created_at` / `updated_at` / `created_by` | | |

索引：`idx_cquota_client_status(client_id, status)`。

#### `client_rate_limit_rule`（网关限流规则）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `client_id` varchar(40) FK, INDEX | | 所属网关 |
| `name` varchar(128) | | 规则名称 |
| `limit_type` varchar(16) | | `RPM` / `TPM` / `CONCURRENCY`（可扩展） |
| `limit_value` bigint | | 上限（RPM/TPM/并发数） |
| `burst` int | | 突发上限（可选，如 RPM 允许瞬时 burst） |
| `scope` varchar(16) | | `CLIENT` / `ROUTE` / `MODEL`（作用范围） |
| `status` varchar(16) | | `ENABLED` / `DISABLED` |
| `order_index` int | | 展示顺序 |
| `created_at` / `updated_at` / `created_by` | | |

索引：`idx_crate_client_status(client_id, status)`。

#### `client_template`（网关模板）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `code` varchar(64) UNIQUE | | 模板标识 |
| `name` varchar(128) | | 模板名称 |
| `description` varchar(512) | | 描述 |
| `config_json` json | | 模板快照：网关基础字段（不含密钥）、对外协议/路径、路由授权引用（route codes）、配额/限流规则定义 |
| `created_by` / `created_at` / `updated_at` | | |

#### `quota_window_snapshot`（配额窗口统计/快照）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `client_id` varchar(40) FK, INDEX | | 网关 |
| `quota_rule_id` varchar(40) FK, INDEX | | 配额规则 |
| `window_start` datetime(3) | | 窗口起点（按 cycle 计算） |
| `window_end` datetime(3) | | 窗口终点 |
| `used_value` decimal(24,6) | | 已用量（由采集/请求结算累加或用 Redis 状态同步） |
| `updated_at` datetime(3) | | 最近更新 |

唯一索引：`uk_qws_rule_window(quota_rule_id, window_start)`。用于报表、重算与多实例一致性；实时判定可用 Redis 缓存 + 定期回写。

### 3.5 Ops / 观测与计费域

#### `request_log`（请求日志 / 调用日志主记录）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | 主键（日志 id） |
| `request_id` | varchar(64) | UNIQUE | 请求追踪 ID（响应头/日志/成本关联） |
| `trace_id` | varchar(64) | INDEX | W3C trace id |
| `source` | varchar(16) | | `GATEWAY` / `DEBUG` / `SIMULATE` |
| `client_id` | varchar(40) | INDEX | 网关 id（可空：非网关调用） |
| `client_code` / `client_name` | varchar(64/128) | | 冗余快照（日志查询/展示用） |
| `app_key_id` | varchar(64) | INDEX | AppKey ID（日志展示，非密钥） |
| `route_id` | varchar(40) | INDEX | 路由 |
| `route_code` / `route_name` / `route_alias` | varchar | | 路由快照 |
| `route_version_id` | varchar(40) | | 命中路由版本 |
| `requested_model` | varchar(160) | | 客户端请求 model 字段 |
| `resolved_model_id` / `resolved_model_name` | varchar | | 实际命中模型 |
| `provider_id` / `provider_code` / `provider_name` | varchar | | 实际命中供应商（最终尝试） |
| `protocol_in` / `protocol_out` | varchar(64) | | 入站/出站协议 |
| `operation` | varchar(64) | | chat.completions / responses / embeddings |
| `stream` | tinyint(1) | | 是否流式 |
| `status` | varchar(16) | INDEX | `SUCCESS` / `ERROR` / `UNFINISHED` / `CANCELLED` |
| `http_status` | int | | 返回 HTTP 状态码 |
| `error_code` | varchar(64) | | 错误码（`NMX_*` 或映射后的上游错误码） |
| `error_type` | varchar(64) | | 错误分类（auth/rate_limit/timeout/upstream/client/disconnect 等） |
| `error_message` | varchar(512) | | 脱敏错误摘要（不记录密钥/正文） |
| `latency_ms` | int | | 端到端耗时 |
| `ttft_ms` | int | | 首 token 延迟（流式） |
| `upstream_latency_ms` | int | | 上游耗时（最终尝试/累计） |
| `attempts` | int | | 上游尝试次数 |
| `failover` | tinyint(1) | INDEX | 是否发生过 Failover |
| `input_tokens` / `output_tokens` / `cache_read_tokens` / `cache_write_tokens` / `total_tokens` | bigint | | 用量（默认 0；来源见 `usage_source`） |
| `usage_source` | varchar(16) | | `UPSTREAM` / `ESTIMATED` / `NONE` |
| `cost` / `billed` / `margin` | decimal(20,8) | | 成本 / 计费 / 毛利 |
| `currency` | varchar(8) | | 币种 |
| `priced` | tinyint(1) | | 是否成功定价（未定价显式标记） |
| `pricing_version_id` | varchar(40) | | 定价版本 id |
| `started_at` / `completed_at` | datetime(3) | | 开始/完成时间（UTC） |
| `requested_at` | datetime(3) | INDEX | 请求时间（日志/成本时间过滤） |
| `client_ip` | varchar(64) | | 调用方 IP（脱敏/按策略） |
| `user_agent` | varchar(512) | | UA（可选） |
| `agent` / `session_id` | varchar(128) | INDEX | 会话维度（Agent 名、会话标识，用于会话用量；可为空） |
| `project` | varchar(128) | | 项目标识（会话用量项目维度，可空） |
| `meta_json` | json | | 扩展元数据（请求路径、路由追踪摘要等，不放敏感正文） |

索引：`idx_rlog_time(requested_at)`、`idx_rlog_client_time(client_id, requested_at)`、`idx_rlog_route_time(route_id, requested_at)`、`idx_rlog_model_time(resolved_model_id, requested_at)`、`idx_rlog_provider_time(provider_id, requested_at)`、`idx_rlog_status_time(status, requested_at)`、`idx_rlog_trace(trace_id)`、`idx_rlog_session(session_id, requested_at)`。

分区/归档建议：按月分区或按时间归档（保留周期受服务设置 `logRetentionDays` 控制）；详见 [日志与审计体系](./07-logging-and-audit.md)。

#### `request_attempt`（上游尝试）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `request_id` varchar(64) INDEX | | 关联 request_log.request_id |
| `attempt_index` int | | 第几次尝试（从 1 开始） |
| `provider_id` / `provider_code` | varchar | 供应商 |
| `provider_model_id` / `model_name` | varchar | 上游模型 |
| `credential_id` varchar(40) | | 使用的凭证 id（不存明文） |
| `status` varchar(16) | | `SUCCESS` / `ERROR` / `TIMEOUT` / `CANCELLED` |
| `http_status` int | | 上游 HTTP 状态 |
| `error_code` / `error_message` | varchar | 脱敏摘要 |
| `latency_ms` / `ttft_ms` | int | 本次尝试耗时/首 token |
| `upstream_request_id` | varchar(128) | 上游返回 request id（若有） |
| `started_at` / `finished_at` | datetime(3) | |
| `meta_json` json | | 额外诊断（不包含请求/响应正文与密钥） |

索引：`idx_rat_attempt_request(request_id, attempt_index)`。

#### `route_decision`（路由决策与追踪）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `request_id` varchar(64) INDEX | | 关联请求 |
| `route_id` / `route_code` / `route_name` | varchar | 路由 |
| `route_group_code` / `route_group_name` | varchar | 路由组展示（来自路由配置/模板） |
| `route_version_id` varchar(40) | | 路由版本 |
| `gateway_entrance` varchar(64) | | 入口网关名称/编码（用于流水展示） |
| `strategy` varchar(32) | | 执行策略 |
| `rule_code` / `rule_name` / `rule_summary` / `rule_detail` | varchar | 命中的决策规则（策略级/规则级；用于实时流水与详情） |
| `steps_json` json | | 执行链路步骤字符串数组（鉴权→路由组→规则命中→上游返回） |
| `matched_rule_id` varchar(40) | | 命中的 `route_rule` id（若有） |
| `candidates_json` json | | 候选与过滤过程摘要（按优先级/权重/circuit/quota 过滤） |
| `selected_model_id` / `selected_model_name` | varchar | 最终选择模型 |
| `fallback_chain_json` json | | Failover 链（尝试序列、结果、原因） |
| `outcome` varchar(16) | | `SUCCESS` / `FALLBACK` / `FAILED` |
| `http_status` int | | 对外 HTTP 状态 |
| `latency_ms` / `ttft_ms` | int | 耗时 |
| `summary` varchar(512) | | 决策摘要（如 `命中主路由...返回 200`） |
| `created_at` datetime(3) INDEX | | 决策时间 |

索引：`idx_rdec_time(created_at)`、`idx_rdec_route_time(route_code, created_at)`、`idx_rdec_request(request_id)`。第一阶段可先由 `request_log` + `meta_json` 承载，后续独立表用于路由监控流水与规则回溯；**保留策略与请求日志一致**。

#### `request_payload`（请求/响应正文留存，按策略）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `request_id` varchar(64) PK | | 与 request_log 1:1 |
| `prompt_json` json/text | | 请求消息/Prompt（仅当内容留存策略=完整保存） |
| `response_json` json/text | | 响应内容（仅完整保存） |
| `redaction_json` json | | 脱敏规则/命中标记（可选） |
| `created_at` / `expires_at` datetime(3) INDEX | | 到期清理时间（由保留天数计算） |

- 策略为「仅元数据」时此表无记录或仅记录脱敏摘要；完整保存时需在设置变更时二次确认并写审计。
- 大文本按数据库类型选择 `JSON`/`LONGTEXT`；到期由 Croner 清理任务物理删除。

#### `billing_record`（请求计费记录）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `request_id` varchar(64) UNIQUE | | 1:1 请求 |
| `model_id` / `price_version_id` | varchar(40) | 模型/定价版本 |
| `price_effective_at` datetime(3) | | 定价版本生效时间（快照） |
| `currency` varchar(8) | | 币种 |
| `input_tokens` / `output_tokens` / `cache_read_tokens` / `cache_write_tokens` | bigint | 用量 |
| `tier_index` / `tier_upto` | int | 命中档位（如适用；多段累计按档计算） |
| `tier_prices_json` | json | 命中档位/单价快照 |
| `time_multiplier` decimal(8,4) | | 命中的时段倍率（默认 1） |
| `input_cost` / `output_cost` / `cache_cost` | decimal(20,8) | 分项成本 |
| `total_cost` / `billed` / `margin` | decimal(20,8) | 总成本/计费/毛利 |
| `pricing_snapshot_json` | json | **完整定价快照**（版本、档位、倍率、币种、生效时间、来源；保证历史可追溯） |
| `priced` tinyint(1) | | 是否定价成功；未定价标记 |
| `formula_version` varchar(16) | | 计费公式版本 |
| `created_at` | datetime(3) | |

索引：`idx_bill_request(request_id)`、`idx_bill_created(created_at)`。成本明细页直接查询本表 + request_log 快照字段。

#### `metric_aggregate`（指标预聚合）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `bucket` varchar(8) | | `MINUTE` / `HOUR` / `DAY` |
| `bucket_start` datetime(3) | INDEX | 时间桶起点（UTC） |
| `dimension_type` varchar(16) | | `OVERALL` / `MODEL` / `PROVIDER` / `GATEWAY` / `ROUTE` / `SESSION` |
| `dimension_key` varchar(128) | | 维度标识（model code/provider code/client code/route code/...） |
| `metrics_json` json | | 指标值（requests/success/failures/latency_sum/latency_p95/ttft_sum/tokens/cost/billed/...；金额/计数以字符串或 decimal 存储） |
| `updated_at` datetime(3) | | |

唯一索引：`uk_magg_bucket_type_key(bucket, bucket_start, dimension_type, dimension_key)`。用于 Dashboard 与用量页历史查询，避免扫描原始日志；实时窗口仍走内存/Redis。

#### `alert_rule` / `alert_event`（告警，可后续迭代）

| 表 | 关键字段 |
| --- | --- |
| `alert_rule` | `id`, `name`, `metric`, `operator`, `threshold`, `window_seconds`, `dimension_json`, `severity`, `enabled`, `notify_channel_ids_json`, `created_by`, `created_at`, `updated_at` |
| `alert_event` | `id`, `rule_id`, `fingerprint`, `status`(`FIRING`/`RESOLVED`), `value`, `threshold`, `dimension_json`, `started_at`, `resolved_at`, `last_evaluated_at`, `summary`, `notify_state_json` |

### 3.6 Audit / Settings 域

#### `audit_operation`（操作审计）

| 字段 | 类型 | 约束/索引 | 说明 |
| --- | --- | --- | --- |
| `id` | varchar(40) | PK | |
| `occurred_at` | datetime(3) | INDEX | 操作时间（UTC）；页面按本地时区展示 |
| `actor_id` | varchar(40) | INDEX | 操作者 IAM 用户 id（匿名/system 可特殊值） |
| `actor_name` | varchar(128) | | 操作者用户名快照 |
| `operation` | varchar(64) | INDEX | 动作（如 `provider.create`/`route.publish`/`user.reset-password`/`settings.update`） |
| `resource_type` | varchar(64) | INDEX | 资源类型（Provider/Route/Client/User/Role/Setting 等） |
| `resource_id` | varchar(128) | INDEX | 资源 id/code |
| `result_code` | varchar(64) | | 结果码（`OK` 或业务码） |
| `success` | tinyint(1) | INDEX | 是否成功 |
| `http_method` / `http_path` | varchar(16/256) | | 请求方法与路径 |
| `request_id` | varchar(64) | INDEX | 关联请求 |
| `ip` / `user_agent` | varchar | | 客户端信息（脱敏/IP 按合规保留） |
| `before_json` / `after_json` | json | | 变更前后快照（敏感字段脱敏） |
| `diff_json` | json | | 差异行/对比结果（供访问日志详情展示） |
| `context_json` | json | | 操作上下文（参数摘要、原因、来源等） |
| `summary` | varchar(512) | | 摘要 |

索引：`idx_audit_time(occurred_at)`、`idx_audit_actor_time(actor_id, occurred_at)`、`idx_audit_op_time(operation, occurred_at)`、`idx_audit_resource(resource_type, resource_id)`。仅追加（append-only），不提供修改/删除 API；清理按审计保留策略（通常长于业务日志，受服务设置/合规配置）。

#### `login_log`（登录日志）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `user_id` varchar(40) INDEX | | 用户 id（失败且无用户时为空） |
| `username` varchar(128) | | 尝试登录用户名 |
| `result_code` varchar(64) | | 结果码（SUCCESS/INVALID_CREDENTIALS/LOCKED/PASSWORD_CHANGE_REQUIRED 等） |
| `success` tinyint(1) INDEX | | 是否成功 |
| `ip` varchar(64) | | 来源 IP |
| `user_agent` varchar(512) | | 终端信息 |
| `reason` varchar(256) | | 失败原因（脱敏摘要） |
| `occurred_at` datetime(3) INDEX | | 时间 |

索引：`idx_loginlog_time(occurred_at)`、`idx_loginlog_user_time(user_id, occurred_at)`、`idx_loginlog_success_time(success, occurred_at)`。

#### `service_setting`（服务设置，单行/键值）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | 固定主键（如 `default`）或 `setting_key` |
| `timezone` varchar(64) | | 控制台时区（如 `Asia/Shanghai`） |
| `language` varchar(16) | | 默认语言 `zh-CN` / `en-US` |
| `display_name` varchar(128) | | 平台显示名称 |
| `currency` varchar(8) | | 计费币种 `USD`/`CNY`/`EUR` |
| `currency_decimals` int | | 金额小数位（0~6） |
| `token_display` varchar(16) | | `compact` / `full` |
| `date_format` varchar(16) | | `YYYY-MM-DD` / `DD/MM/YYYY` / `MM/DD/YYYY` |
| `time_format` varchar(16) | | `24h` / `12h` |
| `log_content_policy` varchar(16) | | `METADATA_ONLY` / `FULL` |
| `log_retention_days` int | | 调用日志保留天数（>=1） |
| `default_request_timeout_ms` int | | 默认请求超时（>=1000） |
| `upstream_connect_timeout_ms` int | | 上游连接超时（>=1000） |
| `debug_enabled` tinyint(1) | | 调试台开关 |
| `debug_daily_quota` int | | 调试日配额（-1 不限量） |
| `updated_by` / `updated_at` | | |

字段可由后续扩展 `ext_json` 承载；每次修改写审计，影响运行时行为的字段（超时、币种、日志策略）需写 `config_revision`（快照/设置变更）。

#### `appearance_setting`（外观与导航配置）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | 固定/作用域键（当前全局单行；可扩展 user/scope） |
| `scope_key` varchar(64) UNIQUE | | `global` / `user:<id>`（当前全局） |
| `config_json` json | | Pactor Appearance 设置：`schemaVersion`、`appearance`（colorMode、theme、density、font）、`navigation`（appearance background、expanded 等） |
| `updated_by` / `updated_at` | | |

#### `config_revision`（配置修订）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` varchar(40) PK | | |
| `revision` bigint UNIQUE | | 单调递增修订号（Snapshot 版本） |
| `scope` varchar(32) | | `GLOBAL`（可扩展按域/租户） |
| `status` varchar(16) | | `PENDING` / `ACTIVE` / `FAILED` / `ARCHIVED` |
| `snapshot_hash` varchar(128) | | 快照摘要（校验完整性/幂等） |
| `change_type` varchar(32) | | `PROVIDER` / `MODEL` / `ROUTE` / `CLIENT` / `PRICING` / `SETTINGS` / `ROLLBACK` / `MIXED` |
| `change_summary` varchar(512) | | 摘要（不包含敏感信息） |
| `published_by` varchar(40) | | 发布者 |
| `published_at` datetime(3) | | 发布时间 |
| `snapshot_json` | json | 可选：持久化快照内容（目标态可仅存摘要 + 构建缓存；为回滚/审计可存压缩快照） |

索引：`uk_crev_revision(revision)`、`idx_crev_status_time(status, published_at)`。

### 3.7 插件 / 扩展相关

- 不新建独立业务表存储插件注册信息：插件/扩展来自 Comlino 扩展 lock/desired state 与运行时 registry；插件诊断指标走内存/日志/监控。
- 如需持久化插件启用审计：复用 `audit_operation`（`resource_type='PLUGIN'`）。
- 未来如支持插件配置（非敏感）可写 `extension.yaml`/配置中心（Comlino `extension.yaml.configuration` + 环境配置），不新增业务表。

## 4. 关键状态机

### 4.1 Provider

```text
DRAFT(可选) → ENABLED ⇄ DISABLED
key_status: pending → configured → invalid（校验/调用失败）
health_status: unknown → healthy ⇄ degraded → down
删除：仅无关联模型/路由引用且非系统种子时允许；否则先停用/解绑
```

### 4.2 Model / Route

- **Model**：`ENABLED ⇄ DISABLED`；停用/删除前校验 `model_provider_binding` 与 `route_member` 引用；存在活跃路由引用时给出警告（产品提示）。
- **Route**：`DRAFT → ENABLED ⇄ DISABLED`；每次保存形成新草稿版本或发布新 `route_version`；发布（`ENABLED`）必须至少 1 个启用成员；停用不影响历史日志引用。

```text
Route: DRAFT ──publish──▶ ENABLED ──disable──▶ DISABLED
          ▲                   │
          └────rollback───────┘（复制历史版本为新 revision）
RouteVersion: DRAFT → PUBLISHED → ARCHIVED（同 route 仅一个当前 PUBLISHED）
```

### 4.3 Client / AppKey / Rules

- **Client**：`ENABLED ⇄ DISABLED`；过期（`expires_at` 到达后运行时按过期处理；定时任务可更新状态/提示）。
- **AppKey**：`ACTIVE → REVOKED`（删除/轮换旧版本）；`ACTIVE → EXPIRED`（到期）。轮换 = 写入新 secret hash/version 并更新 `rotated_at`，旧 secret 立即失效。
- **QuotaRule / RateLimitRule**：`ENABLED ⇄ DISABLED`；可删除（删除后不参与运行时快照，追加审计）。

### 4.4 Request / Attempt / Billing

- **RequestLog**：`IN_PROGRESS`（可选，落库时通常直接写终态）→ `SUCCESS` / `ERROR` / `UNFINISHED`（流式中断/上游提前结束）/ `CANCELLED`（客户端断开/主动取消）。
- **Attempt**：每次上游尝试 `SUCCESS` / `ERROR` / `TIMEOUT` / `CANCELLED`。
- **Billing**：`PRICED`（`priced=true`）或 `UNPRICED`（`priced=false`，不计入收入/成本汇总，单列报表）。
- **ConfigRevision**：`PENDING → ACTIVE` 或 `PENDING → FAILED`。

## 5. 关键值对象（JSON 结构约定）

### 5.1 路由规则 `conditions_json`

```json
[
  {
    "type": "last_user_message",
    "operator": "contains_any",
    "value": ["代码", "review", "单元测试"]
  },
  {
    "type": "conversation_length",
    "operator": "gt",
    "value": "10 轮"
  },
  {
    "type": "time_window",
    "operator": "between",
    "value": { "start": "09:00", "end": "18:00", "days": ["MON", "TUE"] }
  }
]
```

条件类型支持：请求体字段、系统提示词、最后一条用户消息、消息内容、对话长度、Agent、时段等；解析与匹配规则见 [模型调用技术方案](./09-model-invocation-design.md)。

### 5.2 `billing_record.pricing_snapshot_json`

```json
{
  "modelId": "mod_...",
  "modelCode": "openai~gpt-4o",
  "priceVersionId": "mpv_...",
  "priceVersion": 3,
  "currency": "USD",
  "effectiveAt": "2026-12-01T00:00:00Z",
  "tier": {
    "upto": 128000,
    "inputPrice": "2.50000000",
    "outputPrice": "10.00000000",
    "cacheReadPrice": "1.25000000",
    "cacheWritePrice": null
  },
  "timeMultiplier": "1.2000",
  "costRate": "1.0000",
  "billingRate": "1.2000",
  "formulaVersion": "v1"
}
```

### 5.3 `client_template.config_json`（示例）

```json
{
  "gatewayType": "openai-compatible",
  "externalProtocols": ["openai-chat", "openai-responses"],
  "externalPath": "/v1/chat/completions",
  "allowModelList": true,
  "routeCodes": ["general-chat", "finance-pool"],
  "quotaRules": [
    { "name": "月度总 Token 配额", "quotaType": "PERIOD", "metric": "TOTAL_TOKEN", "limitValue": 10000000, "cycle": "MONTH", "mode": "HARD" }
  ],
  "rateLimitRules": [
    { "name": "RPM 限制", "limitType": "RPM", "limitValue": 1000, "burst": 50, "scope": "CLIENT" }
  ]
}
```

## 6. 索引、分区与性能

- **热查询索引**：Dashboard/用量页按时间 + 维度命中（`requested_at` 与 model/provider/client/route 维度组合）；日志列表按时间倒序 + 状态/过滤；实时监控优先内存窗口，历史流水按 `route_code + created_at`/`requested_at` 查询。
- **分区/归档**：`request_log`、`request_attempt`、`route_decision`、`billing_record` 按月分区/分表或归档；`metric_aggregate` 永久保留（按需归档旧小时/分钟桶）；`audit_operation` 独立保留策略；`request_payload` 按 `expires_at` 物理清理。
- **写入批量**：请求完成后的 `request_log`/`attempt`/`decision`/`billing` 写入由采集 Writer 批量/事务化提交，不阻塞响应线程。
- **大字段隔离**：正文类 `request_payload` 独立表，避免污染日志主表查询与索引；`meta_json` 仅放小型摘要。

## 7. 三方言迁移与兼容

- 迁移目录：`packages/nm-core/migrations/{sqlite,mysql,postgresql}/`，每个版本三方言同步；使用 MikroORM 迁移规范，禁止手改已发布迁移。
- 方言差异处理：
  - JSON：MySQL `JSON` / PostgreSQL `JSONB` / SQLite `TEXT`（应用层统一 `JSON.stringify/parse` 或 MikroORM `type: 'json'`）。
  - 自增/大整数：统一 `BIGINT`/`DECIMAL` 显式长度；SQLite 类型宽松，应用层校验。
  - 部分唯一索引/生成列：尽量用应用校验 + 普通唯一索引替代方言特有语法；必须使用时在三方言脚本分别实现并测试。
  - 时间函数：统一 UTC `DATETIME(3)`，业务逻辑在应用层计算窗口（避免方言 `NOW()` 差异）。
- 生产迁移独立执行：`comlino db migrate`（或等价迁移命令）在部署流程执行，不在 `apply`/组件启动中建表；SQLite 本地允许测试迁移。
- 迁移验证：每个迁移提供升级/回滚（或明确不可逆说明）与三方言测试（测试容器 SQLite 内存 + MySQL/PG 可选服务）。

## 8. 从第一阶段 Mock 数据映射

| MockStore 数据 | 目标实体 | 说明 |
| --- | --- | --- |
| `providers`、`providerModelCache` | `provider`、`provider_credential`、`provider_model` | Mock 的 advanced 字段收敛为 `provider.advanced_json`；模型目录缓存可由 `provider_model` + 短时缓存替代 |
| `models` | `model`、`model_provider_binding`、`model_price_version/tier/time_rule` | Mock 的 pricing JSON 拆为规范化表 + 当前版本指针 |
| `routes`、`routeGroups`、`routeDecisions`、`routeMetrics` | `route`、`route_version`、`route_member`、`route_rule`、`route_intent_model`、`route_decision` | 路由组第一阶段已下线，保留路由内 `route_group_code/name` 展示字段；指标从请求日志/聚合生成 |
| `clients`、`templates` | `client`、`client_app_key`、`client_route_grant`、`client_quota_rule`、`client_rate_limit_rule`、`client_template` | `appKeys` 数组拆表；密钥只存 hash/hint |
| `callLogs`、`costs` | `request_log`、`request_attempt`、`billing_record`、`request_payload` | Mock 字段映射到日志表列；成本明细由 billing + pricing snapshot 驱动 |
| `audits`、`loginLogs` | `audit_operation`、`login_log` | 保持页面形态（时间/操作者/动作/资源/结果/详情） |
| `roles`、`roleGrants`、`roleBindings`、`roleOptions` | 复用 Comlino IAM 实体（Role/Grant/Binding） | 角色详情/用户详情的数据来自 IAM；不再新建独立角色表 |
| `profile`、`settings`、`appearance` | Comlino IAM 用户资料 + `service_setting`、`appearance_setting` | 个人资料读写走 IAM；外观/服务设置落设置表并触发 config revision |
| `stats` 聚合（usage/availability） | `request_log` + `metric_aggregate` + `billing_record` | 统计页由聚合表查询；实时路由监控由内存窗口 + 日志/决策表 |

## 9. 关联文档

- [整体架构](./01-overall-architecture.md) · [接口与契约设计](./04-api-and-interface-design.md)
- [数据采集与聚合](./08-data-collection-and-aggregation.md) · [监控体系](./06-monitoring-design.md) · [日志与审计](./07-logging-and-audit.md)
- [安全与权限](./10-security-and-permissions.md) · [熔断、限流与配额](./11-circuit-breaker-and-rate-limiting.md)
