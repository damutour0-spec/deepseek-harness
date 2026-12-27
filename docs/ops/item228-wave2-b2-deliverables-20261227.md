# 波次2 B-2 离线交付（item 228；NOT RUN）

本文件是 B-2 宿主机构建之前的离线交付说明。它不授权 ssh、镜像构建、容器启动、生产写入或 `node.win.1`。B-2 宿主机操作仍未开始。候选基线是 `38abbeef17d6b88427234990a0e54659a308c911`。冻结 HEAD、镜像 ref、digest、archive sha256 和 config digest 都还空着。生产镜像 `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` 不替换。

这不是全量验证，不是 M4 PASS，也不是准入。

## 已在本 PR 落地的离线部分

1. N9 的 `expires_at` 查询改成 `to_char(... AT TIME ZONE 'UTC', ...)`。解析器同时接受 PostgreSQL 的 `YYYY-MM-DD HH:MM:SS+00`、微秒和 ISO Z。finally 用解析后的 UTC 字面量恢复。`wave2-preflight.mjs` 用固定样例证明可以还原。
2. D1 与 item220 的 CLI HTTP 使用 `node:https`。信任来自 `caFile`，`servername` 固定 `localhost`，`rejectUnauthorized` 固定 true。请求带 `authorization`、`x-dsh-resource-id`、`x-eaagp-session-id`、`x-eaagp-task-id`、`x-eaagp-resource-id`。RIT 从窗口文件读入内存，不写进证据。
3. `generateLabMaterials` / `provisionRunTree` 把 CA、节点证书、治理证书、session/release trusted public keys、RIT、隔离库口令写进 `/tmp/eaagp-wave2-YYYYMMDD-<id>`。私钥和口令是 0600。仓库里只有占位说明，没有真实密钥。
4. `wave2-b2-freeze.mjs` 按 LF 字节列出受控文件的 sha256，并保持 imageBuild `NOT_RUN`。
5. `wave2-b2-host-plan.mjs` 打印九步宿主清单，每步都是 `NOT_RUN`。

## 如实 NOT RUN，需 Owner 书面决定

下列三项父层测量矩阵会当成步骤失败。本 PR 不把它们写成 PASS，也不宣称 Owner 已书面接受：

| Case | 为什么现在不能判 PASS | B-2 若要接通还缺什么 |
|---|---|---|
| `N6-node-cached-old-allow-replay` | node-agent 没有本地 Decision 缓存。`wave2-decision-replay.mjs` 不是治理消费方。进程内重放不能当拒绝旧 ALLOW 的证据。`nodeAgentCache` 保持 false | 真实消费方持有旧 PERMIT 并经治理或工具门拒绝；成功计数不增；旧 PERMIT 仍在；没有新 Decision |
| `N8-502-b-run-helper` | 治理 502 来自 `session-api` 的同进程 `runSubmitter` 失败，transport 是 `in_process_helper`。fault proxy 不转发，治理也不会调用它。代理自己的 502 不能当治理 502 | 隔离 LAB 里让治理进程自己返回 502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`，库里出现 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`，并且 task_run 未变 |
| `DSH-full-task` | 模板里的 DSH CLI 仍是 `unused`。没有真实任务运行时、release 签名和完成证据。禁止请求 `/api/v1/task-runs/dsh.lab` | 真实 DSH CLI、trusted session/release keys、开启中的 audience、`REQUIRE_RELEASE_SIGNATURE` 和 epoch，以及 `09-step6-dsh.json` 里的真实完成记录 |

## 宿主机构建时才做的步骤

这些命令不由本 PR 执行。

1. 在隔离主机的 RUN_DIR 生成材料并装配节点配置。窗口授权、lab marker 和 `.env.lab182` 只在另行书面授权后放入。
2. 确认本机已有 `node:22-slim`。本脚本不 pull。
3. 在冻结后的 `governance/` 上下文构建。`npm ci` 需要可用 registry；失败就停，不给生产镜像打新 tag。
4. 构建成功后再填写 E-00 的 frozen HEAD、archive sha256、config digest 和 image id，交给 A/C 复核。
5. 做远端完整冻结和归档。清理只删除当次 RUN_DIR 的 realpath。不接触 `node.win.1`，不替换 `830ec81c`。

离线入口：

```
node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-preflight.mjs
node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-freeze.mjs
node .tasks/in-progress/ITEM-220-221-WAVE2-OFFLINE/wave2-b2-host-plan.mjs
```

`--build`、`--push`、`--up`、`--ssh`、`--docker` 都会拒绝。
