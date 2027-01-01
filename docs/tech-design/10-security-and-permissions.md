# 10 安全与权限设计

| 项 | 内容 |
| --- | --- |
| 状态 | 已落地（第二阶段）：Comlino Admin IAM/Audit/Settings 真实启用，管理端全部 resource/internal 授权，页面 access 已同步迁移 |
| 日期 | 2026-12-31 |
| 关联 | [整体架构](./01-overall-architecture.md) · [接口与契约](./04-api-and-interface-design.md) · [模块与包结构](./03-module-and-package-structure.md) · [日志与审计](./07-logging-and-audit.md) · [模型调用](./09-model-invocation-design.md) |


> **实现状态（2027-01-01）**：
> - 登录页直接使用 `@comlino/ui-admin` 的 `comlino.admin.login`（`/login`，public）与 `comlino.admin.change-password`（`/change-password`）；`apps/console/config/bootstrap/roles.yaml` 定义 `sys_admin`/`operator`/`viewer` 通用权限，`users.yaml` 提供可选初始化用户样例（默认 `enabled: false`，与框架示例一致，启用前替换 `CHANGE_ME_*` 密码或使用 `BOOTSTRAP_ADMIN_USERNAME/PASSWORD`）。启动时会将 `nexmux.console.internal:read` 从非服务角色中剔除。

> - 管理端所有业务端点通过 `ApiRegistry` 声明 `access`：`resource`（`nexmux.console.*` 资源码）或 `internal`（`/api/internal/config/snapshot`，`nexmux.console.internal:read`）；所有路由声明 `dataScope: { require: 'none', reason }`。健康检查 `/healthz`、`/readyz`、运行时 `/v1/**`、`/metrics` 属于显式系统路由；`/v1/**` 以 AppKey（HMAC-SHA-256 + pepper）鉴权并走客户端路由授权/配额/限流，不依赖管理员会话。
> - 匿名访问管理 API 返回 401，已登录但缺少资源码返回 403（shell/console/gateway 集成测试覆盖）。`sys_admin` 启动引导不授予 `internal:read`；内部服务角色 `nexmux_internal_service` 仅绑定服务主体 `nexmux.runtime`，通过 `TokenService` HS256 签名的短片 service token（默认 300s，`COMLINO_MASTER_KEY` 派生或 `NEXMUX_SERVICE_TOKEN_KEY` 显式配置）访问内部快照；`ServiceTokenAuthProvider` 先校验签名的 `kind=service` 主体，再回退 identity 会话校验。
> - CSRF：cookie 会话的写请求必须携带 `x-comlino-csrf`（双提交 CSRF cookie `nexmux_admin_csrf`）；Bearer 与服务 token 不受 cookie CSRF 限制；管理端浏览器 fetch 统一经 `csrfFetch`/`withCsrfHeader` 附加头。
> - 密钥：Provider 凭证 AES-256-GCM 加密（`secretCipher`），AppKey 仅存 HMAC-SHA-256 哈希与掩码；插件 secret 经 `PluginInstanceService` 加密存 `secretCipherJson`，接口与诊断脱敏；凭证明文不进入日志、响应或快照（快照仅含 `secretEnvelope` 密文）。生产 Cookie `secure: true`；MySQL/PostgreSQL live 核心方言集成测试已于 2027-01-02 通过（Console 全栈 live 权限矩阵仍以 SQLite/HTTP 测试为主，unverified）。


## 1. 安全目标与原则

1. **默认拒绝**：管理 API、页面、资源、运行时调用未显式授权即拒绝。
2. **四层校验，逐层不可替代**：请求鉴权（API）→ 页面鉴权 → 节点过滤 → 菜单过滤；客户端输入的任何 scope/role/user 只是选择器，服务端重新校验。
3. **复用 Comlino 安全能力**：Identity / IAM / Resource / Audit / 密钥与加密能力由框架提供，Nexmux 不重复造账号/密码体系。
4. **最小权限与凭证隔离**：Provider API Key、AppKey Secret 加密存储、分权访问、日志/响应永不明文回显（创建/轮换一次性返回除外）。
5. **纵深防御**：网络/传输/应用/数据/审计多层防护；管理面与数据面分离；插件受信但受约束。
6. **可审计、可追溯**：安全敏感操作、配置发布、权限变更、登录、网关调用均有审计/日志证据链。

