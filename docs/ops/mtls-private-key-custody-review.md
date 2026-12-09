# mTLS 私钥保管复核：`/opt/eaagp/deploy/mtls/` 驻留 `node.win.1` 私钥（含 `09f5cb8` 迁移后状态）

- 复核对象：治理面主机 `10.0.6.185`（EAAGP）上的 `/opt/eaagp/deploy/mtls/`，以及仓库/脚本中对节点 mTLS 私钥的引用路径。
- 触发：2026-12-09 B-1 部署窗口 **D-5**（[执行证据](b-1-deployment-evidence-20261209.md) §8）：该目录存有 `node.win.1.pem`（**664**）与 `node.win.1.key`（**600 `cocomao`**），证书指纹与 DB `node.certificate_fingerprint` 一致；窗口内曾用该私钥在治理面主机执行 V3 节点身份探针（curl 8.5.0/OpenSSL，预检 200）。
- 本文性质：**只做风险分析与处置选项；不执行迁移、删除、轮换、改权限、改 DB、改脚本、改生产。**
- 关联：[B-1 部署包](b-1-deploy-package.md) §8.1/§9.1、[节点侧 Ops 一页卡](b-1-node-side-ops-card.md)、[B-1 执行证据](b-1-deployment-evidence-20261209.md) D-5。

> **一句话结论：节点私钥不应存在于治理面主机。** 2026-12-09 14:18（D-5）时 `/opt/eaagp/deploy/mtls/node.win.1.key` 为 `600 cocomao`；同日 14:19–14:23 的**并行变更 `09f5cb8`** 已把它迁到 `/opt/eaagp/secrets/mtls`（`700 root:root` 目录、`600 root:root` 私钥），原目录仅余公钥。这降低了“共享账号随手可读”，但**私钥仍在治理面主机、CA 私钥同机、未轮换、`cocomao`/docker 组仍可 root 等价读取**；节点身份仍可被治理面冒用。建议按 **A（迁移到节点 + 轮换 + 删除治理面副本）** 处置，B 已部分执行、仅作过渡，C 为目标态。
>
> **归属说明**：`09f5cb8` / [`mtls-key-custody-action-20261209.md`](mtls-key-custody-action-20261209.md) 是**另一个已授权的处置变更**，**不是本复核执行**；本复核只做分析、选项与风险，不删除/迁移/轮换任何密钥。本文 §1 的 D-5 事实是**迁移前**快照，§1.1 是迁移后状态。

---

## 1. 已确认事实（D-5 迁移前快照，2026-12-09 14:18）

| # | 事实 | 证据/来源 | 确定性 |
|---|---|---|---|
| 1 | `/opt/eaagp/deploy/mtls/node.win.1.key` 存在，mode **600**，owner **`cocomao`** | D-5；[执行证据](b-1-deployment-evidence-20261209.md) §8 | **已实测（只读）** |
| 2 | `/opt/eaagp/deploy/mtls/node.win.1.pem` 存在，mode **664** | 同上 | **已实测（只读）** |
| 3 | 该证书指纹与 DB `node.certificate_fingerprint` 一致（`C3:2B:8A:1F:…:CE:6A`） | 同上；§2 基线 | **已实测（只读）** |
| 4 | 2026-12-09 窗口用该私钥在治理面主机执行 V3 节点身份探针（403 `ACTION_DENIED`/`NO_MATCHING_POLICY`） | D-5；§5.3 V3/G7 | **已实测** |
| 5 | 迁移前 `deploy/setup-node-mtls.sh` 的 `OUT=/opt/eaagp/deploy/mtls`，在该目录生成 `eaagp-ca.key`、`node.win.1.key`、`node.win.1.pem`，并把 **`node.win.1.key` 打进 `node-win.1-mtls.zip`** 分发；`09f5cb8` 已把 `OUT` 改为 `secrets/mtls`，但“生成/打包私钥”的模式未变 | 仓库脚本（迁移前/后） | **代码事实** |
| 6 | 多个脚本从该目录（或同义路径）读取节点私钥：`test-mtls-enroll.sh`、`test-mtls-clean.sh`、`test-list-sessions.sh`、`probe-e02.sh`、`probe-artifact.sh`、`run-e3-5.sh`、`p1-http-runtime-resolve-matrix.sh`、`register-dsh-resource.sh` | 仓库脚本 `grep` | **代码事实** |
| 7 | `register-dsh-resource.sh` 把 `node.win.1.key` **base64** 后通过 `docker exec -e KEY_B64=…` 传入容器 | `deploy/register-dsh-resource.sh` 第 8/11 行 | **代码事实** |
| 8 | 部分脚本默认路径写作 `/opt/eaagp/secrets/mtls/`（`register-dsh-resource.sh`、`p1-http-runtime-resolve-matrix.sh`），与 D-5 实测的 `/opt/eaagp/deploy/mtls/` **不是同一路径** | 仓库脚本 | **代码事实；迁移前第二副本是否存在未取证，`09f5cb8` 后 `secrets/mtls` 成为托管路径（§1.1）** |
| 9 | `setup-node-mtls.sh` 生成节点证书/CA 默认 **`-days 3650`（10 年）**，脚本无轮换/吊销逻辑 | `deploy/setup-node-mtls.sh` 第 12/25 行 | **代码事实** |

