# mTLS 私钥保管复核：`/opt/eaagp/deploy/mtls/` 驻留 `node.win.1` 私钥

- 复核对象：治理面主机 `10.0.6.185`（EAAGP）上的 `/opt/eaagp/deploy/mtls/`，以及仓库/脚本中对节点 mTLS 私钥的引用路径。
- 触发：2026-12-09 B-1 部署窗口 **D-5**（[执行证据](b-1-deployment-evidence-20261209.md) §8）：该目录存有 `node.win.1.pem`（**664**）与 `node.win.1.key`（**600 `cocomao`**），证书指纹与 DB `node.certificate_fingerprint` 一致；窗口内曾用该私钥在治理面主机执行 V3 节点身份探针（curl 8.5.0/OpenSSL，预检 200）。
- 本文性质：**只做风险分析与处置选项；不执行迁移、删除、轮换、改权限、改 DB、改脚本、改生产。**
- 关联：[B-1 部署包](b-1-deploy-package.md) §8.1/§9.1、[节点侧 Ops 一页卡](b-1-node-side-ops-card.md)、[B-1 执行证据](b-1-deployment-evidence-20261209.md) D-5。

> **一句话结论：节点私钥不应存在于治理面主机。** 当前 `600 cocomao` 在文件模式上不是“所有人可读”，但属主是**共享运维账号**，且该账号具备 SSH/部署路径与 docker 组能力；任何能使用该账号或该主机 docker 权限的人都可以读取私钥并**以 `node.win.1` 身份**发起 mTLS 请求。该状态削弱节点身份的唯一性与审计不可否认性，建议按 **A（迁移到节点 + 轮换 + 删除副本）** 处置，B 仅作过渡，C 为目标态。

---

## 1. 已确认事实（2026-12-09 取证）

| # | 事实 | 证据/来源 | 确定性 |
|---|---|---|---|
| 1 | `/opt/eaagp/deploy/mtls/node.win.1.key` 存在，mode **600**，owner **`cocomao`** | D-5；[执行证据](b-1-deployment-evidence-20261209.md) §8 | **已实测（只读）** |
| 2 | `/opt/eaagp/deploy/mtls/node.win.1.pem` 存在，mode **664** | 同上 | **已实测（只读）** |
| 3 | 该证书指纹与 DB `node.certificate_fingerprint` 一致（`C3:2B:8A:1F:…:CE:6A`） | 同上；§2 基线 | **已实测（只读）** |
| 4 | 2026-12-09 窗口用该私钥在治理面主机执行 V3 节点身份探针（403 `ACTION_DENIED`/`NO_MATCHING_POLICY`） | D-5；§5.3 V3/G7 | **已实测** |
| 5 | `deploy/setup-node-mtls.sh` 在 `/opt/eaagp/deploy/mtls` 生成 `eaagp-ca.key`、`node.win.1.key`、`node.win.1.pem`，并把 **`node.win.1.key` 打进 `node-win.1-mtls.zip`** 分发 | 仓库脚本 | **代码事实** |
| 6 | 多个脚本从该目录（或同义路径）读取节点私钥：`test-mtls-enroll.sh`、`test-mtls-clean.sh`、`test-list-sessions.sh`、`probe-e02.sh`、`probe-artifact.sh`、`run-e3-5.sh`、`p1-http-runtime-resolve-matrix.sh`、`register-dsh-resource.sh` | 仓库脚本 `grep` | **代码事实** |
| 7 | `register-dsh-resource.sh` 把 `node.win.1.key` **base64** 后通过 `docker exec -e KEY_B64=…` 传入容器 | `deploy/register-dsh-resource.sh` 第 8/11 行 | **代码事实** |
| 8 | 部分脚本默认路径写作 `/opt/eaagp/secrets/mtls/`（`register-dsh-resource.sh`、`p1-http-runtime-resolve-matrix.sh`），与 D-5 实测的 `/opt/eaagp/deploy/mtls/` **不是同一路径** | 仓库脚本 | **代码事实；第二副本是否存在未取证** |
| 9 | `setup-node-mtls.sh` 生成节点证书/CA 默认 **`-days 3650`（10 年）**，脚本无轮换/吊销逻辑 | `deploy/setup-node-mtls.sh` 第 12/25 行 | **代码事实** |

