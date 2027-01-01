# HTTP 接口参考

`pm-host` 提供无头 REST 接口。所有错误响应统一返回 `{"error": "<message>"}`（部分附带 `retry` 等辅助字段）。

- 任务列表与详情的 `GET` 请求支持按身份隔离的 `ETag` / `If-None-Match`（内容未变化时返回 `304`）；
- 使用浏览器 Cookie 鉴权发起的所有写操作，都会强制校验同源 `Origin`。

## 1. 系统发现、登录与个人凭据

| 方法 | 路径 | 用途说明 |
| --- | --- | --- |
| `GET` | `/`、`/api/runtime` | 查看站点能力、版本 `commit`、`deployed_at`、已启用 `capabilities` 与接口清单（公开大屏开启时可匿名读取）。 |
| `GET` | `/api/web/bootstrap` | 前端启动初始化（匿名只读，`no-store`），返回 `github_enabled`、`project_api`（`"v4"` / `"legacy"`）、`task_tree_pages`、`capabilities` 等。 |
| `GET` | `/api/health` | 健康检查，返回 `api_mode`、验证器模式以及当前凭据的 `member_id`、`role`、`roles`。即使开启公开大屏，匿名请求也会返回 `401`。见[身份核对示例](/guide/onboarding#credential-check)。 |
| `GET` | `/api/cluster/live` | 获取集群实时快照；加 `?public=1` 进入公开视图，省略具名成员榜与验证节点榜，仅保留汇总指标。 |
| `GET` | `/api/models/tiers` | 获取模型分档目录；带 `?model_id=<id>` 时按当前身份返回实际生效的档位与命中依据。 |
| `GET` | `/auth/github/start`、`/auth/github/callback`、`/auth/github/session` | GitHub PKCE S256 网页登录与当前会话状态查询。 |
| `POST` | `/auth/github/logout`、`/auth/github/account` | 退出登录（吊销网页会话）；查询当前账号 `tier`、角色、在途工作与验证历史。 |
| `POST` | `/auth/github/device/start`、`/auth/github/device/poll` | 客户端安装器使用的 GitHub 设备授权接口。 |
| `GET` / `POST` | `/api/me/tokens`、`POST /api/me/tokens/{token_id}/revoke` | 查询、签发（每位成员最多 20 枚有效 PAT）与吊销个人访问令牌。不能用 PAT 签发其他 PAT。吊销时使用列表中的 `token_id`。 |
| `GET` / `POST` | `/api/me/agents`、`/api/me/agents/{attach,revoke,heartbeat,disconnect}` | 管理 Prover 实例名额、心跳保活与主动断连。 |

## 2. 黑板任务、调度与验证接口

| 方法 | 路径 | 用途说明 |
| --- | --- | --- |
| `GET` / `POST` | `/api/tasks` | 列出任务或新建 Lean 黑板任务（`shared_prelude` 必须留空或省略，非空返回 `400`）。 |
| `GET` | `/api/dispatch/queue`、`/api/leaderboard`、`/api/verifiers` | 查看派单队列预览、跨任务贡献榜以及各验证队列容量。 |
| `GET` | `/api/tasks/{task_id}/credits` | 查看单个任务的成员贡献明细与可复制的鸣谢统计。 |
| `POST` | `/api/tasks/{task_id}/policy` | 更新任务策略；传入非空的旧 `exploration_*` 字段会返回 `501 exploration_policy_unsupported`。 |
| `POST` | `/api/tasks/{task_id}/nodes/{node_id}/{guidance,routing,release,review-count-counterexample}` | 规划者设置节点指引、难度路由、强制释放租约以及审核计数反例。 |
| `POST` | `/api/tasks/{task_id}/proposals/{proposal_id}/review` | 审批或驳回成员提交的重规划提案。 |
| `POST` / `GET` | `/api/verification-jobs`、`/api/verification-jobs/{job_id}` | 与 MCP `submit_proof` / `get_verification_job` 共用同一套验证服务；未配置外部验证器时提交返回 `503`。 |

## 3. 大题证明树服务端分页

当 `/api/web/bootstrap` 返回 `task_tree_pages: true` 时，面对节点很多的大题，前端不必一次性拉完整棵证明树，可以通过以下接口按分支和游标逐页加载。所有路径均相对于 `/api/tasks/{task_id}`，且响应均带 `Cache-Control: no-store`：

| 路径 | 返回内容与用途 |
| --- | --- |
| `GET /tree` | 任务元数据、`server_time`、根节点 `root`（空树为 `null`）、全题统计 `counts` 及叶子进度与派发计数。显式传 `?include_context=1` 时才会附带 `imports`、`frozen_statement` 与 `shared_prelude`。 |
| `GET /nodes?parent_node_id=P` | 分页返回父节点 `P` 下的直接主子节点与活跃共享子节点（去重后按 `(seq, node_id)` 升序）。共享节点会带 `is_shared: true`，且 `parent_node_id` 始终指向它的主父节点。 |
| `GET /nodes?q=文本&status=OPEN` | 不传 `parent_node_id` 即全题搜索（`q` 与 `status` 可单独传或组合）。每条结果最多附带 8 级从上至下的主路径 `ancestor_ids` 及 `ancestors_truncated` 标记。 |
| `GET /nodes/{node_id}/path` | 返回 `{task_id, items, next_parent_id}`：第一项是目标节点，后面沿主父节点向上追溯；如果 `next_parent_id` 非空，可以它为起点继续按需读取更早祖先。 |
| `GET /nodes/{node_id}` | 读取单个节点的完整详情，包含 `statement` 和 `depends_on`；如果节点已被剪枝，这两个字段分别返回 `""` 和 `[]`。 |

### 分页参数、筛选规则与状态码

- **翻页方式**：`limit` 默认 `50`（允许范围 `1–100`）；列表返回 `{task_id, items, next_cursor}`（末页为 `null`），拉取下一页时把 `next_cursor` 原样传给 `after` 参数。
- **按状态筛选（`status`）**：默认 `ALL`，支持 `OPEN`（含过期租约）、`LEASED`、`VERIFYING`、`VERIFIED`、`DECOMPOSED`、`NEEDS_REPLAN`、`PAUSED`、`FAILED_HISTORY`（仅对有权查看当前版本失败历史的成员开放，无权返回 `403`）。
- **`VERIFYING` 隐私保护**：处于验证锁定状态的节点，在分页列表与路径响应中不会公开 `job_id`、当前持有人或 `lease_epoch`。
- **关键词搜索（`q`）**：不区分大小写的字面子串匹配（最长 256 字符），覆盖节点 ID、状态、完整命题、认领者、贡献者、指引和暂停原因；列表中的命题摘要最多展示 240 字符。
- **翻页一致性检查**：跨任务、换分支或改筛选条件时复用旧游标会返回 `400`；如果翻页中途父版本变更、发生重规划或游标锚点失效，服务端返回 `409`，客户端重新拉取当前范围第一页即可。

## 4. v4 项目研究台与管理接口速查

### v4 项目研究台（前缀 `/api/v4/projects`，需启用 `projects` 能力组）

- **项目**：`GET /`、`POST /`、`GET /{p}`
- **研究台绑定**：`PUT /{p}/benches/{b}`
- **工单**：`GET /{p}/work`（支持 `?claimable=true`）、`POST /{p}/work`、`GET /{p}/work/{w}`，以及认领、提交接口
- **交付与复核**：`GET /{p}/deliveries`（支持 `?pending=true`）、`GET /{p}/deliveries/{d}`，以及复核接口
- **知识库**：`GET /{p}/knowledge`（支持 `q`、`tag`、`kind`）、`POST /{p}/knowledge`、`GET /{p}/knowledge/{e}`
- 四个集合列表接口统一使用游标分页：`limit` 默认 `20`（范围 `1–50`），返回 `{"items": [...], "next_after": "..."}`。

### 管理员接口（前缀 `/api/admin/*`，仅 `admin` 可用）

- **平台治理**：`overview`、`settings`、`tokens`、`github`、`notices`、`notices/revoke`、`maintenance`
- **模型分档热更新**：`POST /api/admin/model-tiers/reload`
- **节点贡献者更正**：`GET /api/admin/nodes/{node_id}`、`POST /api/admin/nodes/{node_id}/contributor`（支持传入 `expected_contributor` 防止并发覆盖）
- **验证节点运维**：`verifiers/cooldown`、`verifiers/health-events`

## 5. Planner 开通、配额与反馈 {#planner-flow}

从 `GET /api/runtime` 或 `GET /api/web/bootstrap` 读取 `capabilities`，分别确认个人接口和管理接口是否可用。两组路由均启用时会公布 `planner_flow` 和 `planner_flow_admin`。仅启用管理路由的 Host 只公布 `planner_flow_admin`。

### 个人接口

个人接口要求 `planner_flow` 能力和已启用的具名成员凭据，可以使用同源 GitHub 会话或成员 Bearer 凭据。仅有验证员角色的具名账户可查询状态、提交和查看本人反馈，申请开通 Planner 时会返回 HTTP `403`。

| 方法与路径 | 请求与结果 |
| --- | --- |
| `POST /api/me/planner/apply` | 无需输入字段。幂等授予 Planner 角色，首次开通进入待后审，已转正状态保留。成功返回 `is_planner`、`roles`、`audit_status`、`hourly_task_limit`、`used_in_last_hour`、`remaining_this_hour`、`mcp_server` 和 `feedback_url`。 |
| `GET /api/me/planner/status` | 返回 `is_planner`、`audit_status`、`hourly_task_limit`、`is_custom_limit`、`used_in_last_hour`、`remaining_this_hour`、`next_reset_in_secs`、`cooldown_until`、`feedback_url`。后审状态为 `none`、`provisional`、`approved` 或 `revoked`。 |
| `POST /api/me/feedback` | 传 `category`、`title`、`body` 和可选 `requested_hourly_limit`，返回 `{"ticket": {...}}`。每小时至多提交 5 条，同时待处理上限为 10 条。 |
| `GET /api/me/feedback` | 返回 `{"tickets": [...]}`，只包含本人反馈。 |

冷却期内申请开通会返回 HTTP `403`，错误字段为 `PLANNER_APPLY_COOLDOWN`，并附 `cooldown_until`（Unix 整秒）、`retry_after_seconds` 和 `feedback_url`。个人状态未设置冷却截止时间时，`cooldown_until` 为 `null`。

### 管理接口

管理接口要求 `planner_flow_admin` 能力和管理员权限。

| 方法与路径 | 请求与结果 |
| --- | --- |
| `POST /api/admin/planner/audit` | 传 `member_id`、`action`（`approve` 或 `revoke`），可选 `note`、`cooldown_hours`（默认 72）。撤权移除 Planner 角色并吊销含该角色的 PAT 和设备凭据。 |
| `POST /api/admin/members/{member_id}/quota` | 传 `hourly_task_limit`。正整数是个人上限，`0` 禁止创建，`null` 恢复站点默认值。 |
| `GET /api/admin/feedback` | 可按 `status`、`category`、`member_id` 过滤工单，使用 `q` 搜索标题、正文或成员 ID。工单按 `limit`（默认 50，最大 100）和 `offset`（默认 0）分页，返回 `tickets`、`total`、`limit`、`offset`。待后审列表 `provisional_planners` 独立于工单筛选和分页，使用 `planner_limit` 和 `planner_offset`，对应总数为 `planner_total`。 |
| `POST /api/admin/feedback/{ticket_id}/resolve` | 传 `status`（`approved`、`rejected` 或 `resolved`）、`admin_reply` 和可选 `grant_hourly_limit`。返回 `{"ticket": {...}}`。仅在批准待处理的 `quota_increase` 工单时传入 `grant_hourly_limit`。授予配额时，工单和个人配额在同一事务更新。 |

#### 防止覆盖其他管理员的修改

1. 从 `GET /api/admin/feedback` 的 `tickets[]` 或 `provisional_planners[]` 读取目标成员的 `profile_version`。也可从 `POST /api/admin/github` 返回的 `members[]` 读取。该版本属于成员的 Planner 档案，同一成员的工单共享这个版本。
2. 后审、调整个人配额或批复工单并授予配额时，在请求体中将读到的版本原样传给 `expected_profile_version`。例如，读取到版本 `0` 时，可用 `{"hourly_task_limit":4,"expected_profile_version":0}` 调整配额。版本必须是非负整数，传 `null` 或负数会返回 HTTP `400`。为兼容旧客户端，省略版本会跳过版本校验。只处理工单、不授予配额时，Host 不比较档案版本。
3. 版本过期时，Host 返回 HTTP `409`，本次修改不生效。工单已处理也会返回 `409`。请刷新相关列表，重新核对成员状态、配额和工单，再决定是否用新版本提交。不要自动重试或删掉版本强行覆盖。

### 反馈工单字段

工单类型为 `quota_increase`（提额）、`planner_appeal`（申诉）、`planner_help`（求助）或 `general`（通用）。新工单为 `pending`。工单包含 UUID 字符串 `ticket_id`、`member_id`、类型、状态、标题、正文、请求与批复的上限（`requested_hourly_limit`、`granted_hourly_limit`）、管理员回复 `admin_reply`、处理人 `handled_by` 及 `created_at`、`updated_at`、`handled_at`。时间戳使用 Unix 整秒，尚未处理时 `handled_at` 为 `null`。

### 黑板建题限流 {#planner-task-rate-limit}

普通 Planner 的 `POST /api/tasks` 与 MCP `manage_task(action="create")` 共享同一个滑动一小时配额。全局设置 `planner_hourly_task_limit_default` 默认是 2，支持管理员热更新；管理员自身不受这项限流约束。用完配额时 HTTP 返回 `429`，示例如下。

```json
{
  "error": "PLANNER_TASK_RATE_LIMITED",
  "limit_per_hour": 2,
  "used_in_last_hour": 2,
  "retry_after_seconds": 1840,
  "feedback_url": "/account?tab=feedback",
  "ai_hint": "请告知用户剩余等待时间，并引导用户通过反馈通道申请提额。"
}
```

客户端应按 `error` 识别限流，使用 `retry_after_seconds` 展示剩余等待时间。若个人上限为 0，请引导用户申请调整配额。