## 2. 身份与认证（Console 管理面）

### 2.1 登录与身份

- 复用 Comlino Admin realm 的 Identity 与会话机制（session Cookie / token 按框架实现）；登录页 `/console/login` 当前第一阶段为 Mock，目标阶段改用 Comlino Admin 登录（身份/密码存储、锁定/限流、改密流程）。
- 个人资料页复用 IAM 用户信息；支持昵称/邮箱更新、登录密码修改（校验当前密码；新密码≥8 位、二次确认、强度策略按 IAM）；首次登录/重置密码后要求改密（`passwordChangeRequired`）。
- 会话安全：Cookie `HttpOnly`/`Secure`/`SameSite`（按 Comlino 配置）；CSRF 防护按框架方案；Cookie 名使用 Comlino `security.cookie.names` 解析后的名称（默认 `comlino_session`/`comlino_csrf`/`comlino_tenant`/`comlino_workspace`/`comlino_project`，代码不硬编码；同域名多服务端口部署需配置不同名称）；会话超时/失效；防止用户禁用后旧会话继续（IAM 校验每请求/会话版本校验由框架保证）。
- 登录日志：由 Comlino 框架 Identity/LoginAudit 记录查询（Nexmux 不建表、不写接口）；不记录明文密码；失败原因对外模糊化、对内审计详细（见 07）。

### 2.2 管理员用户与角色（复用 Comlino Admin IAM）

- **完全复用** Comlino Admin IAM 的 User/Role/Grant/Binding/ResourceCatalog 实体、服务、接口与页面能力（`/api/iam/**` 等框架接口）；产品菜单「系统 → 用户 / 角色」直接承载框架页面/接口，Nexmux 不新建用户/角色/权限表、不重复实现用户 CRUD/重置密码/角色授权/绑定逻辑。
- Nexmux 只负责：将自身业务资源码注册到框架资源目录（`resource-catalog.yaml`/contributions），在业务页面与端点按框架方式声明 `access`/resource；通过框架审计服务记录业务配置变更（见 [07](./07-logging-and-audit.md)）。
- 用户/角色的字段、校验、密码策略、会话与登录日志以 Comlino 框架契约为准；若框架 UI 需要嵌入/适配 Pactor，仅做页面壳/入口集成，不复制后端定义。

## 3. 授权模型（IAM / Resource / 页面 / 运行时）

### 3.1 资源码与命名

- 资源码格式：`<extension>.<entity>:<action>`（如 `nexmux.console.provider:view`、`nexmux.console.route:publish`、`nexmux.console.client:rotate-secret`）；管理面 IAM 资源使用 Comlino Admin 标准码（`admin.iam.user:*`、`admin.iam.role:*` 等，以框架资源目录为准）。
- 资源声明：`resource-catalog.yaml`（`metadata.catalogId` 标识归属，domain/module/resource 分组、view/operation、中文/英文 displayName/orderIndex）；后端贡献 `resources` 与前端资源目录必须一致（`contract.test.ts` / `extension validate` 校验）；catalog 只做展示元数据，不授予权限，引用的资源码必须已在贡献中声明。
- 现有资源码（第一阶段已定义，目标按功能补全）：
  - `nexmux.console.provider:view` / `provider:manage`
  - `nexmux.console.model:view`（只读模型目录聚合视图；无 `model:manage`，模型目录条目写操作走 `provider:manage`）
  - `nexmux.console.pricing:view` / `pricing:manage`（价格方案 COST/SELL 版本与激活；独立于模型目录）
  - `nexmux.console.route:view` / `route:manage` / `route:publish`
  - `nexmux.console.client:view` / `client:manage` / `client:rotate-secret`
  - `nexmux.console.client-template:view` / `client-template:manage`
  - `nexmux.console.ops:view` / `nexmux.console.debug:invoke`
  - `nexmux.console.settings:manage`
  - `nexmux.console.audit:view`（第一阶段页面兼容；目标阶段审计/登录日志页面使用 Comlino 框架资源码，不再以此扩展新权限）
