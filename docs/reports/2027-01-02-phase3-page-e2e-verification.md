# Nexmux 页面端端到端验证报告（ego-browser，2027-01-02）

| 项 | 内容 |
| --- | --- |
| 验证范围 | 全部页面路由（34 个业务页面 + 框架登录/改密/个人资料/用户/角色/登录审计/操作审计等），对照 `docs/product-features.md`、`docs/functional-supplement-design.md`、`docs/tech-design/*` 与页面契约 |
| 环境 | 本地 Console dev `http://127.0.0.1:8082`（SQLite `data/console.db`）、Gateway dev `http://127.0.0.1:8083`、本地 Mock 上游 `http://127.0.0.1:9099/v1`（JSON/SSE/模型列表/embeddings） |
| 工具 | `ego-browser`（CLI `nodejs` 脚本，真实 Chromium 页面交互；管理员与新建只读用户两套会话） |
| 结果 | 页面可加载性、导航与主要只读/查询流程通过；**发现 4 个 P0 缺陷与 4 个 P1 缺陷/缺口**，部分写操作依赖临时 `comlino_csrf` Cookie 别名才能完成验证（见下） |

> 说明：验证过程中发现 P0-1（扩展组件 CSRF Cookie 名不匹配）后，为继续验证其余组件业务逻辑，在浏览器中临时设置了 `comlino_csrf=<nexmux_admin_csrf 相同值>`；真实用户未设置该别名时，相关写操作会直接 403。P0-1~P0-4 属于真实流程失败，不能因后续“设置别名后通过”而忽略。

## 1. 页面验收矩阵

### 1.1 认证与框架页面

| 页面 / 路径 | 验证内容 | 结果 |
| --- | --- | --- |
| `/login` | 错误口令提示“用户名或密码错误”；正确口令登录进入 `/console`；新用户首次登录强制跳 `/change-password` | PASS |
| `/change-password` | 新建只读用户首次登录强制改密；校验当前密码/新密码/确认密码，改密后跳 `/login`，新口令重新登录成功 | PASS |
| `/console/profile` | 展示账号资料、密码状态；点击「修改密码」展开当前/新/确认密码内联表单 | PASS（内联形式） |
| `/console/users` | 列表、刷新、新建用户（`e2e_viewer` 只读角色创建成功并提示首次改密）、详情抽屉、重置密码弹窗、停用确认（状态变为“已停用”） | PASS；次要：停用后行操作仍只有「停用」，无重新启用入口 |
| `/console/roles` | 角色列表、名称/状态查询（搜索“只读”返回 viewer） | 部分 FAIL：列表「详情」链接跳到 `/iam/detail?roleId=...` 显示“页面不存在” |
| `/console/roles/detail` | 直接访问 `/console/roles/detail?roleId=rol_...` 可展示基本信息/权限设置/成员列表 Tab | PASS（仅链接跳转错误） |
| `/console/login-logs` | 列表加载；选择“失败”并点击「查询」仅返回失败登录记录 | PASS |
| `/console/audit` | 操作审计列表加载；`导出最近 200 条` 链接指向 `/api/audit/operations/export`，页面 fetch 返回 200 `text/csv` 且含表头与记录 | PASS |
| `/console/appearance-settings` | 外观 Tab（颜色模式/主题/密度/字体）与导航 Tab（导航形态/布局/结构）切换；选择深色保存后 `GET /api/d/appearance-settings` 持久化为 `dark` | PASS（验证后已恢复默认值） |
| `/console/service-settings` | 13 项设置渲染；修改“平台显示名称”为 `Nexmux E2E` 保存生效，再恢复 `Nexmux Model Console` | PASS |
| 账户菜单 / 退出登录 | 点击右上角账户菜单显示个人资料/切换语言/主题/退出登录 | **FAIL**：点击「退出登录」仅跳转 `/login`，未调用登出接口/清理会话；再访问 `/console/providers` 仍以 admin 自动登录，`/api/d/providers` 返回 200 |
| 匿名访问（清除本站 Cookie 后） | 访问 `/console/providers` 重定向 `/login`；`/api/d/providers` 返回 401 `AUTH.UNAUTHENTICATED` | PASS |
| 404 页面 | 访问 `/console/not-a-real-page` 显示“页面不存在” | PASS |

### 1.2 供应商与模型

