# AP-2 独立 QA/SEC 复核签署单

- 签署对象：AP-2 `tenant-a / market.subscription.required = true` 单行写入（重写窗口 **`D3-20261203-03`**）及其证据包
- 执行人：刘国良（企业微信 userid `00002018`）——**非本签署人**
- 签署角色：**独立 QA/SEC Agent（Human 授权，替代原工单指定的黄国庆 `00001509` 技术复核）**
- 复核性质：**只读独立复核**；未参与 AP-2/AP-4 执行、脚本编写与证据采集，未使用执行人身份或会话
- 复核依据：[`sec-qa-ap-2-review.md`](sec-qa-ap-2-review.md)；[`ap-2-execution-evidence.md`](ap-2-execution-evidence.md) §14；服务器 `/opt/eaagp/evidence/ap-2-apply/`
- 基线：HEAD `9fb4630`；复核时间 2026-12-03 12:28–12:50 +08（`04:28Z`–`04:50Z`）
- **Human 最终确认：2026-12-03** —— 同意确认 AP-2（`D3-20261203-03` 终态）；T3/T4 保持 `NOT RUN`；R-1/R-4 保留；**O-1 交 Ops 加固并已闭环**（§四、§六）
- **最终状态：AP-2 → `CLOSED (DB/domain verified; T3/T4 NOT RUN)`**（登记于 [`post-p1-open-items.md`](post-p1-open-items.md) P1-C4a）；生产准入仍 **`NOT ADMITTED`**
- 原 R-3 签署单：[`ap-2-review-signoff-sheet.md`](ap-2-review-signoff-sheet.md)（黄国庆 `00001509`）——**按 Human 授权转为历史存档，由本签署单替代**

---

## 一、复核事实（逐项）

| # | 事实 | 期望 | 独立实测 | 判定 |
|---|---|---|---|---|
| 1 | `tenant_config` 行数 | 1 | **1** | PASS |
| 2 | 其他租户 / 其他键 | 0 / 0 | **0 / 0** | PASS |
| 3 | 租户 / 键 | `tenant-a / market.subscription.required` | 一致 | PASS |
| 4 | 值 / 类型 | JSONB `true` / boolean | `true` / `jsonb_typeof=boolean` | PASS |
| 5 | `revision` | 1 | **1** | PASS |
| 6 | `updated_by` | `00002018`，非空/非 NULL | **`00002018`**（len=8） | PASS |
| 7 | `note` | 含窗口 + 操作人 | **`D3 acceptance window=D3-20261203-03 operator=00002018`**（len=53） | PASS |
| 8 | tenant-a 运行时解析 | `required=true source=tenant` | **`true / tenant / global=false / ignored=null`** | PASS |
| 9 | default 租户 | `required=false source=global` | **`false / global / global=false / ignored=null`** | PASS |
| 10 | 业务计数 | grant 19 / listing 17 / approvals 33 / decisions 34 / authz_log 1520 / tenant_config 1 | **19 / 17 / 33 / 34 / 1520 / 1** | PASS |
| 11 | 迁移 | 70 | **70** | PASS |
| 12 | `.env.prod` | sha `044eb636…`、46 行、`MARKET_*` 0 键 | **`044eb636…` / 46 / 0** | PASS |
| 13 | 容器 env | `MARKET_*`、`RUNTIME_IDENTITY_MODE` = UNSET；`AUTH_DISABLED=false` | **全部 UNSET；false** | PASS |
| 14 | 镜像 / 容器 | `48684e18…`、`RestartCount=0`、`StartedAt` 未变 | **`48684e18…bf51` / 0 / `2026-12-02T05:59:46.118Z`** | PASS |
| 15 | healthz | 200 | **200** | PASS |
| 16 | 证据 sha/manifest | 与 §14.9 一致 | **34 文件；manifest 33 条 0 不匹配；§14.9 19/19 一致；文档 `cf831bad…`** | PASS |
| 17 | T3 HTTP 403 | `NOT RUN`（ACTIVE Grant=0） | **`NOT RUN`，无 T3 产物，`mkt.session.create`=0** | 记录准确 |
| 18 | T4 拒绝审计 | 随 T3 `NOT RUN` | **`NOT RUN`**；变更审计=行元数据 + `evidence.json` + manifest | 记录准确 |

---

## 二、复核结论

- [x] **SIGNED**：以上事实与证据一致；AP-2 配置正确；T3/T4 按 `NOT RUN` 如实记录，未伪造 PASS。
- [ ] CONDITIONAL：需附加条件（见下）。
- [ ] REFUSED：存在阻断性事实不符（未发现）。

**本签署含义**：AP-2 的 `tenant_config` 单行、元数据、运行时解析、无副作用与证据链通过独立复核。**不表示** T3 HTTP 拒绝已验证、C1 Enforce 已放行、四眼已完成或生产准入已批准。

