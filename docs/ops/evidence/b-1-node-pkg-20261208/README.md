# B-1 C-8 节点包 `1.0.0-p1-25-b1` 构建 / 校验 / 发布证据（2026-12-08）

- 状态：**LAB / BUILT / VERIFIED 15/15 / PUBLISHED**；**未部署节点**（生产节点仍为 `1.0.0-p1-24`）
- 对应门禁：[`sec-qa-b-1-deploy-review.md`](../../sec-qa-b-1-deploy-review.md) §7 **C-8**；部署包 [`b-1-deploy-package.md`](../../b-1-deploy-package.md) §2.3 / §2.5
- 执行时间：2026-12-08 13:45–13:55 CST（Asia/Shanghai）
- 执行环境：Windows / pwsh 7；Node **`C:\Program Files\nodejs\node.exe` v24.19.0**（PATH 默认 `node` 为 v16.13.1，**不可用**）；Git 2.55.0.windows.3
- 边界：**未部署节点、未改节点配置、未部署治理面镜像、未写数据库、未改 env/compose**；仅构建机 + 已授权的 SSH/HTTPS 发布通道（`/opt/eaagp/console/dist/tools/`）

> **一句话：p1-25-b1 已从 `HEAD=00dc624` 的干净树构建（payload 树与 `R=0235596` 逐字节一致），zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb` / 207,318 B，`verify-node-pkg` 15/15 PASS、确定性重建同 sha、node-agent 全量 298/298 PASS；已发布到控制台 `/tools/` 并经 HTTP 200 / `application/zip` / 字节一致复核。节点升级与 `RESIDENT_CONFIG` 取证未执行。**

---

## 1. 源与可追溯性

| 项 | 值 |
|---|---|
| 构建基线 `HEAD` | `00dc6248a4fbf95118be20725e2688b982a9b3e0`（`docs/d-h-erp-ssh-rotation-runbook`） |
| 候选发布源 `R` | `023559646a5d08848d5ffab9f74d8485a2ffe953`（`origin/integration/eaagp-20261207`） |
| `9cdcdf0`（B-1）/ `c96a532`（F1–F3）⊆ HEAD | 是（`git merge-base --is-ancestor` 均 exit 0） |
| `HEAD:node-agent` tree | `45e623147495147d281ae7129ab191825ae80260` |
| `R:node-agent` tree | `45e623147495147d281ae7129ab191825ae80260`（**与 HEAD 相同**） |
| `HEAD:bundles` / `R:bundles` tree | `76204147f7e6dcd6df6b0dc9c9b908542cdb2261`（**相同**） |
| 打包源 | `git worktree add --detach .tmp/worktrees/c8-node-pkg-00dc624 00dc624`（干净检出，未跟踪文件不入包） |

结论：节点包 payload 只来自 release 级代码；`node-agent/` 与 `bundles/` 的树与 `R` 完全一致，因此在 `R` 上重建应得到同一 sha（构建器声明确定性归档，本证据 §4 已复验）。

## 2. 构建命令与产物

```powershell
# 仓库根目录；从干净检出构建，输出到主工作区 deploy/dist
& "C:\Program Files\nodejs\node.exe" `
  ".tmp\worktrees\c8-node-pkg-00dc624\deploy\pkg\build-node-pkg.mjs" `
  --version 1.0.0-p1-25-b1 --out-dir "E:\work\deepseek harness\deploy\dist" --json
```

| 产物 | 值 |
|---|---|
| zip | `deploy/dist/eaagp-node-pkg-1.0.0-p1-25-b1.zip` |
| **zip sha256** | **`da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`** |
| **zip size** | **207,318 B** |
| 文件数 | 72 payload 文件（归档共 74 条目 = 72 + `INSTALL.txt` + `MANIFEST.json`） |
| payload 字节 | 509,601 B |
| payloadDigest | `sha256:8e97ac33eddc0bec8903765cc91ec15de906288127b7cbfc0aa5cc1b1611d385` |
| secret scan | **0 findings**（72 文件全部扫描） |
| 兄弟产物 | `eaagp-node-pkg-1.0.0-p1-25-b1.manifest.json`（14,013 B）、`eaagp-node-pkg-1.0.0-p1-25-b1.sha256`（100 B） |

原始输出：[`build.json`](build.json)。

**B-1 内容核对（从归档内文件读取，非工作区）**：

| 文件 | 标记 | 次数 |
|---|---|---|
| `node-agent/session-client.mjs` | `nodeSessions` | 2 |
| `node-agent/session-client.mjs` | `pendingRoute` | 9 |
| `node-agent/node-agent.mjs` | `SESSION_PENDING_ROUTE` | 1 |
| `node-agent/config.env.example` | `SESSION_PENDING_ROUTE` | 1 |

**已知标注差异（不阻断）**：`MANIFEST.components.nodeAgent.version` = `1.0.0-p1-24`（构建用 `--version` 覆盖包版本，未改源码 `node-agent/package.json`）。发布物身份以 **zip sha256 + `MANIFEST.package.version=1.0.0-p1-25-b1` + `session-client.mjs` 的 B-1 标记** 为准；消除该标注差异须另立 `package.json` 版本提交，不在本窗口夹带。

## 3. 校验 `verify-node-pkg` 15/15

```powershell
& "C:\Program Files\nodejs\node.exe" deploy\pkg\verify-node-pkg.mjs `
  "deploy\dist\eaagp-node-pkg-1.0.0-p1-25-b1.zip"
```