- 目标补充资源码（需同步资源目录与后端端点/页面 `access`）：
  - `nexmux.console.monitor:view`（路由监控/实时看板/实时流水/规则）
  - `nexmux.console.usage:view`（用量/成本/可用性/会话）
  - `nexmux.console.settings:view`（查看设置；修改仍 `settings:manage`）
  - 用户/角色/登录日志/审计页面直接使用 Comlino 框架资源码（如 `admin.iam.user:*`、`admin.iam.role:*`、框架审计资源等），**不新增** `nexmux.console.iam:*` 等重复资源码
  - `nexmux.console.appearance:manage`（外观配置；如全局设置可归 settings:manage）
  - `nexmux.console.logs:view`（调用日志/登录日志/访问日志，细分为 `ops:view` / `audit:view` 也可）
  - `nexmux.console.plugin:view` / `nexmux.console.plugin:manage`（插件中心查看/安装/配置/授权/启停/诊断）
  - `nexmux.console.tool:view` / `nexmux.console.tool:invoke`（工具目录查看/控制台工具调用；不按插件动态生成资源码，Comlino 资源目录启动期冻结）
  - `nexmux.console.internal:read` / `nexmux.runtime.internal:read`（内部接口专用 service 资源码，仅授予服务主体，不下发给用户角色）

### 3.2 四层鉴权

| 层 | 位置 | 作用 | 失败行为 |
| --- | --- | --- | --- |
| 1. 请求鉴权（API） | Comlino `ApiRegistry` / HTTP 授权管线 | 最终安全边界：认证 principal + resource grant（默认拒绝）；`public`/`service`/`internal` 按声明 | 401/403；不执行业务 |
| 2. 页面鉴权（页面整体） | Pactor/Comlino Web：页面 DSL `access: { type: 'resource', resource: '...' }` 或 `public` | 决定是否下发页面 DSL/路由可见 | 403/跳转登录 |
| 3. 节点过滤（页面内部） | 页面 YAML 节点 `access` / 字段策略 | 按钮/操作/敏感字段不下发给无权用户（仅影响展示，不替代 API 校验） | 节点隐藏/脱敏 |
| 4. 菜单过滤（导航） | `apps/console`（当前第一阶段过渡壳 `apps/shell`）sitemap/menu 按会话资源过滤 | 决定入口是否显示 | 菜单隐藏（不替代页面/API 校验） |

- 当前第一阶段页面多为 `access: { type: 'public' }`（Mock），生产阶段必须逐一改为 `resource` 并声明对应资源码（显式页面 `authenticated` 未实现；缺省 `access` 即私有/需登录）；管理面后端端点从 `public` 迁移为 `resource`，内部接口使用 `internal`（service 主体 + 资源码 + 网络策略），`authenticated` 仅表示已登录、不用于业务授权；补充访问校验测试。
- **权限矩阵测试**：为每端点/页面定义最小角色（viewer/operator/admin）测试：未登录 401、无资源 403、有资源成功、越权字段/动作拒绝；契约测试应断言每个受保护页面/端点确有 access 声明。

### 3.3 数据域与作用域

- Nexmux 业务表为平台全局表（实体继承 `BaseEntity`/`AuditableEntity` 全局基类，不声明 `tenant_id`/`workspace_id`/`project_id` 作用域列），路由声明 `dataScope: { require: 'none', reason: 'Nexmux platform global tables' }` 并使用 `globalRepository` 显式过滤；不使用 Comlino tenant scope 作为安全边界（产品当前为单平台/单租户形态，未来多租户需独立评估并改用作用域实体基类与 `ScopeAccessHandler`/`VerifiedDataScope`）。
- 管理面资源授权使用 Admin realm 的 `system`/平台 scope（Comlino 规范，admin realm 接受 system/platform 等）；客户端不能通过 query/body 指定 scope/tenant 绕过（服务端从会话推导）。
- 服务/内部接口（Runtime↔Console 内部快照/遥测读取）使用 `internal` 访问级别（service 主体 + 资源码 `nexmux.console.internal:read` / `nexmux.runtime.internal:read` + 网络策略），不暴露公网；内部接口清单、超时与失败降级见 [04 §2.9](./04-api-and-interface-design.md)。

## 4. 运行时认证与 AppKey 管理

### 4.1 AppKey 生命周期

