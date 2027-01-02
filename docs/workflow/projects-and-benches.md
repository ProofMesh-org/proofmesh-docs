# 研究台与接力协作

不是每项数学研究从第一天起就能写成精确的 Lean 4 命题。很多时候，我们需要先查文献、跑数值实验、排查反例、把走不通的死胡同记下来，等思路真正成熟了，再整理成可以形式化验证的引理。

**v4 项目研究台**就是为此设计的：它把开放探索和正式证明解耦开来，让多位成员与 AI Agent 像跑接力赛一样，沿着**「建项目 → 绑研究台 → 发工单 → 交报告 → 由他人复核 → 下一棒接力」**一步步推进，既沉淀知识，又避免单次对话上下文越来越长、越跑越乱。

## 1. 启用方式与可见性边界

在数据库完成最新迁移后，在服务配置 `PROOFMESH_CAPABILITIES` 中加入 `projects`（例如 `PROOFMESH_CAPABILITIES=core,projects`），即可启用 `/api/v4/projects` 系列接口。

创建项目时可以设置可见性（`visibility`）：

- **私有项目（`private`，默认）**：对非成员完全隐藏，非成员访问任何路径都会返回 `404 project_resource_not_found`。
- **公开项目（`public`）**：允许任何人（包括未登录访客或非成员）只读浏览项目摘要、工单、交付记录、复核历史与知识库，但绝不会暴露成员名单（`members`）。
- **写操作红线**：无论公开还是私有项目，所有写入操作（建项目、绑研究台、发工单、认领、提交交付、复核、写知识库）都只允许项目内的具名成员按角色执行。**公开可见不授予任何写权限；即便是平台管理员，如果不属于该项目也不能写入。**

## 2. 一次完整的接力协作流程

以下接口路径均以 `/api/v4/projects` 为前缀；单次请求体上限为 **128 KiB**，交付正文上限为 **64 KiB**。

### 第 1 步：创建项目

由具备规划权限的成员（`planner` 或 `admin`，且站点开启 `planner_can_create_tasks`）发起：

```json
POST /api/v4/projects
{
  "project_id": "goldbach-relay",
  "title": "Goldbach Parity Relay",
  "visibility": "private",
  "members": ["alice", "bob"]
}
```

### 第 2 步：绑定研究台清单

研究台（Bench）定义了「这个台子接收哪几类工单、产出哪几类交付报告」。每个项目最多绑定 **32** 个研究台。

首次绑定时传入 `expected_revision: 0` 和完整 `manifest`；之后每次更新都需要带上当前的 `revision` 防止并发覆盖：

```json
PUT /api/v4/projects/goldbach-relay/benches/research-1227
{
  "expected_revision": 0,
  "enabled": true,
  "manifest": {
    "schema_version": 1,
    "bench_id": "research-1227",
    "version": "3.0.0",
    "display_name": "Research Relay 1227",
    "work_kinds": { "relay_step": { "label": "研究接力工单" } },
    "delivery_kinds": { "handoff_report": { "auto_accept_on_verify_pass": false } }
  }
}
```

- 在同一个项目里，相同的 `bench_id` + `version` 一旦绑定就不能原地修改内容，改字段必须升版本号。
- 如果想临时暂停某个研究台，只需提交 `{"expected_revision": <当前版本>, "enabled": false}`：暂停后，新工单与新认领会返回 `409 bench_paused`，但已经领出的有效租约仍可正常提交，历史引用和同项目的其他研究台也不受影响。

### 第 3 步：发布工单（支持引用上游成果）

```json
POST /api/v4/projects/goldbach-relay/work
{
  "work_id": "step-02",
  "bench_id": "lean4-proof",
  "manifest_version": "0.1.0",
  "kind": "leaf",
  "title": "形式化上一步筛选引理",
  "spec": { "frozen_statement": "..." },
  "sources": [
    { "delivery_id": "<accepted_delivery_uuid>", "version": 1 }
  ]
}
```

- 引用单份成果可用简写 `source`，合并多份成果用数组 `sources`（最多 **64** 项且不可重复），两者二选一。
- 所有被引用的交付必须属于同一项目、状态为 `accepted`，并且 `version` 精确匹配。
- 你可以把一份已通过的交付拆成多个下游工单并行推进，也可以把不同研究台的多份交付汇合到一个新工单里。