## 2. 未取证 / 必须补的只读事实（NOT RUN）

以下各项**本次未执行**，处置前必须由 Ops 在治理面主机只读补齐：

| # | 待确认 | 建议命令（只读） | 为什么重要 |
|---|---|---|---|
| U1 | `/opt/eaagp/deploy/mtls/` 目录权限、属主、ACL | `stat -c '%a %U:%G %n' /opt/eaagp/deploy/mtls`；`getfacl -p /opt/eaagp/deploy/mtls` | 目录可穿越/可列目录会扩大读取面 |
| U2 | `/opt/eaagp/secrets/mtls/` 是否存在第二份 node 私钥 | `find /opt/eaagp -xdev -type f \( -name 'node.win.1.key' -o -name '*.key' \) -printf '%m %u:%g %p\n' 2>/dev/null` | 脚本引用了两个路径；可能有第二副本 |
| U3 | 同目录是否存在 `eaagp-ca.key`（CA 私钥） | `test -f /opt/eaagp/deploy/mtls/eaagp-ca.key && stat -c '%a %U:%G %n' /opt/eaagp/deploy/mtls/eaagp-ca.key` | CA 私钥可签发新节点证书，影响面远大于单节点密钥 |
| U4 | 私钥是否进入过备份/快照/证据包 | 只读检查 `/opt/eaagp/backups`、`/opt/eaagp/evidence`、VM 快照清单；`grep -R` 只查文件名不读内容 | 备份会扩大泄露面与留存周期 |
| U5 | 私钥是否在进程参数/环境中可见 | 窗口内 `ps -eo pid,user,args \| grep -E 'KEY_B64\|node.win.1.key'`（只读，避免打印值） | `docker exec -e` 的 base64 可能出现在 `ps`/审计/容器配置 |
| U6 | 私钥生成时间、证书有效期、上次轮换时间 | `openssl x509 -in …pem -noout -dates -fingerprint -sha256`；文件 mtime | 判断是否长期未轮换、是否需立即失效 |
| U7 | 哪些生产脚本仍依赖该路径 | 只读 `grep -R "/opt/eaagp/deploy/mtls\|/opt/eaagp/secrets/mtls" /opt/eaagp/deploy` | 删除前必须解除依赖，避免断链 |
| U8 | `cocomao` 的实际持有人/登录方式/是否共享 | `getent passwd cocomao`、`last`、SSH `authorized_keys`（只读、不打印密钥） | 决定“600 到底保护了谁” |

> 在上述事实未补齐前，**不得**直接删除或移动私钥；也不得把“600 看起来没问题”当作合规结论。

---

## 3. 风险分析

### 3.1 违反“私钥只在节点”的托管原则

- 节点 mTLS 私钥是 `node.win.1` 的**身份锚点**：治理面用它把请求识别为已登记节点，进而决定心跳、RIT 签发、任务轮询、会话发现/回传等权限。
- 该私钥的合法位置应只有节点本机受限目录（P1-8b 目标：`C:\eaagp\secrets`，ACL 收紧；见 [`p1-8b-node-pkg-and-token-retirement.md`](p1-8b-node-pkg-and-token-retirement.md) §3.1）。
- 治理面主机上的副本使“节点身份”**不再唯一**：治理面上任何能读到该文件的人都可以构造与节点完全相同的 mTLS 请求。审计里 `subject=node.win.1` 无法区分“节点自身”与“持有副本的运维/攻击者”，**不可否认性被破坏**。
- 该副本的存在也意味着节点证书轮换不能只换节点：必须同时清理治理面副本，否则旧私钥仍可冒用。
- 证书/CA 默认 **10 年**有效且脚本无轮换/吊销逻辑（`-days 3650`）；一旦私钥泄露，暴露窗口接近证书全生命周期，不能依赖“自然过期”兜底。