- 生成：CSPRNG（≥256-bit 随机），格式 `ak_<env>_<random>` 或兼容显示 `gw-ak-<random>`；生成时返回一次完整 Secret，数据库只存哈希（HMAC-SHA-256 + 服务端 pepper；或 Argon2id 按性能评估，因高熵随机可用 HMAC 快速校验）+ `secret_hint`（末 4 位）+ `app_key_id`（对外可见）。
- 创建/轮换：控制台「网关详情 → AppKey 分配」新建/轮换；新 Secret 只在操作响应中出现一次，弹窗提示保存；轮换立即替换 hash/version，旧 Secret 失效；`rotated_at`/`revoked_at`；删除/吊销不可恢复。
- 校验：`Authorization: Bearer <secret>` 或 `x-api-key`；先按 AppKey ID? 由于 Secret 是随机字符串通常直接以其作为查找索引不合适（哈希不可查）；方案：Secret 设计为 `<appKeyId>.<randomSecret>`（可解析 appKeyId 定位记录，再校验 randomSecret 的 HMAC），或对所有候选做常量时间校验（不推荐性能）。**采用格式** `gw-ak-<appKeyId>-<random>`/`<appKeyId>.<secret>`：对外 `appKeyId` 可日志展示；请求解析 appKeyId 从快照 `appKeys` 取摘要（内存），计算 HMAC 常量时间比较（`crypto.timingSafeEqual`）；避免时序泄漏。请求日志只记录 appKeyId，不记录完整 secret。
- 状态：`ACTIVE` / `REVOKED` / `EXPIRED`；校验 client 状态（`ENABLED`）、`expires_at`、AppKey 状态/过期、client 到期时间；禁用/过期返回对应错误；记录 `last_used_at`/IP（异步节流更新）。
- 多 AppKey：一个网关多个 AppKey；默认标记；每个独立轮换/吊销；统计可按 AppKey 维度（nm_request_log.app_key_id）。
- 限制：Secret 不出现在 URL/query、日志/事件/监控标签/Trace；控制台页面只在创建/轮换瞬间展示一次；之后仅显示掩码 hint。管理 API 永不返回 Secret/哈希。
- AppKey 资源授权：网关 `nm_client.config_json.routeGrants` 控制可调用路由；`allow_model_list` 控制 `/v1/models`；客户端配额/限流规则独立于 Key 但可在后续扩展 key 级规则（数据模型预留）。

### 4.2 Provider 凭证与密钥管理

- 加密存储：Provider API Key/Secret 使用信封加密（AES-256-GCM；数据密钥由服务端主密钥/KMS/Comlino Security 密钥能力保护）；密文 + 版本号落 `nm_provider_credential.secret_cipher`；不在快照/缓存/日志放明文。
- 使用：Runtime `CredentialResolver` 按 `CredentialRef` 解密（短时内存使用，不进入 RequestContext/日志）；凭证选择按权重/优先级/健康；解密失败/Key 无效记录错误并标记凭证 invalid/告警，不泄露明文。
- 展示：控制台只显示 `secret_hint`/状态（已配置/待填/无效）；编辑/测试不会回显原 Key；写入即覆盖；导出配置不含密钥（`***`）。
- 轮换：编辑供应商凭证保存新值（版本 +1）；支持多凭证并存（权重/优先级）；备用凭证用于切换/容灾。
- 外部 URL 安全（SSRF）：Provider Base URL/备用地址/代理等由管理员配置但可能指向内网；解析后校验协议（https/http 可配置）、拒绝回环/链路本地/元数据地址/私网段（除非显式允许内网模式），重定向不自动跟随到未校验地址（或每跳校验）；DNS 重绑定防护（解析后固定 IP 连接/校验）；图标/模型拉取 URL 同样限制。

### 4.3 插件配置、设置与授权凭据安全

