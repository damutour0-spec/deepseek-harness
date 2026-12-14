# 证据包：`CERT-ROT-20261212-01` 24h 聚合独立复算（QA/SEC）

- 复核会话：独立 **QA/SEC Agent**（只读 / 文档；未参与轮换执行）
- 采集时间：`2026-12-14T01:58Z–02:05Z`（CST 09:58–10:05）；服务器 `date -u` 复核 `2026-12-14T02:04:53Z`（CST `10:04:53+0800`）
- 采集位置：治理面主机 `cocomao@10.0.6.185`（`~/.ssh/eaagp_deploy`）
- 严格窗口：`[2026-12-12T07:03:38Z, 2026-12-13T07:03:38Z)`（`T_SWITCH = 2026-12-12T07:03:38Z`，即 CST 15:03:38 → 2026-12-13 15:03:38）
- 对应签认：[`../../cert-rot-24h-qa-sec-signoff-20261214.md`](../../cert-rot-24h-qa-sec-signoff-20261214.md)
- 边界：仅 `psql SELECT`、`docker logs/inspect`、`curl`、`ls/stat/sha256sum`；**未写库、未改 env/compose/policy、未重启、未部署、未删除/销毁任何文件**；未读取任何私钥或 token 内容（仅文件大小/权限/哈希）
- 敏感材料：本包**不含**口令、私钥或 token 内容；仅路径、权限、哈希与计数

## 文件清单

| 文件 | 内容 | 关键读数 |
|---|---|---|
| [`01-db-aggregates.txt`](01-db-aggregates.txt) | 严格 24h 窗口的 `authorization_decisions` / `runtime_audit_event` 聚合 | `mkt.session.node.list` **PERMIT=5763**、窗口内**无 DENY 行**、`mkt.session.list` **0 行**；心跳 8,627+8,627 全 PERMIT、max gap **15.091 s**、>120 s 断档 **0**；RIT 签发 52 次全 PERMIT；撤销审计 **0** |
| [`02-app-log-window.txt`](02-app-log-window.txt) | 严格 24h 窗口的治理面应用日志状态码 | 窗口 195,612 行；**5xx=0、503=0**；`200×97767 / 202×1 / 401×3 / 403×34 / 405×1`；全部 4xx 落在 `07:03:38.660Z–07:14:28.834Z`（窗口首个约 10m51s），其后无 4xx |
| [`03-node-state-and-rit.txt`](03-node-state-and-rit.txt) | 复核时点 `node` / `flt_dsh_resource` / health / 容器 / RIT scope | `revocation_epoch=2`、指纹 `E0:57:…:54:CA`（node 与 flt 一致）、`attestation_state=VALID`、healthz **200**、restart **0**；RIT 52 次中 `mkt.session.read` 缺失 **0**、`qms.tool.invoke` 缺失 **1**（仅 `07:18:54Z` 一次，D-11） |
| [`04-evidence-and-exposure-inventory.txt`](04-evidence-and-exposure-inventory.txt) | 服务器证据目录校验 + D-10 旧 key/旧证书清单 + D-14 暴露面 | 证据目录 `700 root:root`、8/8 `sha256sum -c` **OK**；`hourly/` 为 `755`、仅两个 **11 B 无效占位文件**；旧私钥哈希 `e30ea407…6ac6bcd` 共 **3 份**；旧 key 归档 `8426067…f52b9` 共 **2 份**（含 `/tmp` 644/664 世界可读）；旧公钥证书 `5f00218c…a5bf5` 共 **2 份** |

## 复现（只读）

```bash
W0='2026-12-12T07:03:38Z'; W1='2026-12-13T07:03:38Z'
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
  "select coalesce(environment->>'routeId','(none)'), decision, count(*) from authorization_decisions
   where decided_at >= '$W0' and decided_at < '$W1' group by 1,2 order by 3 desc;"
docker logs --since 1797059018 --until 1797145418 deploy-governance-1 2>&1 \
  | awk '{n++} /"statusCode":5[0-9][0-9]/{c++} END{print "lines="n" 5xx="c+0}'
sha256sum -c /opt/eaagp/evidence/CERT-ROT-20261212-01/SHA256SUMS   # 需 sudo（目录 700 root）
```

## 未覆盖 / 边界

- **节点本机**（`C:\eaagp\…`）本次不可达 → 旧 key 备份、`register.txt`/`apply-probe.txt`、节点侧 ACL、旧证书基线 200 原文（D-13）均**未独立复核**，需节点 Ops 补证。
- **Caddy 层 5xx**（502/504）不计入：Caddy 访问日志无 `status=` 字段；`5xx=0` 仅覆盖治理面应用层（沿用收窗证据 §4 口径）。
- **CA 级吊销/CRL/OCSP**：`CRL NOT AVAILABLE`（平台 CA 无 `openssl ca` database），本包不宣称已吊销。
- 本地无可用 SSH 之外的生产通道；本包所有数值均为**会话内实时只读查询输出**，不是对执行侧文档的复述。
