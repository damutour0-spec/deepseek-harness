# item 182 05c 归档命名冻结模板（2026-12-27）

- 状态：**TEMPLATE / DRAFT**。这是 PR #173 的受控取代规则，不是某一窗口的执行记录。
- 不修改、不覆盖、不删除 `evidence-20261226/` 与 `evidence-20261227/`。那两个目录里的 04/05/05b 与失败原件保持原样。
- 不称 item 182 已验证、不称 M4 PASS、不称准入。

## 1. 本模板取代的冲突

历史冻结文件互相冲突，且本模板**不回去改它们**：

| 历史位置（只读，不编辑） | 冲突句 | 本模板的取代规则 |
|---|---|---|
| `evidence-20261226/05b-final-freeze-closure-20261226.md` 约 L46 | 后续新窗口 PASS 证据再使用 `06-g1-baseline-pre-*` | **作废。** 新窗口不得再使用 `06-g1-baseline-pre-*`。 |
| `evidence-20261226/04-root-prep-repo-layout-window-paths-20261225.md` §9.3 | `06-baseline-pre-20261226` 与 `10-teardown-g3-baseline-post-20261226` | 那些名字只属于 2026-12-26 目录。新窗口用自己的日期目录。 |
| `evidence-20261226/05-final-freeze-closure-20261225.md` A4 | `06-baseline-pre-20261226` 与 `10-baseline-post-20261226` | 同上。G3 归档名用 `10-baseline-post-YYYYMMDD`，不要再写进旧日期。 |

`evidence-20261227/` 已按当日 SOP 落在独立目录。该目录同样冻结，不把其中的 `10-teardown-g3-baseline-post-20261227.*` 改名。

## 2. 每次窗口一个日期目录，且永不覆盖

1. 每个窗口只写入新的 `evidence-YYYYMMDD/`（YYYYMMDD 是该窗口的日期）。禁止把新证据写入已有日期目录。
2. 禁止覆盖、改名或删除已保留的失败原件与副本，至少包括：
   - `evidence-20261226/06-g1-baseline-pre-20261226.md`
   - `evidence-20261226/06-g1-baseline-pre.json`
   - `evidence-20261226/06-g1-baseline-pre.txt`
   - `evidence-20261226/06-g1-baseline-pre-FAIL-20261226.md`
   - `evidence-20261226/06-g1-baseline-pre-FAIL-20261226.json`
   - `evidence-20261226/06-g1-baseline-pre-FAIL-20261226.txt`
   - `evidence-20261226/` 内 04/05/05b 与其余原件
   - `evidence-20261227/` 内全部原件（含 D4 `pg_restore` 失败与 D5 mounts 误报）
3. 远端脚本在当次 `$LAB182_RUN_DIR/evidence/` 里仍写 `baseline-pre.json`、`baseline-mid.json`、`baseline-post.json`、`results.json`、`report.md`。这些是窗口临时文件。归档时**复制**到本节的日期文件名，不覆盖临时目录以外的旧文件。
4. 清理不得使用 `rm -rf /tmp/eaagp-lab182*`。该通配会一次删掉所有 `/tmp/eaagp-lab182*` 路径，包括当次窗口以外的目录。只在 `realpath` 确认等于当次 `$LAB182_RUN_DIR` 之后删除该精确路径。远端 `/tmp/eaagp-lab182-20261225-fail-g1/` 已于 2026-12-27 09:04 CST 在失败窗口清理中经 A/C 确认删除；本地 FAIL 副本仍在 `evidence-20261226/`，哈希未改。禁止通配删除的规则仍然有效。

## 3. 新窗口文件名

把 `YYYYMMDD` 换成当次窗口日期。不要复用 `06-g1-baseline-pre-*`，也不要把新的 post 证据写成 `10-teardown-g3-baseline-post-20261226` 或 `10-baseline-post-20261226`。

| 步骤 | 临时名（仅当次 RUN_DIR） | 归档名 |
|---|---|---|
| G1 baseline-pre | `baseline-pre.json` / `.txt` | `06-baseline-pre-YYYYMMDD.json` / `.txt` / `.md` |
| 阶段记录 | 窗口 SOP 自定 | `07-` 至 `09-` 前缀加 `-YYYYMMDD`，且只写在当次目录 |
| G3 baseline-post | `baseline-post.json` / `.txt` | `10-baseline-post-YYYYMMDD.json` / `.txt` / `.md` |
| teardown 核对 | 可选 `teardown-checks.txt` | `11-teardown-checks-YYYYMMDD.txt` |

同一窗口内若某步失败，失败原件保留在该日期目录，文件名追加 `-FAIL-` 与时间或序号（例如 `06-baseline-pre-FAIL-YYYYMMDD.*`）。下一次窗口换新的 `evidence-YYYYMMDD/`，不回头覆盖这次的 FAIL 原件。

## 4. 仍待 Owner / A/C

本模板不是窗口 05c 冻结记录。下一窗口的 05c 由 Owner 定日期（意向与 item 117 2B 错开）后再把当次文件名抄进窗口 SOP。在那之前，item 182 保持 NOT RUN。

## 5. D6 与下一窗口（05d 备注）

Caddy `client_auth { mode request; trust_pool ... }` 保持开启，并因此启用 strict SNI-Host。窗口健康检查、node-agent `CONTROL_PLANE` 与 runner 的控制面请求使用证书 SAN 匹配的名字：

```bash
curl --cacert "$LAB182_RUN_DIR/certs/ca.pem" "https://localhost:${LAB_CADDY_PORT:-14433}/healthz"
```

期望 HTTP 200。不要对 lab-caddy 使用 IP 字面 URL：那种请求没有 SNI，Caddy 返回 HTTP 421。宿主发布绑定仍是 `127.0.0.1`（caddy 与 postgres），隔离库连接 host 仍是 `127.0.0.1`。不要设置 `strict_sni_host off`，不要跳过证书校验，不要去掉 `client_auth`。

D2 条件 b、D3 `deploy-nats-1`、D5 mounts 集合比较口径不变。若 A/C PASS 之后 Owner 授权新的冻结，使用新的 `evidence-YYYYMMDD/`（05d 或 Owner 指定的日期）。不要改 `evidence-20261226/`、`evidence-20261227/`、`evidence-20261228/`，也不要改其中的封存哈希或 FAIL 原件。本次修订不执行 05d 重冻结，也不开新窗口。

## 6. D9 Step 4 顺序（06 归档名不变）

`06-baseline-pre-YYYYMMDD` 仍是 G1 归档名。窗口执行顺序在 node-agent 之前增加受控预登记。失败则不启动 node-agent，证据不写成 PASS。

```bash
LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/preregister-lab182-node.mjs --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 --evidence-dir "$LAB182_RUN_DIR/evidence"
cd "$LAB182_RUN_DIR/node-agent" && node node-agent.mjs
```

预登记只写隔离库三表，预期证据是 `$LAB182_RUN_DIR/evidence/node-prereg.json`。runner Step 6 继续幂等 upsert。完整说明见 [`item182-d7-d9-fix-and-node-agent-drift-assessment-20261227.md`](item182-d7-d9-fix-and-node-agent-drift-assessment-20261227.md)。