- 插件安装后初始化（`setup`）与授权（`auth`）通过插件中心/详情页完成：`secret` 字段只写入、不回显明文（仅显示已配置/掩码）；非敏感配置存 `nm_plugin_instance.config_json`，密钥/Token 加密存框架 SecretStore（或加密列），`nm_plugin_instance` 仅存引用/元数据（`auth_json` 不含明文 Token）。
- OAuth2 授权码流程必须使用一次性签名 `state`（绑定操作者/实例、过期校验）+ PKCE（S256）+ 固定回调路由白名单（防开放重定向）；state 摘要/nonce 与加密 PKCE verifier 临时存 `nm_plugin_instance.auth_json.pendingAuth`（TTL 10 分钟、每实例仅一个进行中流程、共享 DB 支持多实例；回调事务性消费后清除，过期由 `retention-cleanup` 清理）；设备码流程限制轮询频率/超时；Token 刷新/吊销/过期状态由宿主/受控服务处理，插件业务代码只拿到受控令牌句柄，不能读取明文刷新令牌。
- 授权/配置变更、授权失败、断开授权写框架审计；配置/密钥不进入日志、Trace、错误响应、监控标签；插件 UI/页面/插槽为 v2 规划（v1 不接受 `ui` 字段）；插件管理/工具调用受宿主固定资源码（`nexmux.console.plugin:view/manage`、`nexmux.console.tool:view/invoke`）控制，不能读取其他插件/宿主秘密。
- 插件安装来源（npm/git/tgz）需管理员权限；生产开启签名/lock 校验；私有 registry/git 凭据不落插件配置；插件配置 schema 校验失败/授权失败时保持 `ERROR/NEEDS_*` 状态并显示脱敏诊断，不静默启用。

## 5. 数据安全与隐私

### 5.1 敏感数据分级

| 级别 | 数据 | 处理 |
| --- | --- | --- |
| 绝密 | Provider API Key、AppKey Secret、登录密码、加密主密钥 | 加密/哈希存储；永不明文日志/响应/前端；仅创建/轮换一次性展示 |
| 敏感 | Prompt/Response 正文、用户邮箱/手机、审计变更前后内容 | 默认仅元数据留存（`METADATA_ONLY`）；完整保存需管理员确认并审计；页面按权限/脱敏展示；传输 TLS、敏感字段静态加密可选 |
| 内部 | 配置、路由/模型/网关信息、用量/成本 | 权限控制（资源码）；API 鉴权；审计写操作 |
| 公开 | 登录页品牌、公开模型列表（按网关 allowModelList） | 仅对外允许的模型别名，不暴露内部供应商/模型路径 |

- 日志/审计脱敏：统一 redact 清单 + 审计 before/after 敏感字段替换（`***`/hash）；Prompt/Response 页面按权限展示，默认脱敏显示（当前 Mock 已标注“敏感数据脱敏显示”）；详情访问记录审计（可选）。
- 保留与删除：`logContentPolicy`/`logRetentionDays` 控制摘要/日志生命周期，`detailLogRetentionDays`（最大归档清理天数）控制 Runtime 本地明细日志文件生命周期；本地明细由独立定时任务 `detail-log-cleanup` 到期物理删除，数据库 `nm_request_log` 仅保留来源记录、摘要、成本与聚合引用；审计按合规保留；导出/备份同样受控。
- 备份与恢复：数据库备份加密存储；恢复演练；密钥/凭证备份策略（KMS/secret manager）。
- 传输：生产全链路 TLS（客户端→网关、网关→上游、Console→DB）；内部服务 mTLS/网络策略可选；HSTS/CORS 仅允许管理台源。

### 5.2 前端与页面安全

- 页面 DSL 仅服务端下发，防 XSS（Pactor 渲染转义/禁止未授权 HTML 注入）；不在 URL/前端存储放密钥；AppKey Secret 仅在创建弹窗短暂显示内存。
- 输入校验：表单/查询参数以 Zod/JSON Schema 校验；防注入（ORM 参数化）、限制长度/大小/正则（ReDoS 防护：规则匹配使用限制长度与超时/安全正则）。
- CSRF/会话：管理 API 采用框架 CSRF 防护/Cookie 策略；敏感操作二次确认（确认弹窗/Popconfirm）。
- 依赖与供应链：锁定依赖版本（pnpm catalog/lockfile）、审计漏洞（可选 CI 检查）、扩展制品签名/lock 校验（生产 `verifyLock`、禁止 unsigned）。

## 6. 审计与合规