### 1.1 迁移后当前状态（`09f5cb8`，2026-12-09 14:23；非本复核执行）

| 项 | 迁移后状态（按 `09f5cb8` 证据） |
|---|---|
| 私钥位置 | `/opt/eaagp/secrets/mtls/`：`eaagp-ca.key`、`node.win.1.key`、`node-win.1-mtls.tar.gz` 均 **`600 root:root`**；目录 **`700 root:root`** |
| 原目录 | `/opt/eaagp/deploy/mtls` **`755 root:root`**，仅余公钥证书/CSR/`eaagp-ca.srl`/ext；`grep 'PRIVATE KEY'` 为空，无 `.key`/含私钥归档/符号链接 |
| `/tmp` 副本 | 2 份 `node.win.1.key`（2026-11-19 起）已移入 `secrets/mtls/quarantine-20261209/`（`600 root`），源路径 **ABSENT**；**未删除** |
| 引用更新 | 9 个仓库脚本 + 1 个主机归档脚本的默认路径已改为 `secrets/mtls`；历史文档仍保留旧路径（按当时事实记录） |
| 仍未消除 | 私钥/CA 私钥仍在治理面主机；未轮换、未吊销；`/opt/eaagp/deploy` **`777`**；`/opt/eaagp` 属主 `cocomao`（`755`）；`cocomao` 在 docker 组；`deploy/certs/lcetron.com.key`（服务端私钥）**`600 cocomao`**；镜像层/卷/备份未扫描 |
| 证据 | [`mtls-key-custody-action-20261209.md`](mtls-key-custody-action-20261209.md) §1–§9；`docs/ops/evidence/mtls-key-custody-20261209/`（pre/post inventory、hash equality 7/7、residual scan、mTLS 新路径 200、healthz 200、心跳正常） |

> **结论不变的部分**：迁移把“`cocomao` 直接读私钥”收紧为 root-only，但 `cocomao` 的 docker 组等价 root、`/opt/eaagp` 属主仍可重命名/DoS、CA 私钥仍在同一主机、证书仍 10 年有效且未轮换，因此**未达到 A 的“私钥只在节点”**；B 的“迁移/收紧”只完成了一部分。

## 2. `09f5cb8` 已回答 / 仍需补的只读事实

以下“迁移后状态”来自 [`mtls-key-custody-action-20261209.md`](mtls-key-custody-action-20261209.md) 的证据；**本复核未执行**。仍标 `NOT RUN` 的项，必须在 A/C 决策前由 Ops 只读补齐。

