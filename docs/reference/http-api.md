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