- 所有管理写操作/安全事件/配置发布/插件变更通过 Comlino Audit 记录（append-only 由框架保障）；Nexmux 只提交脱敏的 action/resource/before/after/context；审计查询/详情页面复用框架能力（见 07）。
- 登录成功/失败由 Comlino LoginAudit 记录；不因失败原因不同泄露用户存在性给未认证客户端（对外统一提示，审计详细）。
- 审计记录留存与访问：审计查看需 `audit:view`/相关资源码；导出（若实现）需权限与审计；合规策略（如完整保存日志的二次确认 + 风险提示写审计）。
- 时间与地理：时间统一 UTC 存储、按设置展示；记录 IP/User-Agent（按隐私策略脱敏/保留期限）。

## 7. 威胁模型与缓解

| 威胁 | 场景 | 缓解 |
| --- | --- | --- |
| 凭证泄露（Provider Key/AppKey） | 日志/错误/前端/配置导出泄露 | 加密/哈希存储、redact、前端仅一次展示/掩码、响应不返回、最小权限、轮换、审计监控 |
| 越权管理操作 | 无权限用户调用 API/访问页面 | 四层鉴权、默认拒绝、资源码、API/页面分别校验、权限矩阵测试、session 服务端校验 |
| 越权调用模型/路由 | AppKey 访问未授权/停用路由 | `nm_client.config_json.routeGrants`、`nm_route` 状态校验、AppKey/client 状态/过期、错误不泄露其他路由 |
| 配额/限流绕过 | 多 AppKey、并发绕过、伪造头 | 按 client（聚合所有 AppKey）与规则维度限流、共享存储（多实例）、幂等与计数一致性 |
| 上游 SSRF/恶意 URL | 自定义 Base URL/备用地址/图标拉取 | 协议/内网地址/重定向/DNS 校验，出站网络策略与 allowlist（生产可选） |
| 提示/响应数据泄露 | 完整日志被越权查看/导出/日志平台暴露 | 默认仅元数据、完整保存需确认审计、字段级权限/脱敏、日志平台访问控制与加密 |
| 时序/枚举 | AppKey/Key 校验时间差、错误差异 | HMAC + 常量时间比较、统一错误文案、限速 |
| 注入/DoS | 超大 body、超长消息、正则 ReDoS、慢流 | 体积/长度限制、正则约束与超时、并发/限流/队列、超时断开、心跳/空闲清理 |
| 插件滥用 | 插件读取密钥/篡改计费/拖慢请求 | 受信插件审核/签名、`config/plugins.lock.yaml` 摘要/targets 校验、hook 超时/熔断/只读契约、Observer 异步有界、pricing 只决定单价、日志审计；不接受不可信远程动态加载；插件代码不热替换 |
| 配置漂移/未授权修改 | 绕过审批改配置 | 框架审计 + 资源权限；快照以 `snapshotHash` 校验/诊断漂移；变更可追溯、按业务版本回滚 |
| 供应链 | 恶意依赖/扩展制品 | lockfile/依赖审计、扩展签名/lock digest 校验、生产禁止 unsigned、最小依赖 |

## 8. 阶段落地

| 阶段 | 安全与权限落地 |
| --- | --- |
| 第一阶段（当前） | Mock 登录/公开访问；页面/端点多为 `public`；用户/角色/日志页面使用 mock 数据（目标替换为 Comlino 框架能力）；AppKey 仅展示/Mock；无真实加密 |
| 第二阶段 | 接入 Comlino Admin Identity/IAM/Audit/LoginAudit：真实登录/会话/用户角色/权限/登录日志/审计使用框架能力（不建自有表/接口）；Nexmux 页面/端点从 public 迁为 resource；资源码补齐并做权限矩阵测试；Provider 凭证/AppKey 哈希/加密落库 |
| 第三阶段 | 权限细化（字段/敏感数据）、CSRF/加密/脱敏/保留策略、SSRF 防护、密码/会话安全策略、审计详情 diff/脱敏、导出权限；安全测试与渗透自测用例 |

### 8.1 阶段 3D-1 安全加固落地说明