| # | 待确认 | `09f5cb8` 后状态 | 仍需动作 |
|---|---|---|---|
| U1 | 目录权限/属主 | **已确认**：`secrets/mtls` `700 root`；`deploy/mtls` `755 root`；但 `/opt/eaagp/deploy` **`777`**、`/opt/eaagp` 属主 `cocomao` `755` | B 剩余：收紧 `777`/父目录归属（需单独窗口，先核对部署脚本/构建依赖） |
| U2 | 第二份 node 私钥 | **已确认**：`secrets/mtls` 为托管路径；`deploy/mtls` 无 key；`/tmp` 2 份同 sha 副本已移入 `quarantine-20261209`（**未删除**） | 决定 quarantine 保留期/销毁审批；补扫备份、镜像层、卷 |
| U3 | CA 私钥 | **已确认存在**（`eaagp-ca.key`，4096-bit）并迁入 `secrets/mtls` `600 root` | 决定 CA 是否离线/HSM；若轮换 CA，影响该 CA 签发的全部客户端证书，需独立窗口 |
| U4 | 私钥是否进入备份/快照/证据包 | **`NOT RUN`**（`09f5cb8` 未扫描备份/快照/镜像层） | 只读扫描 `/opt/eaagp/backups`、`/opt/eaagp/evidence`、VM 快照、docker 层/卷；按留存策略处置 |
| U5 | 私钥是否在进程参数/环境可见 | **`NOT RUN`**；`register-dsh-resource.sh` 仍 `base64` 后 `docker exec -e KEY_B64=…` | `ps`/docker 审计只读检查；改为“本地签名代理/不传私钥” |
| U6 | 生成时间、有效期、轮换 | **`NOT RUN`**；脚本默认 **10 年**（`-days 3650`），实际 `notBefore/notAfter` 未记录 | `openssl x509 -dates -fingerprint -sha256`；SEC 决定是否轮换 |
| U7 | 依赖路径 | **已扫并更新** 9 个仓库脚本 + 1 个主机归档脚本；无 cron/systemd/compose 常驻依赖 | 独立复核更新后的脚本；确认无遗漏引用 |
| U8 | `cocomao` 持有人/共享性 | **`NOT RUN`**；`cocomao` 在 docker 组（等价 root） | 人员/SSH 密钥清单；docker 组最小化；这是 B 剩余的关键项 |

> **A 的删除/轮换**在 U4/U6/U8 补齐前**不得执行**；B 的“迁移/收紧”已完成一部分，但不能把“root-only”当作“私钥只在节点”。

---

## 3. 风险分析

### 3.1 违反“私钥只在节点”的托管原则

- 节点 mTLS 私钥是 `node.win.1` 的**身份锚点**：治理面用它把请求识别为已登记节点，进而决定心跳、RIT 签发、任务轮询、会话发现/回传等权限。
- 该私钥的合法位置应只有节点本机受限目录（P1-8b 目标：`C:\eaagp\secrets`，ACL 收紧；见 [`p1-8b-node-pkg-and-token-retirement.md`](p1-8b-node-pkg-and-token-retirement.md) §3.1）。
- 治理面主机上的副本使“节点身份”**不再唯一**：治理面上任何能读到该文件的人都可以构造与节点完全相同的 mTLS 请求。审计里 `subject=node.win.1` 无法区分“节点自身”与“持有副本的运维/攻击者”，**不可否认性被破坏**。
- 该副本的存在也意味着节点证书轮换不能只换节点：必须同时清理治理面副本，否则旧私钥仍可冒用。
- 证书/CA 默认 **10 年**有效且脚本无轮换/吊销逻辑（`-days 3650`）；一旦私钥泄露，暴露窗口接近证书全生命周期，不能依赖“自然过期”兜底。

### 3.2 `600 cocomao` 的真实问题（迁移前）与迁移后的残余

