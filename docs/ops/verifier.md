# 验证节点与志愿算力

ProofMesh 主服务（`pm-host`）本身不内嵌 Lean 4 编译器。所有代码编译、公理检查与证书核验，都交由独立的验证服务（`ProofMesh-Verifier`）完成，主服务只负责派发任务、校验证明回执签名并落库。

默认情况下，主服务采取保守拦截策略：如果没有配置外部验证器（`PM_VERIFY_*`），提交证明（`submit_proof`）或拆题（`decompose_node`）会返回不可用错误（HTTP `503` / MCP `isError=true`），研究台交付也会保持 `unverified`。

本文前半部分面向**想贡献闲置算力的社区成员**，后半部分面向**部署和维护验证队列的运维人员**。

## 1. 社区志愿者：一行命令贡献草稿验证算力

如果你手头有闲置的 Linux / macOS 机器（已安装 Docker Compose v2 **≥ 2.17**；Windows 可使用 Docker Desktop + PowerShell 安装脚本），只需一行命令就能把它接入社区草稿验证池，帮大家加速日常草稿编译：

```sh
curl -fsSL https://proofmesh.goldbach.tech/install.sh | sh -s -- verifier
```

个人节点与正式证明库严格隔离，完全不用担心出错污染主线：

- **默认只跑草稿，可由管理员按令牌提权/回落**：个人节点运行统一验证镜像，默认只消费 `lean4:l1-draft` 志愿草稿，返回回执恒带 `trusted: false`，**绝不会写入或修改正式证明状态**。管理员对现有 `draft_verifier` 令牌授予可信权限且节点通过自检后，即可自动接入正式 **L1**；取消授权后自动退回草稿，无需重装或更换令牌（重跑安装器本身不会自动提权；共用同一令牌的实例会一起切换）。
- **自动升级与固定版本开关**：正式渠道新装默认启用 **Watchtower** 自动升级（每小时检查当前 Compose 项目，跟踪浮动标签 `participant-v3`，排空等待最长 `780s`）。Watchtower 需挂载 `/var/run/docker.sock`，具备等同宿主机 root 级别的 Docker 容器管理权限。如需固定版本，请传入 `verifier --no-auto-upgrade`（Windows PowerShell 使用 `-NoAutoUpgrade verifier`），镜像将锁定到安装器内置版本（`v4.2.3` 为 `participant-v3.5.5`）；显式开启传 `--auto-upgrade`（`-AutoUpgrade`）。DEV 渠道仅支持固定镜像。
- **凭据文件挂载（非明文环境变量）**：安装器不再将令牌通过明文环境变量传入容器，而是通过 `PM_VERIFY_WORKER_TOKEN_FILE=/run/secrets/draft_pat` 挂载：优先以只读文件 secret 直接绑定（Mode A），不可读时自动改用外部命名卷 `<project>_pm_draft_pat`（Mode B，卷内权限 `0400`）。
- **异常自动隔离**：如果平台开启了金丝雀异常检测回调，返回异常结果的节点会触发隔离机制，立即降级对应 PAT 令牌。

::: tip 没有 Docker 的 Linux 宿主机怎么跑？
检出 `tests/cross_repo/workbenches-v1.json` 锁定的 `ProofMesh-Verifier` 提交，编译 `pm-worker`，在 `bwrap` 沙箱和 systemd 用户资源限制下运行 `pm-worker --service` 即可。早期 Python Worker zipapp 已下线；普通宿主机请勿使用容器专用的 `--sandbox-external` 参数。
:::

## 2. 运维架构与双端口隔离

验证系统由两个无状态/轻量组件配合主站工作：

| 组件 | 负责什么 |
| --- | --- |
| **`pm-verifier-server`** | 管理本地验证队列、载荷分发、执行租约、超时重排，并用 `pm-verifier-v1\n` HMAC-SHA256 对回执签名；**不直连主站数据库**。 |
| **`pm-worker --service`** | 在受控的 Lean 4.36.0 + Mathlib 环境中执行编译与检查；**不持有主站凭据或签名密钥**。 |
| **`pm-host`（主站）** | 维护外部验证派发记录与 v4 交付验证台账，核对签名回执及原文/组装摘要后更新状态。 |

为了安全隔离内部调度与外部志愿节点，`pm-verifier-server` 拆分为两个独立端口：

- **内部派单端口（默认本机 `127.0.0.1:8791`）**：仅供本机 `pm-host` 通过 `PM_VERIFY_URL` 调用 `/v1/enqueue*`、`/v1/status`、`/v1/stats`，**严禁暴露到公网**。
- **外部 Worker 端口（默认 `:8792`，经 Caddy 反代）**：仅放行白名单路径的 `POST` 请求（请求体上限 `64 KiB`）；非 `POST` 请求返回 `405`，其余 `/v1/*` 路径一律 `404`。