| 页面 / 路径 | 验证内容 | 结果 |
| --- | --- | --- |
| `/console/providers` | 关键词搜索/空态/恢复；「添加供应商」弹窗（进入供应商库/自定义接入入口）；卡片展示 | PASS |
| `/console/providers/catalog` | 97 个模板、分类筛选（云平台 44→41 after keyword）、搜索“OpenAI”过滤、进入接入页 | PASS |
| `/console/providers/connect/dashscope` | 展示预置信息、API Key 必填校验（空提交提示“请输入 API Key”）；页面文案写明模型目录为 `mock` | PASS（但非真实上游接入验证，见 D-07） |
| `/console/providers/new` | 填入名称/Base URL/API Key/图标后：协议检查、获取模型列表、自验证、保存并接入 → 创建 `e2e-mock-relay` 成功 | **FAIL（真实流程）**：未设置 CSRF 别名时全部接口 403“无权执行该操作”；设置别名后可创建，但“协议检查/获取模型列表/自验证通过（268ms）”未请求上游，为启发式假数据（D-07） |
| `/console/providers/:code` | 基本信息/连接与凭证/模型设置/路由与容错/限额与费用/连接与请求头/模型列表 Tab；启用/停用切换；更多菜单；模型列表“重新获取模型列表”提示成功 | 部分 PASS：Tab/启停/菜单正常；**模型拉取未请求上游 `/models`**，仍返回 `llama3.3/qwen2.5-coder`（D-07）；模型目录组件写操作受 D-01 影响 |
| `/console/providers/:code/edit` | 修改名称保存后返回详情并生效 | PASS（Pactor 页面动作） |
| `/console/providers/:code/chat` | 模型测试页选择 `mock-model`/`llama3.3` 发送测试消息 | **FAIL**：返回 404“模型 `prv_...:mock-model` 不存在”（D-02） |
| `/console/models` | 模型列表（聚合模型）、类型/厂商筛选、卡片点击进入详情 | PASS |
| `/console/models/new` | 新建模型 `e2e-mock-relay~e2e-ui-model` 成功并返回列表 | PASS |
| `/console/models/:code` | 基本信息/默认参数/定价/提供商/路由引用 Tab；模型调用测试弹窗发送测试 → Mock 上游真实收到 `/v1/chat/completions`，返回“调用测试成功” | PASS |
| `/console/models/:code/edit` | 编辑描述保存成功、删除模型成功并返回列表（3 条恢复） | PASS；次要：模型详情的“描述”优先显示供应商描述，编辑后的模型描述未显示 |

### 1.3 路由与网关

| 页面 / 路径 | 验证内容 | 结果 |
| --- | --- | --- |
| `/console/routes` | 搜索/空态/恢复；模板菜单（通用对话/多模型容灾/成本优先/代码助手/多模态识别/低延迟问答）；从模板打开新建页并预填；智能创建自然语言生成草稿路由 `coding-route` 并进入编辑页 | PASS（智能创建正常）；**状态切换 FAIL**：卡片启停/发布确认后请求错误接口且缺少 `code`，返回 `nexmux.route.notFound`（D-03） |
| `/console/routes/new` | 填名称/对外 ID、选择模型并添加成员、成员测试、保存并启用 → 创建 `e2e-route-test` 并进入详情 | PASS（需 D-01 别名 Cookie；成员测试/保存走组件动作） |
| `/console/routes/:code` | 详情展示基础信息/成员/规则/策略/调度/上下文/会话推理/内容处理 | PASS |
| `/console/routes/:code/edit` | 修改备注保存草稿后详情显示新备注 | PASS（需 D-01 别名 Cookie） |
| `/console/gateways` | 列表、搜索“E2E”、模板下拉；“另存为模板”创建 `E2E Demo Template` 成功，模板列表显示“1 条路由”；从模板创建预填 | 部分 FAIL：从模板进入新建页显示“已应用模板”，但**路由授权/配额/限流未预填**（D-06）；模板删除正常 |
| `/console/gateways/new` | 填写名称/标识、选择协议、添加 General 路由授权、保存并启用，弹出一次性 AppKey Secret 弹窗，创建成功 | PASS（需 D-01 别名 Cookie） |
| `/console/gateways/:code` | 接入弹窗（协议切换/Base URL/密钥/模型/curl·Python·Node 示例）；新建 AppKey + 一次性 Secret + 轮换；添加配额规则 `e2e-quota` 与限流规则 `e2e-rpm`；停用/启用网关切换；编辑名称保存；删除网关成功 | PASS（AppKey/模板组件需 D-01 别名 Cookie）；缺少 AppKey 删除/吊销入口（D-08） |
| `/console/gateways/:code/chat` | 选择授权路由与 AppKey，发送预设消息，Mock 上游流式返回 `gateway contract ok`、Token 6/3、延迟与 meta | PASS（流式请求走 `csrfFetch`，需 D-01 别名 Cookie） |