---

## 三、残余（必须在确认记录中保留）

| ID | 内容 | 级别 | 处置 |
|---|---|---|---|
| R-2 | T3 HTTP 403 与 T4 拒绝审计 `NOT RUN` | 已知/非阻断 | 保持 `NOT RUN`；不得写成 PASS；待合法夹具另窗口补测 |
| R-1 | AP-4 回滚备份 manifest `compose_sha256` 为空 | 证据字段/非阻断 | 后续脚本版本补齐；不回写已执行证据 |
| R-4 | 包装器 `.mjs` 版本 1.0.0（逻辑未改） | 版本标注/非阻断 | 与脚本 v1.0.2 配对；后续统一版本号 |
| R-3 | 原复核人黄国庆未签署 | 已被本复核替代 | 本签署单替代 R-3 技术复核；**最终由 Human 确认** |
| O-1 | `/opt/eaagp/evidence/ap-2-apply/` 为 `777 root:root`（文件 640） | P2 证据加固 | **已闭环（2026-12-03 12:40–12:41 +08）**：Ops 将目录改为 **`750 root:root`**；加固前后 `sha256sum -c` 结果一致（34 条记录 33 `OK` + 1 条已登记历史记录；AP-4 段 20/20 `OK`），34 条目 `mode·属主·字节·mtime` 零差异、**文件内容零改动**；非 root 列目录/读取均被拒。详见 §六 |

---

## 四、Human 最终确认

**结论：同意确认 AP-2** —— 确认 `D3-20261203-03` 单行写入终态与 §一 独立复核结论；T3/T4 保持 `NOT RUN`；R-1/R-4 按记录保留；O-1 交 Ops 加固并已闭环。

| 项 | 记录 |
|---|---|
| 确认人 | **Human（EAAGP 项目负责人）** |
| 确认日期 | **2026-12-03（Asia/Shanghai）** |
| 确认方式 | Human 在会话中明确确认 AP-2，并指示 O-1 交 Ops 执行（未要求补测 T3/T4） |
| 确认范围 | ① `tenant_config` 仅 `tenant-a / market.subscription.required = true`（`revision=1`、JSON boolean、`updated_by=00002018`、`note` 含窗口/操作人）；② T1（含元数据）/T2/T5 实测结论；③ §一 18 项复核结论与 §三 残余记录；④ O-1 加固结果（§六） |
| 明确排除 | ① **T3 HTTP 403 / T4 拒绝审计 `NOT RUN`** —— 不因本确认而获得 PASS，待合法夹具另窗口补测；② C1 enforce、`MARKET_*`/RIT 开关、四眼窗口、AP-5；③ Grant/Subscription/Session/审批/Listing 任何写入；④ R-1（回滚 manifest `compose_sha256` 空）、R-4（包装器 `.mjs` 1.0.0）、R-3（原签署人 `00001509` 签署单转历史存档）保留，不回写已执行证据；⑤ 部署/重启/`.env.prod`/compose/容器 env/Secret/gate 变更；⑥ **生产准入（仍 `NOT ADMITTED`）** |
| 状态效果 | AP-2 → **`CLOSED (DB/domain verified; T3/T4 NOT RUN)`**；登记于 [`post-p1-open-items.md`](post-p1-open-items.md) P1-C4a；AP-3 关窗另按治理流程 |

- [x] **同意确认 AP-2**（配置正确；T3/T4 保持 `NOT RUN`；R-1/R-4 保留；O-1 已由 Ops 加固闭环）
- [ ] 不同意（未发生）：

确认人（Human）：**Human（EAAGP 项目负责人）** —— 会话内明确确认  
日期：**2026-12-03**  
（本次为会话内明确确认；企业微信/邮件确认可作为电子签署附件）

---

## 五、边界

- 本签署单仅确认 AP-2 配置与证据，**不构成** C1 Enforce、四眼、AP-5 或生产准入批准；生产准入仍 **`NOT ADMITTED`**。
- 本复核未部署、未重启、未改 `.env.prod`/compose/容器 env/Secret、未改 `tenant_config`、未执行任何写请求。
- 服务器证据：`/opt/eaagp/evidence/ap-2-apply/`（`00-MANIFEST.txt`）；备份：`/opt/eaagp/backups/d3-tenant-config/20261203T033914Z-D3-20261203-02/`（回滚前）、`…/20261203T034000Z-D3-20261203-03/`（重写前）。
- **O-1 由 Ops 执行、非本复核人**：2026-12-03 12:40–12:41 +08 将上述目录由 `777` 改为 **`750 root:root`**；仅目录元数据，34 文件内容/字节/mtime 零变更，`sha256sum -c` 前后一致（见 §六）。