<details>
<summary>展开查看外部 Worker 端口白名单路径与隔离回调</summary>

- 白名单 `POST` 路径：`/v1/capacity`、`/v1/resource-claim`、`/v1/dispatch-ack`、`/v1/start`、`/v1/decline`、`/v1/claim`、`/v1/payload`、`/v1/runner-payload`、`/v1/renew`、`/v1/complete`、`/v1/enroll`、`/v1/draft/enroll`、`/v1/draft/plan`。
- 异常隔离回调：配置 `PM_VERIFY_QUARANTINE_TOKEN` 后，验证服务端可调用本机回环接口 `POST /internal/verifiers/quarantine` 立即降级异常节点令牌。

</details>

## 3. 六种受信验证队列（Trusted Lean Lanes）

针对高保障的正式验证需求，运维可以按需独立部署 6 种受信队列，各自隔离队列目录、监听端口、Worker ID 与签名密钥：

| 队列档位 | 能力标识（`auto_verify_capability`） | 验证内容与作用 |
| --- | --- | --- |
| **L1** | `lean4:l1` | 针对 `leaf_proof` 编译冻结的叶子命题主证明。**只有受信 L1 通过，才会把交付标记为 `verified`。** |
| **AXIOMS** | `lean4:axioms` | 对冻结命题的具名声明做传递公理检查，排查意外公理。 |
| **L2** | `lean4:l2` | 运行 Lean + Lake + 本地 toolkit / 官方守卫 + 公理全套预检。 |
| **BUILD_L1** | `lean4:module-build` | 签名环境后缀 `:build-l1`，加独占锁构建模块并逐字节核对本地模块源码。 |
| **BUILD_L2** | `lean4:module-build` | 签名环境后缀 `:build-l2`，在 L2 基线下执行模块构建。 |
| **CERTIFICATE** | `lean4:certificate` | 用预编译的 `checklemma` 导出并二次校验叶子证书（回执 `detail` 仅记录 `sha256:<hex>`）。 |

::: warning 验证结果边界
除 **L1** 外，`AXIOMS`、`L2`、`BUILD_L1`、`BUILD_L2`、`CERTIFICATE` 这五种队列只会写入带签名的附加核验结论（`outcome`），**不会**把交付的 `verification_status` 变为 `verified`，也**不会**改动人工复核状态（`review_status`）。
:::

## 4. 上线流程：先只读比对，再逐档放量与随时回滚

为确保生产安全，接入新的受信验证队列建议严格按三步推进：

1. **上线前先做只读验证比对**：保持 `PM_VERIFY_DELIVERY_LANES` 为空，用 `pm-tools` 里的 `verifier-shadow` 配合只读令牌 `PM_SHADOW_TOKEN`，对目标交付跑 `dispatch` 和 `receipt`，把结果与独立参考执行比对（输出 `agrees` / `differs` / `inconclusive`）：
   ```sh
   cargo build --locked --manifest-path rust/Cargo.toml -p pm-tools --bin verifier-shadow
   rust/target/debug/verifier-shadow dispatch scope.json "$DELIVERY_ID"
   rust/target/debug/verifier-shadow receipt scope.json "$DELIVERY_ID"
   ```
2. **逐档灰度启用**：在主站环境配置目标档位的 `PM_VERIFY_<档位>_{PROJECT_ID,ENVIRONMENT,URL,WORKER_ID,SUBMIT_TOKEN,RECEIPT_KEY}`，先设置 `PM_VERIFY_DELIVERY_LANES=AXIOMS` 并滚动重启 `pm-host`，核对 `/api/verifiers` 与签名回执无误后，再逐一追加其他档位。
3. **随时紧急回滚**：清空 `PM_VERIFY_DELIVERY_LANES`（或移除异常单档，甚至清空全部 `PM_VERIFY_*`）并重启 `pm-host`，即可立刻停止新派发与结果轮询，退回默认保守拦截态，**不需要回退任何数据库迁移**。

## 5. 如何看懂容量观测数据

查看 `/api/cluster/live` 或 `/api/verifiers` 返回的 `capacity` 字段时，注意区分「还没收到数据」和「确认零在线」：

- `reported: false`：暂时没有收到该队列的遥测上报，不能据此认为缺机器；
- `reported: true` 且 `workers = 0`：确认收到了上报，且当前在线节点数为 0；
- 正式队列看 `available_trusted_slots`，草稿队列 `L1_MATHLIB` 看 `available_draft_slots`；多个队列可能共享同一批物理槽位，**不要把各行槽位数直接相加**。