- `600` 在文件模式上只允许 owner 读写，**不是 world-readable**；单纯说“600 太宽”不准确。问题在于 **owner 是 `cocomao`**：
  - `cocomao` 是部署/运维共享账号，持有 `~/.ssh/eaagp_deploy` 的人即可登录；
  - 该账号在 docker 组（历史证据：`cocomao` + docker group，见 [`ap-1-deploy-package.md`](ap-1-deploy-package.md) 的只读基线说明；[`c1-b-readonly-clearance-20261207.md`](c1-b-readonly-clearance-20261207.md) 亦以 `cocomao@10.0.6.185` + docker 只读为入口）；docker 组等价于主机 root 级能力，`600` 挡不住“能 `docker exec` 的人”；
  - 多人/多 Agent 共用同一账号时，**无法按人归因**，也无法做最小权限审批。
- 因此风险不是“其他 Unix 用户能读”，而是“**共享账号的持有人 + docker 组 + SSH 私钥持有人**都能读”，且没有 per-person 审计。
- **迁移后（`09f5cb8`）**：私钥改为 `600 root:root`，`cocomao` 直接读文件已被拒；但 `cocomao` 在 docker 组 = **root 等价**（可挂载宿主文件系统），`/opt/eaagp` 属主仍是 `cocomao`（可重命名/删除 secrets 顶层目录，造成 DoS，但读不到 700 内的私钥），`/opt/eaagp/deploy` 仍为 `777`（本地用户可改写/重命名 `mtls` 公钥目录）。**权限位改善 ≠ 共享账号/提权路径消除。**
- 证书 `.pem` 为 664 本身不是私钥泄露（证书是公开物），但会暴露节点 id/有效期/指纹，便于定向攻击；目录若可列，攻击者可发现私钥文件名。

### 3.3 代码路径放大了暴露面

| 路径 | 风险 |
|---|---|
| `setup-node-mtls.sh` | 在治理面生成 **CA 私钥** + 节点私钥，并把节点私钥打进 `node-win.1-mtls.zip` 分发；`09f5cb8` 只把 `OUT` 改到 `secrets/mtls`，**“治理面生成/打包私钥”的模式未变**；zip/归档若遗留在主机/备份/下载目录，等于多份私钥 |
| `register-dsh-resource.sh` | 仍将私钥 base64 后通过 `docker exec -e KEY_B64=…` 传入容器；路径改为 `secrets/mtls` 不消除“私钥进入进程参数/环境”的高风险；宿主机 `ps`、docker 审计、shell 历史/日志可能记录 |
| `p1-http-runtime-resolve-matrix.sh` | 默认 `MTLS_DIR` 已改到 `secrets/mtls`，但脚本仍预期“治理面持有节点私钥”；该前提本身需要废止（探针应在节点本机） |
| `test-*.sh` / `probe-*.sh` / `run-e3-5.sh` | 路径已更新，但仍把“从治理面以节点身份发请求”固化为常规测试路径，容易在排障中反复使用/复制 |
| 备份/快照 | 主机级备份、VM 快照、`/opt` 归档会连同私钥一起留存；`09f5cb8` **未扫描**备份/快照/镜像层，删除工作副本不等于清除历史副本 |

### 3.4 合规映射（原则层，不引用具体条款号）

| 原则 | 当前状态的差距 |
|---|---|
| 最小权限 | 迁移后文件为 `600 root:root`，直接读改善；但 `cocomao`/docker 组仍可 root 等价读取，未达到“仅节点进程”所需 |
| 密钥托管/生命周期 | CA 私钥与 node 私钥仍在同一治理面主机；未轮换、未吊销；证书默认 10 年；无密钥台账 |
| 职责分离 | 同一运维账号既部署又可通过 docker 读取/使用节点身份，无法分离“操作者”与“节点” |
| 审计与不可否认 | `subject=node.win.1` 不能证明请求来自节点本体；无法区分代操作 |
| 变更与证据 | `09f5cb8` 有迁移证据（sha/权限/残留/mTLS/health），但备份/快照/镜像层未扫描，历史 `/tmp` 副本仅隔离未销毁，密钥台账仍缺 |

### 3.5 风险评级