| # | 检查 | 结果 |
|---|---|---|
| 1 | `archive-readable` | PASS（74 entries，sha 同 §2） |
| 2 | `no-duplicate-entries` | PASS |
| 3 | `manifest-present` | PASS（`eaagp.node-pkg-manifest/v1`，`1.0.0-p1-25-b1`） |
| 4 | `manifest-schema` | PASS |
| 5 | `manifest-file-count` | PASS（72） |
| 6 | `install-present` | PASS |
| 7 | `no-extra-entries` | PASS |
| 8 | `payload-present` | PASS（72/72） |
| 9 | `payload-digest` | PASS（size + sha256 逐文件） |
| 10 | `manifest-payload-digest` | PASS |
| 11 | `deterministic-archive` | PASS（固定 1980-01-01、无 extra） |
| 12 | `no-credential-files` | PASS（无 `.jwt/.pem/.key/.p12/.env`/备份） |
| 13 | `no-secret-content` | PASS（74 条目 0 findings） |
| 14 | `sibling-manifest` | PASS（archive sha256/size 匹配） |
| 15 | `sibling-manifest-payload` | PASS（文件清单一致） |

最终行：`verify-node-pkg: PASS`，exit 0。原始输出：[`verify.txt`](verify.txt)。

## 4. 确定性复验

同源、同参数再构建一次（输出到独立目录）：

```
zipSha256 = da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb
zipSize   = 207318
```

与首次构建 **逐字节相同**，满足“可复现归档”声明。

## 5. node-agent 全量测试

```powershell
cd node-agent
& "C:\Program Files\nodejs\node.exe" --test "test/*.test.mjs"
```

| 项 | 值 |
|---|---|
| tests | **298** |
| pass | **298** |
| fail / cancelled / skipped / todo | 0 / 0 / 0 / 0 |
| duration | 34,359.9 ms |
| exit code | 0 |

原始摘要：[`node-agent-test.txt`](node-agent-test.txt)。full suite 覆盖 session-client（含 B-1 `pendingRoute` 用例）、rit、session-protocol、artifact/ontology/qms、transport、startup-resilience 等 43 个测试文件。

## 6. 发布与 HTTP 复核

**服务器路径**：`/opt/eaagp/console/dist/tools/`（Caddy `deploy-caddy-1` 的 `/srv/console` 挂载源实测 = `/opt/eaagp/console/dist`）。

| 文件 | 字节 | 属主/权限 |
|---|---|---|
| `eaagp-node-pkg-1.0.0-p1-25-b1.zip` | 207,318 | `cocomao:cocomao` 644 |
| `eaagp-node-pkg-1.0.0-p1-25-b1.manifest.json` | 14,013 | `cocomao:cocomao` 644 |
| `eaagp-node-pkg-1.0.0-p1-25-b1.sha256` | 100 | `cocomao:cocomao` 644 |

服务器侧 sha：`da353ff1…67ccb  /opt/eaagp/console/dist/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip`（与构建机一致）。

**HTTP 复核（URL `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip`）**：

| 来源 | HTTP | Content-Type | 字节 | 下载 sha256 |
|---|---:|---|---:|---|
| 服务器本机 `curl -kI` | **200**（HTTP/2） | `application/zip` | 207,318（`content-length`） | — |
| 服务器本机 `curl -k` | **200** | `application/zip` | 207,318 | `da353ff1…67ccb` |
| 本机 Windows `curl.exe` | **200** | `application/zip` | 207,318 | `da353ff1…67ccb` |

- 服务器下载体与 `/opt/eaagp/console/dist/tools/` 的已安装文件 **`cmp` 逐字节一致**（`BYTE_IDENTICAL=yes`）。
- 兄弟产物：`…manifest.json` → 200 `application/json` 14,013 B；`…sha256` → 200 100 B（Caddy 无专门 MIME，响应无 `content-type`）。
- 原始输出：[`http-verify-server.txt`](http-verify-server.txt)、[`http-verify-local.txt`](http-verify-local.txt)。

## 7. C-8 验收对照

| C-8 要求 | 状态 | 证据 |
|---|---|---|
| 构建 `1.0.0-p1-25-b1` | **DONE** | §2 |
| `verify-node-pkg` | **DONE 15/15** | §3 |
| 发布到 `/opt/eaagp/console/dist/tools/` | **DONE** | §6 |
| zip sha 回填部署包 §2.3 | **DONE**（见 `b-1-deploy-package.md` §2.3/§2.5） | 部署包 |
| `curl -I` 200 / Content-Length | **DONE** | §6 |
| 记录 `RESIDENT_CONFIG` 实际路径 | **NOT RUN** | 需在生产节点 `node.win.1` 上执行（本机无 `C:\eaagp`；本会话未接触生产节点），由 Ops 在窗口前补；部署包 §4.4/§5.3 已给出取值命令 |

## 8. 未做 / 限制（必须保留）

- **未部署节点**：未下载/解包到生产节点、未改 `C:\eaagp`、未改 `resident.env`/`config.env`、未停/启 `MfgDshNodeAgentSystem`、未设置 `SESSION_PENDING_ROUTE`。
- **未部署治理面**：未构建/替换镜像、未写 `policy`、未改 `.env.prod`/compose、未重启容器。
- **未在治理面或节点制造请求**（除 HTTP 静态文件 GET）；未跑生产 SQL。
- 发布使用既有授权 SSH 通道（`cocomao@10.0.6.185`，`/opt/eaagp/console/dist/tools/` 为 777，未用 sudo），仅新增 3 个静态文件；**未删除/覆盖任何既有包**。
- 本证据是**构建/校验/发布**证据，**不是**节点切换验收（N1–N7）或 24h 观测证据；`AUTHZ_PEP_MODE` 仍 unset、`RUNTIME_IDENTITY_MODE=enforce` 未变。