### 3.2 `600 cocomao` 的真实问题：属主是共享运维账号，不是权限位

- `600` 在文件模式上只允许 owner 读写，**不是 world-readable**；单纯说“600 太宽”不准确。问题在于 **owner 是 `cocomao`**：
  - `cocomao` 是部署/运维共享账号，持有 `~/.ssh/eaagp_deploy` 的人即可登录；
  - 该账号在 docker 组（历史证据：`cocomao` + docker group，见 [`ap-1-deploy-package.md`](ap-1-deploy-package.md) 的只读基线说明；[`c1-b-readonly-clearance-20261207.md`](c1-b-readonly-clearance-20261207.md) 亦以 `cocomao@10.0.6.185` + docker 只读为入口）；docker 组等价于主机 root 级能力，`600` 挡不住“能 `docker exec` 的人”；
  - 多人/多 Agent 共用同一账号时，**无法按人归因**，也无法做最小权限审批。
- 因此风险不是“其他 Unix 用户能读”，而是“**共享账号的持有人 + docker 组 + SSH 私钥持有人**都能读”，且没有 per-person 审计。
- 证书 `.pem` 为 664 本身不是私钥泄露（证书是公开物），但会暴露节点 id/有效期/指纹，便于定向攻击；目录若可列，攻击者可发现私钥文件名。

### 3.3 代码路径放大了暴露面

| 路径 | 风险 |
|---|---|
| `setup-node-mtls.sh` | 在治理面生成 **CA 私钥** + 节点私钥，并把节点私钥打进 `node-win.1-mtls.zip` 分发；zip 若遗留在主机/备份/下载目录，等于多份私钥 |
| `register-dsh-resource.sh` | 将私钥 base64 后通过 `docker exec -e KEY_B64=…` 传入容器；宿主机 `ps`、docker 审计、shell 历史/日志可能记录该参数，属于**私钥进入进程参数**的高风险路径 |
| `p1-http-runtime-resolve-matrix.sh` | 默认 `MTLS_DIR=/opt/eaagp/secrets/mtls`，说明生产矩阵脚本预期“治理面持有节点私钥”；该预期本身需要废止 |
| `test-*.sh` / `probe-*.sh` / `run-e3-5.sh` | 把“从治理面以节点身份发请求”固化为常规测试路径，容易在排障中反复使用/复制 |
| 备份/快照 | 主机级备份、VM 快照、`/opt` 归档会连同私钥一起留存，删除工作副本后仍可能从备份恢复 |

### 3.4 合规映射（原则层，不引用具体条款号）

| 原则 | 当前状态的差距 |
|---|---|
| 最小权限 | 私钥读取权绑定共享账号 + docker 组，超出“仅节点进程”所需 |
| 密钥托管/生命周期 | 无私钥专用保管、无轮换记录、无失效/吊销流程；CA 私钥可能与节点私钥同目录 |
| 职责分离 | 同一运维账号既部署又持有节点身份，无法分离“操作者”与“节点” |
| 审计与不可否认 | `subject=node.win.1` 不能证明请求来自节点本体；无法区分代操作 |
| 变更与证据 | 私钥副本未纳入资产清单/密钥台账；未记录复制、使用、备份范围 |

### 3.5 风险评级

| 维度 | 评估 |
|---|---|
| 可能性 | **中高**：共享账号 + docker 组 + 多脚本引用 + 可能的第二副本/备份 |
| 影响 | **高**：可冒充 `node.win.1`，读取会话清单/Manifest，参与心跳/RIT/任务链路；若 CA 私钥同目录，可签发新节点证书 |
| 综合 | **高风险（High）**；在 B-1 下一窗口前应有明确处置或书面风险接受 |