### 1.4 观测与运营

| 页面 / 路径 | 验证内容 | 结果 |
| --- | --- | --- |
| `/console`（概览） | 加载指标/趋势/模型·供应商·网关榜单；切换“昨日”日期范围更新指标；切换“Token”指标更新摘要；刷新提示“看板数据已刷新”；跳转模型用量 | PASS |
| `/console/route-monitor` | 通过 Mock 上游发送 3 次真实网关请求后，实时看板显示 1 条活跃路由、3 RPM、100% 成功率、P50/P95/P99；流水列表 3 条；“查看规则”抽屉显示规则、适用范围、成员权重；“今天”Tab 显示历史记录 | PASS |
| `/console/call-logs` | 加载 32 条日志；路由筛选 General → 29 条；打开详情抽屉查看概览/消息内容/用量与计费/成本明细/网关用量/路由追踪/错误 Tab | PASS；**页面无调用日志导出按钮**（后端 `/api/d/call-logs-export` 已存在，页面缺口 D-09） |
| `/console/call-logs/:id` | 直接访问详情页、复制请求 ID、Tab 展示 | PASS |
| `/console/model-usage` | 周期切换、Token/成本指标、查看明细跳转 `/console/call-logs?model=...` | PASS |
| `/console/provider-usage` | 周期/指标切换、查看明细跳转 `/console/call-logs?provider=...` | PASS |
| `/console/client-usage` | 周期/指标切换、查看明细跳转 `/console/call-logs?gateway=...` | PASS |
| `/console/session-usage` | 网关/模型/供应商/路由筛选器、指标切换、刷新、空态展示 | PASS（无 session 数据时为 0，空态正常） |
| `/console/provider-availability` | 指标/供应商维度/错误明细加载；“查看全部错误日志”跳转 `/console/call-logs?status=error` 并过滤为错误记录 | PASS |
| `/console/costs` | 默认今日 3 条记录、模型/供应商/别名筛选器、成本列展示 | PASS |
| `/console/costs/:id` | 成本明细详情展示证据链与用量拆分 | PASS |
| 路由监控暂停/恢复 | 点击“暂停刷新”后按钮文案变化；未命中“恢复刷新”文案已记录为次要 UI 观察项 | PASS（暂停动作已触发） |

### 1.5 系统与插件

| 页面 / 路径 | 验证内容 | 结果 |
| --- | --- | --- |
| `/console/plugins` | 6 个插件、6 个可用、5 工具/3 技能；lock 校验一致（6 条目）；工具/Prompt 技能目录列出 8 项；停用 `web-search` 后工具减少、状态 DISABLED，重新启用恢复 ENABLED 且目录恢复；诊断入口可跳转 | 部分 PASS：设置别名 Cookie 后启停正常；未设置别名 Cookie 时停用接口 403（D-01）。页面 **没有安装/升级/卸载/重载、配置表单、API Key/OAuth 授权、刷新/吊销/轮换、工具调用/Prompt 渲染入口**（D-08） |
| `/console/plugins/web-search` | 诊断页显示版本、digest、Lock 校验、错误、能力/Hook/实例状态（脱敏），刷新诊断正常 | PASS；无配置/授权操作入口（同 D-08） |
| 待补页面 | 告警规则/事件/手动评估、成本对账、Price Book 版本管理、调用日志导出、Provider 适配器诊断均只有后端 API/引擎，未在页面导航中出现 | **缺口**（D-09；对应 `TODO.md`） |

## 2. 缺陷清单