| 维度 | 评估 |
|---|---|
| 可能性 | **迁移前中高**（共享账号直接读 + `/tmp` 2 副本 + 多脚本）；**迁移后中**（root-only 阻断直接读，但 docker 组/`777`/备份/镜像层未清，且 `cocomao` 可 root 等价提权） |
| 影响 | **高**：可冒充 `node.win.1`，读取会话清单/Manifest，参与心跳/RIT/任务链路；CA 私钥同机，可签发新节点证书 |
| 综合 | **迁移前 High；迁移后 Medium-High，但在 A/C 完成前仍按 High 管理**；B-1 下一窗口前应有明确决策（轮换/秘管）或书面风险接受 |

---

## 4. 处置选项

### 选项 A（推荐）：迁移到节点 + 轮换 + 删除治理面副本

**目标态**：节点私钥只存在于 `node.win.1` 的 `C:\eaagp\secrets`（ACL 收紧）；治理面只保留 **CA 证书/节点证书公钥**（如需校验），不保留任何节点私钥；V3/V4/V6/V7 探针只在节点本机执行。

**步骤（建议，未执行）**：

1. **先只读盘点**：完成 §2 中仍标 `NOT RUN` 的 U4/U5/U6/U8，确认备份/快照/镜像层副本、进程参数、证书有效期、`cocomao` 持有人与 docker 组范围。U1–U3/U7 已由 `09f5cb8` 回答，但仍需独立复核。
2. **在节点本机生成新密钥对**（或使用节点 TPM/证书服务）：私钥不离开节点；用**经批准的现行信任链 CA**（企业 CA 或平台 CA，以治理面实际信任配置为准）签发新客户端证书，CN/SAN 保持 `node.win.1`。
3. **登记新指纹**：通过受控节点注册/轮换流程更新 `node.certificate_fingerprint`（不要直接 SQL 改；走治理 API/变更单）。
4. **验证新证书**：节点心跳、RIT 续期、会话发现（先 legacy，后 nodes）均正常；旧证书在治理面不再被接受（或按吊销流程处理）。
5. **切换探针路径**：V3/V4/V6/V7 改在节点本机执行；治理面脚本中的 `MTLS_DIR` 默认值改为“无节点私钥”，删除/禁用 `register-dsh-resource.sh` 的 base64 传参方式。
6. **安全删除治理面副本**：在确认无依赖后，删除 `/opt/eaagp/secrets/mtls/node.win.1.key`（`deploy/mtls` 已由 `09f5cb8` 清空私钥）；清理 `node-win.1-mtls.tar.gz`/`zip` 与 `quarantine-20261209` 中的历史副本；按备份留存策略处理历史备份/快照/镜像层（需 Human/DBA 批准，不能只删工作副本）。CA 私钥是否保留/离线由 SEC 单独决定。
7. **留证**：删除前后 `find`（只列文件名/权限，不读内容）、指纹变更、节点验证、审批记录、备份处置记录。

**优点**：符合“私钥只在节点”；消除共享账号读取面；审计可归因。  
**代价/风险**：需要节点侧配合与证书轮换窗口；旧证书/备份残留需一并处置；若步骤 3/4 失败，节点可能暂时无法认证（需保留回滚窗口与旧证书短期并行策略，但并行期要记录风险）。  
**建议**：作为**下一 B-1 窗口的前置**或独立变更；在完成前，不得再用治理面私钥执行任何探针。

### 选项 B（过渡）：收紧但不改变“治理面持有私钥”的事实（`09f5cb8` 已部分执行）

**目标**：在 A 完成前，把读取面压到最小，并留下书面例外。

**B 的完成度（按 `09f5cb8`）**：

| B 项 | 状态 |
|---|---|
| 私钥移到独立目录（`/opt/eaagp/secrets/mtls`）、目录 `700 root`、私钥 `600 root` | **已完成** |
| 原 `deploy/mtls` 清空私钥、仅留公钥（`755 root`） | **已完成** |
| 隔离 `/tmp` 2 份过期私钥副本（`quarantine-20261209`） | **已完成（未删除）** |
| 更新 9 个仓库脚本 + 1 个主机归档脚本引用 | **已完成**（需独立复核） |
| 删除 `node-win.1-mtls.tar.gz` / zip、禁止 `KEY_B64` base64 传参 | **未完成** |
| 对私钥读取加 `auditd`/访问审计 | **未完成** |
| 收紧 `/opt/eaagp/deploy` `777`、`/opt/eaagp` 属主、docker 组 | **未完成**（`09f5cb8` §8 列为 R1/R2/R6） |
| 书面例外（范围/到期/SEC 批准） | **未完成** |