---

## 4. 处置选项

### 选项 A（推荐）：迁移到节点 + 轮换 + 删除治理面副本

**目标态**：节点私钥只存在于 `node.win.1` 的 `C:\eaagp\secrets`（ACL 收紧）；治理面只保留 **CA 证书/节点证书公钥**（如需校验），不保留任何节点私钥；V3/V4/V6/V7 探针只在节点本机执行。

**步骤（建议，未执行）**：

1. **先只读盘点**：完成 §2 的 U1–U8，确认所有副本、依赖脚本、备份/快照范围、CA 私钥是否存在。
2. **在节点本机生成新密钥对**（或使用节点 TPM/证书服务）：私钥不离开节点；用企业 CA 签发新客户端证书，CN/SAN 保持 `node.win.1`。
3. **登记新指纹**：通过受控节点注册/轮换流程更新 `node.certificate_fingerprint`（不要直接 SQL 改；走治理 API/变更单）。
4. **验证新证书**：节点心跳、RIT 续期、会话发现（先 legacy，后 nodes）均正常；旧证书在治理面不再被接受（或按吊销流程处理）。
5. **切换探针路径**：V3/V4/V6/V7 改在节点本机执行；治理面脚本中的 `MTLS_DIR` 默认值改为“无节点私钥”，删除/禁用 `register-dsh-resource.sh` 的 base64 传参方式。
6. **安全删除治理面副本**：在确认无依赖后，删除 `/opt/eaagp/deploy/mtls/node.win.1.key` 及可能的 `/opt/eaagp/secrets/mtls/node.win.1.key`；清理 `node-win.1-mtls.zip`；按备份留存策略处理历史备份/快照（需 Human/DBA 批准，不能只删工作副本）。
7. **留证**：删除前后 `find`（只列文件名/权限，不读内容）、指纹变更、节点验证、审批记录、备份处置记录。

**优点**：符合“私钥只在节点”；消除共享账号读取面；审计可归因。  
**代价/风险**：需要节点侧配合与证书轮换窗口；旧证书/备份残留需一并处置；若步骤 3/4 失败，节点可能暂时无法认证（需保留回滚窗口与旧证书短期并行策略，但并行期要记录风险）。  
**建议**：作为**下一 B-1 窗口的前置**或独立变更；在完成前，不得再用治理面私钥执行任何探针。

### 选项 B（过渡）：立即收紧，但不改变“治理面持有私钥”的事实

**目标**：在 A 完成前，把读取面压到最小，并留下书面例外。

**可做的收紧（未执行）**：

- 目录 `700 root:root`（或 `700` 专用账号），私钥 `600` 且属主改为**专用、非共享**账号；`cocomao` 仅通过受控 `sudo`/包装脚本使用，不能直接 `cat`。
- 把 `mtls/` 移出 `/opt/eaagp/deploy/`（部署目录会被源码同步、备份、打包），迁到独立受控目录。
- 删除 `node-win.1-mtls.zip`；禁止 `register-dsh-resource.sh` 的 `KEY_B64` 方式；脚本改为从代理/本地 socket 取签名，不取私钥。
- 对私钥文件加 `auditd`/文件访问审计；记录每次读取（谁、何时、哪个进程）。
- 书面登记例外：范围、原因、有效期（建议 ≤1 个窗口）、补偿控制、SEC/Human 批准；到期必须转 A。

**优点**：可快速降低“随手可读/被 `ps` 看到”的风险。  
**代价**：仍是“节点身份可被治理面冒用”，**不满足**“私钥只在节点”原则；只是过渡。  
**结论**：仅在 A 无法在下一窗口前完成时采用，且必须有明确到期日与 SEC 例外。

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
| B 过渡收紧 | 否 | 低-中 | 中（仍可冒用） | 仅 A 未完成时的过渡，需 SEC 例外+到期 |
| C 秘管/HSM | 是 | 高 | 低 | 目标态，独立项目 |
| D 现状接受 | 否 | 最低 | 高 | 不推荐 |