| 编号 | 严重度 | 缺陷 / 复现 | 期望 | 根因定位 |
| --- | --- | --- | --- | --- |
| D-01 | P0 | 扩展组件写操作在真实浏览器直接 403 `AUTH.FORBIDDEN`：打开 `/console/providers/new`，点「协议检查」或「保存并接入」提示“无权执行该操作”；插件启停、路由编辑/成员测试、网关新建/编辑/AppKey 操作、网关/Provider 对话流式请求等 `csrfFetch` 调用同样受影响 | 浏览器写请求自动携带 `x-comlino-csrf` 并成功 | `packages/nm-console/src/client/shared/http.ts` 使用 `@comlino/ui-modules` 的 `readCsrfToken()`，扩展 bundle 内独立副本默认读取 `comlino_csrf`；Console 配置的 Cookie 名为 `nexmux_admin_csrf`（服务端校验 403）。Host 页面经 `apps/console/src/web/host/main.tsx` + `http-adapter.ts` 调用 `loadRuntimeCookieNames()` 才正常；扩展 bundle 未加载/同步该配置 |
| D-02 | P0 | 供应商详情「模型测试」发送消息必失败：`/console/providers/local-mock/chat` 或 `e2e-mock-relay/chat` 返回 HTTP 404 `【调用失败 404】模型 prv_...:mock-model 不存在`（即使 CSRF 别名 Cookie 已设置） | 选择供应商模型后通过真实 Mock 上游返回流式回复 | `provider-chat.tsx` 将模型选项 `value` 设为 `e.code`（形如 `prv_<providerId>:<upstreamModelId>`）；`DebugService.resolveModel()` 只匹配 `upstreamModelId`、`providerCode~upstreamModelId`、`providerModelId`、`modelFamily`，未识别 `providerId:upstream` 格式 |
| D-03 | P0 | 路由列表卡片启停/发布失败：`/console/routes` 点击 `E2E Route` 的启停图标 → 确认「确认停用」→ 页面提示 `nexmux.route.notFound`，卡片仍为启用；服务端日志请求是 `POST /api/d/ops/route-enable` 且未带 `code` | 点击停用请求 `route-disable?code=<code>`，状态更新为停用；草稿发布请求 `route-publish` | `packages/nm-console/src/pages/route/route-list.yaml` 的确认动作位于 modal overlay 内，URL 表达式依赖 `parent.row.status/code`；确认时上下文丢失导致条件走默认 `route-enable` 且 `code` 为空。直接调 `POST /api/d/ops/route-disable?code=e2e-route-test` 返回 200 正常 |
| D-04 | P0 | 退出登录不生效：账户菜单 →「退出登录」后 URL 到 `/login`，但再访问 `/console/providers` 仍是已登录 admin，`/api/d/providers` 返回 200；只有清除 origin Cookie 后才真正匿名（重定向 `/login`、API 401） | 点击退出登录调用登出接口、撤销会话并清除 Cookie | `apps/console/src/web/host/navigation-shell.tsx` 的 `onSignOut={() => navigateTo('/login')}` 只做前端跳转，无 `fetch('/api/auth/logout')` 或 Cookie/会话清理；且应用未接入登出端点 |
| D-05 | P1 | 角色管理「详情」链接 404：`/console/roles` 点击 viewer 行「详情」跳转 `/iam/detail?roleId=rol_...` 显示“页面不存在”；手动访问 `/console/roles/detail?roleId=...` 正常显示角色详情 | 跳转 `/console/roles/detail?roleId=...` 并保持模块 basePath | 框架角色页生成的详情链接未带 `/console` 前缀（或 sitemap 隐藏路由与实际链接不一致）；需修正链接生成或应用 sitemap/pageId 路由映射 |
| D-06 | P1 | 网关模板应用未预填：在 `/console/gateways/demo-gw`「另存为模板」保存 `E2E Demo Template`（模板菜单显示 `1 条路由`），从该模板进入 `/console/gateways/new?template=...` 只显示“已应用模板”，但路由授权表为空、无配额/限流预填 | 套用模板后应预填对外协议、授权路由、配额规则与限流规则（与模板来源一致） | 模板保存/读取仅返回摘要或 `clientTemplate.prepare` 未把模板明细写入 `state.record.authRoutes/quotas/rateLimits`；需检查 `clientTemplate.prepare` 动作/模板 DTO |
| D-07 | P1 | 供应商快捷接入与目录同步为假验证：`/console/providers/new`「协议检查/获取模型列表/自验证」未请求 Mock 上游，仍返回 `llama3.3 / qwen2.5-coder` 和固定 268ms“自验证通过”；`/console/providers/e2e-mock-relay`「重新获取模型列表」提示成功但 Mock `/v1/models` 无请求；模板接入页明确提示模型目录为 `mock` | 协议探测/模型发现/API Key 与模型自验证/连接测试应真实请求上游（遵循 SSRF 策略、超时、错误映射），失败时明确提示 | `packages/nm-console/src/server/provider/service/provider-probe.ts` 使用按 host 返回固定目录与固定延迟；`provider-catalog.service.ts` `pull()` 调用 `catalogForUrl()` 而非上游 `/models`，`testConnection()`/`testModels()`/`checkModel()` 也基于 `keyStatus` 返回固定 240/286ms；产品要求“获取模型列表/自验证/连接测试”未被真实实现 |
| D-08 | P1 | 插件中心与网关 AppKey 管理入口缺口：插件中心仅有列表/启停/刷新/诊断/工具技能展示（页面 `input` 数为 0），无 `install/upgrade/uninstall/reload`、setup 配置表单、API Key/OAuth 授权/刷新/吊销/轮换、工具 invoke/Prompt render；网关详情 AppKey 只能新建/轮换，没有删除/吊销按钮 | 按设计文档在插件中心提供完整生命周期与配置/授权操作（后端 API 已具备），网关 AppKey 支持删除/吊销 | `packages/nm-console/src/client/shared/components/plugin-center.tsx` 仅实现列表/启停/诊断；`gateway-app-keys.tsx` 仅实现 create/rotate；对应后端端点与权限已存在，属于页面功能未跟上 |
| D-09 | P1 | 页面缺失的后端功能入口：告警管理（规则/事件/评估）、成本对账、Price Book 版本管理、调用日志导出、Provider 适配器诊断均无导航页或页面动作 | 视产品优先级补充页面/操作入口；调用日志导出至少提供受 `ops:export` 控制的按钮 | 后端端点/引擎已完成但无对应页面 YAML/客户端组件，详见 `TODO.md` |