**优点**：已把“`cocomao` 直接 `cat` 私钥”收紧为 root-only；原目录不再有私钥。
**代价**：仍是“节点身份可被治理面冒用”，**不满足**“私钥只在节点”原则；docker 组/`777`/备份/镜像层仍可提权或留存副本。
**结论**：`09f5cb8` 只是 B 的第一步；在 A 完成前可作为过渡，但必须有明确到期日、SEC 例外与剩余项清单，不能把“迁移完成”写成“A 完成”。

### 选项 C（目标态）：秘管/HSM + 短期证书

**目标**：私钥不落共享文件系统；由 OS 密钥库/TPM/HSM/Secrets Manager 持有；证书短 TTL、自动轮换；所有使用有审计。

**要点**：

- 节点侧：私钥存 Windows 证书存储/TPM，或由本地凭据代理代签；node-agent 只持有句柄/凭据引用。
- 治理面：只保留 CA 证书/信任链；不持有任何节点私钥；探针走节点本机。
- 轮换：短期客户端证书 + 自动续期；吊销/失效流程；密钥台账。
- 审计：每次签名/证书使用可追溯到进程/任务/人。

**优点**：长期合规、可扩展多节点。  
**代价**：需要架构改造与节点侧支持，非本窗口可完成；适合作为 B-1 后的独立安全项目。

### 选项 D（不推荐）：维持现状 + 书面风险接受

- 仅在 A/B/C 均不可行、且 Human/SEC 明确接受“治理面可冒充节点”的残余风险时考虑。
- 必须同时具备：共享账号人员清单、docker 组最小化、私钥访问审计、备份加密与访问控制、定期轮换、事件响应预案。
- **不建议**作为默认选项；B-1 的“节点身份”语义会因此长期失真。

### 选项对比

| 选项 | 是否满足“私钥只在节点” | 实施成本 | 残余风险 | 建议 |
|---|---|---|---|---|
| **A 迁移+轮换+删除** | **是** | 中（需节点/CA/窗口） | 低（旧证书/备份需处置） | **推荐，下一窗口前置** |
| B 过渡收紧（`09f5cb8` 部分执行） | 否 | 低-中 | 中（docker 组/`777`/备份仍可提权或留存） | 仅 A 未完成时的过渡；需 SEC 例外+到期+剩余项 |
| C 秘管/HSM | 是 | 高 | 低 | 目标态，独立项目 |
| D 现状接受 | 否 | 最低 | 高 | 不推荐 |

---

## 5. 建议决策（供 Human/SEC）

1. **批准 A 为处置方向**；`09f5cb8` 只是 B 的第一步（root-only + 目录迁移），**不等于 A**。在 A 完成前，**禁止**在治理面主机使用 `node.win.1.key` 执行任何 B-1 探针或“代节点”操作；V3/V4/V6/V7 若节点不可达，记 **NOT RUN**，不得用私钥替代。
2. **完成 B 的剩余项**：删除 `node-win.1-mtls.tar.gz`/zip 与 `quarantine` 副本（经批准）、禁止 `register-dsh-resource.sh` 的 `KEY_B64`、加 `auditd`、收紧 `/opt/eaagp/deploy` `777`、处理 `/opt/eaagp` 属主与 docker 组；B 的例外有效期不超过一个窗口，到期未转 A 则升级。
3. **SEC 裁定是否轮换 node 证书**：`cocomao` 可读窗口约 20 天（2026-11-19→2026-12-09）且有 2 份 `/tmp` 副本；若 SEC 不认为 `cocomao`/docker 组成员完全可信，应轮换 `node.win.1` 客户端证书。CA 私钥是否轮换/离线另立窗口（影响该 CA 签发的全部客户端证书）。
4. **B-1 下一窗口的 S0 口径**：探针只在节点本机；若 A 未完成，必须有 SEC 对“治理面仍存 node 私钥”的书面例外；未获例外 → 不开依赖节点身份的步骤（V3/V4/V6/V7/N1–N7），但可做不依赖节点身份的文档/构建前置。
5. **单独处理相邻发现**：`deploy/register-dsh-resource.sh` 与 `deploy/test-mtls-enroll.sh` 中存在硬编码的 `enr.` 开头 enrollment token（未验证是否仍有效）；建议 SEC 另立退役/轮换项。本复核**未**读取、未验证、未使用该 token。
6. **不直接 SQL 改指纹**：证书轮换必须走受控注册/变更流程，保留审计与回滚。