- **SSRF 防护**：`nm-core/shared/security/ssrf-guard.ts` 提供 `assertSafeOutboundUrl` / `privateOutboundAllowed`：
  - 仅允许 `http/https`（可配置禁止 http），拒绝 URL 内嵌凭据；拒绝 metadata（`169.254.169.254`、`metadata.google.internal`、`metadata`、`instance-data` 等）、链路本地、回环、私网 RFC1918、CGNAT、IPv6 回环/ULA/链路本地/组播及 IPv4-mapped 私网地址；`allowPrivate=true`（env `NEXMUX_ALLOW_PRIVATE_OUTBOUND_URLS=true` 或 `NEXMUX_ALLOW_PRIVATE_PROVIDER_URLS=true`）可为 Ollama/内网部署放开私网/回环，但 metadata/链路本地始终拒绝。
  - Provider `baseUrl` 创建/更新（`ProviderLifecycleService.normalizeBaseUrl`，拒绝时返回 `NEXMUX_PROVIDER.INVALID_URL`）、`quickTestProvider`/`discoverProviderModels`/`fetchProviderIcon`、Gateway 上游请求 `buildTargetSnapshot`（纵深防御）、告警 Webhook 通道投递前、插件外连 `PluginContext.fetch` 全部经过同一校验。
  - 插件外连白名单：`PluginHost` 支持 `outboundAllowlist` 或 env `NEXMUX_PLUGIN_OUTBOUND_ALLOWLIST`（逗号分隔，支持 `host`、`.domain`、`*.domain`、`*`）；官方 `web-search`/`privacy-search`/`mcp-connector` 全部改用 `context.fetch`；未命中白名单抛出 `PLUGIN_OUTBOUND_DENIED`，私有/元数据地址在联网前即被拦截。
- **审计 before/after diff 脱敏**：`nm-console/shared/audit-diff.ts` 提供 `redactForAudit` / `diffForAudit` / `recordAuditDiff`；递归对 token/secret/password/apiKey/authorization/cookie/credential/privateKey/session 等键替换 `[REDACTED]`、邮箱/手机号掩码、内联 `Bearer`/`sk-` 片段脱敏，仅记录发生变化的顶层字段；Provider 创建/更新接入 `recordAuditDiff`（`nexmux.provider.create|update`，detail `{ diff, redacted: true }`），不落任何明文密钥。
- **字段级权限与导出权限**：`nm-console/shared/field-policy.ts` 依据 `AuthorizationContext.fields` 对字段执行 `read|mask|omit`；新增固定资源码 `nexmux.console.ops:export`（operator 默认授权、viewer 不授权），导出端点 `/api/d/call-logs-export` 仅导出脱敏标量列、限制 31 天/5000 行、CSV 公式注入防护、写框架审计；导出服务按字段策略删列/掩码（如 `callLog.cost=omit`、`callLog.model=mask`）。
- **密钥轮换策略**：Provider 凭证支持多密钥并存/覆盖轮换（`lastSecretRotatedAt` 记录）、AppKey 通过网关详情创建/轮换/吊销（旧密钥立即失效）、插件 API Key 通过 `POST /api/d/plugins/:id/api-key/rotate` 轮换、OAuth Token 通过 refresh/revoke 管理；建议运营周期（AppKey ≤90 天、Provider Key ≤90 天、插件 Token 随过期刷新）并配合审计/监控；所有密钥仅加密存储、仅末位掩码展示，响应/日志不返回明文。
- **测试**：`ssrf-guard.test.ts`（公网放行、回环/私网/元数据/IPv6/凭据拒绝、显式内网开关）、`outbound.test.ts`（插件白名单/私有地址拦截且不发请求）、`alert-notify.test.ts` SSRF webhook 拒绝、`security.test.ts`（Provider/图标 SSRF、审计 diff 脱敏与 Provider 集成、导出脱敏/字段策略/CSV 注入/范围限制）、app 权限矩阵测试（viewer 导出 403、operator 200、角色资源校验）。
| 第四阶段 | 插件安全审核/签名、hook 权限边界、插件配置 secrets 引用、插件审计；供应链检查 |
| 第五阶段 | 生产密钥管理/KMS、mTLS/网络策略、合规审计报表、渗透测试与安全运营；多租户安全评估（如需） |

## 9. 关联文档

- [整体架构](./01-overall-architecture.md) · [数据模型](./02-data-model-and-entity-design.md) · [接口设计](./04-api-and-interface-design.md) · [扩展与插件](./05-extension-and-plugin-system.md)
- [日志与审计](./07-logging-and-audit.md) · [模型调用技术方案](./09-model-invocation-design.md) · [熔断限流](./11-circuit-breaker-and-rate-limiting.md) · [开发规范](./12-development-standards.md)