## 3. 已通过的关键端到端链路

- 登录失败/成功、强制改密、重新登录、只读用户越权写 API 403（`e2e_viewer` 用户会话验证）。
- 管理端创建用户、详情、重置密码弹窗、停用；角色查询；登录日志失败筛选；审计 CSV 导出（真实 HTTP 200 `text/csv`）。
- 通过 Console 入口真实转发 Mock 上游：模型调用测试、网关对话 SSE（`gateway contract ok` + usage + `[DONE]`）、路由监控实时流水与历史。
- 供应商/模型/路由/网关配置读取、Pactor 页面表单保存、网关配额/限流规则新增、AppKey 新建与轮换、网关/模板删除、模型新建/编辑/删除。
- 服务设置修改与恢复、外观设置保存与恢复、页面刷新/周期/指标切换、调用日志筛选与详情抽屉、统计页下钻。
- 真实匿名访问：站点 Cookie 清除后受保护页面重定向 `/login`、受保护 API 返回 401。

## 4. 验证结论

- **只读/查询/导航/页面契约**：34 个业务页面及框架页面加载正常，无 404/403 误跳（角色详情链接除外），无错误边界，契约与权限声明齐全。
- **真实用户端到端写流程**：受 **D-01 CSRF Cookie 名不匹配** 阻断，多数扩展组件写操作在真实浏览器不可用；即使绕过 D-01，仍存在 **D-02 供应商模型测试 404**、**D-03 路由列表状态切换失败**、**D-04 退出登录无效** 等阻断缺陷。
- **设计符合性**：**不能判定为全部符合设计要求**。核心 CRUD/观测/网关/鉴权主流程可用，但插件生命周期 UI、真实供应商探测/模型发现、路由状态管理、角色详情路由、退出登录、模板预填尚未达到设计文档要求。
- 建议修复顺序：D-01（阻断面最大）→ D-02/D-03/D-04（核心流程）→ D-05/D-06 → D-07（真实上游接入）→ D-08/D-09。

## 5. 验证后环境清理

- 恢复 `nexmux.service.displayName` 为 `Nexmux Model Console`、`nexmux.appearance` 为初始 `system/default` 配置。
- 清理本次创建的临时供应商 `e2e-mock-relay`、临时路由 `e2e-route-test`/`coding-route`、临时网关 `e2e-gateway`、临时模板、`e2e-key` AppKey 与临时用户 `e2e_viewer`；测试服务进程已停止。
- 本次仅执行验证，未修改生产代码；缺陷修复需另行确认后实施并复验。