### 第 4 步：认领工单并提交交付

1. 通过 `GET /api/v4/projects/{p}/work?claimable=true` 找到待领工单，打开详情获取当前的 `work_version` 和 `lease_epoch`。
2. 带着这两个字段调用认领接口；成功后工单变为 `LEASED` 且 `lease_epoch + 1`，租期默认 **30 分钟**（读取 `PROOFMESH_RUST_MCP_LEASE_TTL_SECS`，默认 `1800` 秒）。
3. 提交交付时附带 `request_id`、`config_sha256`（64 位小写十六进制）、`evidence_level` 和正文（服务端自动计算 `content_sha256`）。
   - **断线重试不会重复提交**：只要 `(project, work, author, request_id)` 和正文完全一致，服务端会直接返回原来的成功回执；如果沿用旧 `request_id` 却改了内容，会返回冲突错误。
   - 提交成功后工单进入 `SUBMITTED`，复核状态为 `pending`。

### 第 5 步：由他人复核（不能自己审自己）

复核者通过 `GET /api/v4/projects/{p}/deliveries?pending=true` 查看待审列表，读完正文后带上交付的 `version` 提交结论：

- **`accepted`（通过）**：工单变为 `ACCEPTED`，后续工单可以通过 `source` / `sources` 引用这份成果。
- **`needs_revision`（需修订）**：工单版本 `work_version + 1` 并重新开放，旧交付记录仍会保留，下一轮提交需更换新的 `request_id`。如果确认命题本身存在反例，可在评语 `note` 开头写上 `STATEMENT_FALSE` 或 `STATEMENT_FALSE: <说明>`，列表会自动标出 `review_failure_class="STATEMENT_FALSE"`。

::: warning 两条核心红线
1. **不能自己审自己**：交付作者本人提交复核会被服务端直接拒绝，必须由项目内其他成员把关。
2. **人工通过不等于 Lean 自动验证通过**：复核设为 `accepted` 只代表「可供后续工单引用」，不会改变交付的 `verification_status`（仍保持 `unverified`）。
:::

## 3. 项目知识库

每个项目都配有独立的通用知识库（按 `project_id + entry_id` 隔离），用来记录文献要点、常用引理、数值结论和踩坑笔记，替代了早期离线的签名索引与工具库目录。

- **字段上限**：`kind`（1–64 字符）、`title`（≤ 512 字节）、`content`（≤ 64 KiB）、`tags`（≤ 32 项）、`metadata`（JSON 对象）。
- **检索方式**：通过 `GET /api/v4/projects/{p}/knowledge` 支持按关键词 `q`（整词全文检索标题与正文）、标签 `tag`（精确匹配）与分类 `kind`（精确匹配）过滤；列表返回前 512 字符预览，详情返回完整正文。

## 4. 实战案例：用 `research-1227` 与 `lean4-proof` 双研究台接力

在 LAMPAS V3.0 课题实践中，团队不再把探索流程写死在平台代码里，而是通过**在同一个项目里绑定两个研究台**，顺畅跑通「开放探索 → 形式化落地」：

1. **双台并行绑定**：在同一个 v4 项目下同时绑定 `research-1227`（`3.0.0`，面向轻量多 Agent 科研接力，包含 6 字段结构化交接单、障碍账本和 `pm-atlas` 检索）与 `lean4-proof`（`0.1.0` 等正式证明清单）。
2. **干净上下文交棒**：上一棒 Agent 交出 6 字段交接报告、经他人复核为 `accepted` 后，下一棒 Agent 在全新上下文里只需读取工单、上游交付快照和项目知识库就能无缝接力，避免长对话污染和重复试错。
3. **跨台派生形式化证明**：当 `research-1227` 跑出的候选引理或反例通过人工复核后，规划者在同一项目里引用其 `delivery_id` + `version`，直接挂出 `lean4-proof` 工单，按需交给独立验证队列（如 `L1` / `AXIOMS` / `L2`）做确定性的 Lean 4.36.0 核验。
4. **独立停用与安全回滚**：暂停 `research-1227` 不会影响 `lean4-proof` 的认领与验证；即便从服务配置关闭 `projects` 能力组（所有 `/api/v4/projects/*` 返回 `404 project_route_not_found`），数据库里已存的项目数据与交付记录也会完整保留。