---

## 6. 本次未执行（必须保留）

- **本复核未删除/移动/复制/轮换**任何私钥或证书；未改 `mtls/` 权限/属主；未改 DB `node.certificate_fingerprint`；未改任何脚本；未在治理面或节点发起新的 mTLS 请求；未使用任何私钥执行探针。
- **`09f5cb8` 的迁移/收紧由另一变更执行**（[`mtls-key-custody-action-20261209.md`](mtls-key-custody-action-20261209.md)）；本文只引用其证据，**不把其执行算作本复核动作**，也未回退该提交。
- **仍 `NOT RUN`**：U4 备份/快照/镜像层扫描；U5 进程参数/环境检查；U6 证书实际有效期/轮换记录；U8 `cocomao` 持有人与 docker 组范围；A 的轮换、删除治理面副本、CA 私钥离线/HSM；`/opt/eaagp/deploy` `777` 与父目录归属收紧；quarantine/归档销毁。
- 本文的风险评级基于 2026-12-09 D-5 的**迁移前事实**、`09f5cb8` 的**迁移后证据**与仓库脚本的**静态代码事实**；未取证项均已标 `NOT RUN`，不得把推断写成实测。

## 7. 决策栏（留空，不代签）

| 角色 | 选择（☐） | 签名 / 工号 | 时间（CST） |
|---|---|---|---|
| Human（批准处置方向） | ☐ A 迁移+轮换+删除　☐ B 过渡收紧　☐ C 秘管/HSM　☐ D 现状接受 | __________________ | ____________ |
| SEC（风险/合规意见） | ☐ 同意 A　☐ 同意 B（附例外到期日）　☐ 其他：____________ | __________________ | ____________ |
| 节点侧 Ops（A 的节点配合） | ☐ 可执行　☐ 需另约窗口 | __________________ | ____________ |

> 本栏由本人填写；**本文件由 Agent 生成，不代签、不预填 PASS**。未完成选择前，不得执行删除/迁移/轮换。

## 8. 参考

- [mTLS 私钥驻留处置（`09f5cb8`，2026-12-09 14:19–14:23）](mtls-key-custody-action-20261209.md) 与 [`evidence/mtls-key-custody-20261209/`](evidence/mtls-key-custody-20261209/README.txt)
- [B-1 部署包](b-1-deploy-package.md) §8.1（节点侧 N1–N7）、§9.1（探针私钥边界）
- [B-1 执行证据（2026-12-09）](b-1-deployment-evidence-20261209.md) §8 D-5、§10 建议 5
- [节点侧 Ops 一页卡](b-1-node-side-ops-card.md)
- [P1-8b 节点包与令牌退役](p1-8b-node-pkg-and-token-retirement.md) §3.1（`C:\eaagp\secrets` 目标 ACL）
- [节点令牌卫生](node-token-hygiene.md)（共享账号与 ACL 的既有讨论）
- 代码：`deploy/setup-node-mtls.sh`、`deploy/register-dsh-resource.sh`、`deploy/p1-http-runtime-resolve-matrix.sh`、`deploy/test-mtls-enroll.sh`