---

## 5. 建议决策（供 Human/SEC）

1. **批准 A 为处置方向**；在 A 完成前，**禁止**在治理面主机使用 `node.win.1.key` 执行任何 B-1 探针或“代节点”操作；V3/V4/V6/V7 若节点不可达，记 **NOT RUN**，不得用私钥替代。
2. **先做 B 的即时收紧**（目录/属主/删除 zip/禁用 `KEY_B64`），作为 A 完成前的补偿；B 的例外有效期不超过一个窗口，到期未转 A 则升级。
3. **把“私钥副本清理”纳入 B-1 下一窗口的 S0 前置**：未完成 A 或未获 SEC 书面例外 → 不开窗（或窗口只做不依赖节点身份的部分）。
4. **单独处理相邻发现**：`deploy/register-dsh-resource.sh` 与 `deploy/test-mtls-enroll.sh` 中存在硬编码的 `enr.` 开头 enrollment token（未验证是否仍有效）；建议 SEC 另立退役/轮换项。本复核**未**读取、未验证、未使用该 token。
5. **不直接 SQL 改指纹**：证书轮换必须走受控注册/变更流程，保留审计与回滚。

---

## 6. 本次未执行（必须保留）

- **未删除/移动/复制/轮换**任何私钥或证书；未改 `mtls/` 权限/属主；未改 DB `node.certificate_fingerprint`；未改任何脚本。
- **未**在治理面或节点发起新的 mTLS 请求；未使用任何私钥执行探针。
- **未**完成 §2 的 U1–U8 只读盘点；**未**确认 `/opt/eaagp/secrets/mtls/` 是否存在第二副本；**未**确认 `eaagp-ca.key` 是否存在；**未**扫描备份/快照；**未**检查进程参数/历史记录。
- 本文的风险评级基于 2026-12-09 D-5 的**已确认事实**与仓库脚本的**静态代码事实**；未取证项均已标 `NOT RUN`，不得把推断写成实测。

## 7. 决策栏（留空，不代签）

| 角色 | 选择（☐） | 签名 / 工号 | 时间（CST） |
|---|---|---|---|
| Human（批准处置方向） | ☐ A 迁移+轮换+删除　☐ B 过渡收紧　☐ C 秘管/HSM　☐ D 现状接受 | __________________ | ____________ |
| SEC（风险/合规意见） | ☐ 同意 A　☐ 同意 B（附例外到期日）　☐ 其他：____________ | __________________ | ____________ |
| 节点侧 Ops（A 的节点配合） | ☐ 可执行　☐ 需另约窗口 | __________________ | ____________ |

> 本栏由本人填写；**本文件由 Agent 生成，不代签、不预填 PASS**。未完成选择前，不得执行删除/迁移/轮换。

## 8. 参考

- [B-1 部署包](b-1-deploy-package.md) §8.1（节点侧 N1–N7）、§9.1（探针私钥边界）
- [B-1 执行证据（2026-12-09）](b-1-deployment-evidence-20261209.md) §8 D-5、§10 建议 5
- [节点侧 Ops 一页卡](b-1-node-side-ops-card.md)
- [P1-8b 节点包与令牌退役](p1-8b-node-pkg-and-token-retirement.md) §3.1（`C:\eaagp\secrets` 目标 ACL）
- [节点令牌卫生](node-token-hygiene.md)（共享账号与 ACL 的既有讨论）
- 代码：`deploy/setup-node-mtls.sh`、`deploy/register-dsh-resource.sh`、`deploy/p1-http-runtime-resolve-matrix.sh`、`deploy/test-mtls-enroll.sh`