---

## 六、O-1 执行记录：证据目录权限加固（2026-12-03，Ops）

### 6.1 授权与范围

- 授权：Human 在确认 AP-2 时指示「O-1 交 Ops 加固」；范围限定为**目录权限**，明令禁止改动证据文件内容与任何业务数据。
- 执行人：**Ops Agent**（非本签署人）；主机 `EAAGP`（10.0.6.185）；以 `sudo`（root）执行；时间 **2026-12-03 12:40:27–12:40:51 +08（`04:40:27Z`–`04:40:51Z`）**。
- 对象：`/opt/eaagp/evidence/ap-2-apply/`（AP-2 + AP-4 证据包，**34 文件**）。

### 6.2 before / after

| 时点 | `ls -ld`（原样） |
|---|---|
| **before**（加固前复核） | `drwxrwxrwx 2 root root 4096 Dec  3 11:45 /opt/eaagp/evidence/ap-2-apply/` |
| **after**（加固后） | `drwxr-x--- 2 root root 4096 Dec  3 11:45 /opt/eaagp/evidence/ap-2-apply/` |

- 执行：`chown root:root`（rc=0）+ `chmod 750`（rc=0）；目录 `mtime` 未变（`2026-12-03 11:45:31 +08`），`links=2`、`size=4096` 不变。
- 文件权限保持原状、未改：`00-MANIFEST.txt`、`ap-2-execution-evidence.md`、19 个 `ap4-*` 为 `640 root:root`；AP-2 期 13 文件为 `640 cocomao:cocomao`。

### 6.3 哈希复核（加固前后各一次；`cwd=/opt/eaagp/evidence/ap-2-apply`）

| 项 | before | after |
|---|---|---|
| `sha256sum 00-MANIFEST.txt`（manifest 自身） | `78196ba44dbb6f4c48dd4ac69afe042a322c044cadbdd3fbbe0dd4e24e4aa9d3` | **同值**（未改写/未追加） |
| `sha256sum -c 00-MANIFEST.txt`（原样，34 条记录） | **33 `OK` / 1 `FAILED`** | **33 `OK` / 1 `FAILED`**（同一条） |
| 其中 `## AP-4 sha256` 段（20 条） | **20/20 `OK`** | **20/20 `OK`** |
| 34 条目 `mode·属主·字节·mtime` 逐项比对 | 基线 | **0 差异** |

- 唯一 `FAILED`：`ap-2-execution-evidence.md` 在 `## sha256` 段的 AP-2 时代哈希 `388c5678…`，manifest 的 `ap4_note_manifest` 已声明该条为历史记录、**不得判定篡改**；其当前权威值 `cf831bad…`（AP-4 段）校验 `OK`。**除该条历史记录外 0 不匹配**，与 §一 #16 一致。
- 另有 28 行 `improperly formatted`（manifest 头部 `key=value`、段落标题、说明文字），**非校验对象**。
- 结论：**34 文件内容零变更**；O-1 仅收紧目录访问。

### 6.4 效果与残余

- 非 root（`cocomao`）加固后：`ls <dir>` **拒绝（rc=2）**、读 `00-MANIFEST.txt` **拒绝（rc=1）**；`ls -ld <dir>` 仍可显示目录条目（父目录可穿越，属预期）。
- 残余：加固后仅 **root** 可进入/读取；后续如需非 root 自动化读取，须单独记录理由与范围，**不得回退 `777`**。
- 边界：未改 `.env.prod`/compose/容器 env/Secret/gate、未改 `tenant_config`、未部署/未重启/未写库，**未改任何证据文件内容**。

### 6.5 关联文件哈希（2026-12-03 归档时点）

| 文件 | sha256 | 说明 |
|---|---|---|
| 服务器 `…/ap-2-apply/00-MANIFEST.txt` | `78196ba44dbb6f4c48dd4ac69afe042a322c044cadbdd3fbbe0dd4e24e4aa9d3` | 加固前后同值；O-1 未改写 |
| 服务器 `…/ap-2-apply/ap-2-execution-evidence.md` | `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd` | **服务器副本** = 证据文档 §15 追加前快照（manifest AP-4 段一致）；O-1 未回写 |
| 仓库 `docs/ops/ap-2-execution-evidence.md`（含 §15） | `4bc4b925d77b0ca1c82f456f9583447373494316905ee885697d46a150711fe7` | 604 行 / 46,534 B；仓库侧 append-only 追加，`git diff` 可复核 |

> 说明：仓库文档追加 §15 后哈希与服务器副本不同，属**仓库侧归档**；manifest 描述对象是服务器副本，因此「服务器同名副本与本文件一致」仅在 §15 追加前成立（详见证据文档 §15.3）。
