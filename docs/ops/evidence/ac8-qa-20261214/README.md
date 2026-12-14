# 证据包：AC8 生产回滚演练 QA/SEC 独立只读复核（2026-12-14）

- 复核会话：独立 **QA/SEC Agent**（只读 / 文档；未参与演练执行）
- 采集时间：`2026-12-14T03:05:51Z–03:07:24Z`（CST 11:05–11:07），即演练结束（02:58Z）后 **≈7–9 min**
- 采集位置：治理面主机 `cocomao@10.0.6.185`（`~/.ssh/eaagp_deploy`）
- 对应判定：[`../../ac8-qa-sec-ruling-20261214.md`](../../ac8-qa-sec-ruling-20261214.md)（AC8 `CONDITIONAL`；R1 `NOT ACCEPTED (config-level)` → 需补做行为证据）
- 边界：仅 `psql SELECT`、`docker logs/inspect`、`curl /healthz`、`sha256sum`、`ls`；**未写库、未改 env/compose/policy、未重启、未部署、未发生产业务请求、未删除任何文件**；未读取任何私钥或口令内容（仅文件哈希与权限）

## 文件清单

| 文件 | 内容 | 关键读数 |
|---|---|---|
| [`01-governance-window-evidence.txt`](01-governance-window-evidence.txt) | 演练窗口 `authorization_decisions` / `runtime_audit_event` / 治理面应用日志 | `mkt.session.node.list` 4/min 稳态在 **02:42 停止**（最后 `02:42:39.599Z`），仅 **02:58:17.642/.797/.932** 出现 3 条（0.3 s 内 = Phase B 手工探针）；**02:43–02:57 任意路由决策 0 行**；`mkt.session.list` 历史 **DENY/NO_ROLE_ASSIGNMENT 30,584**、最后一行 `2026-12-10T07:27:39Z`、今日 0 行；节点 RIT 签发 `02:43:05/02:45:26/02:55:08`（= R1 两次重启 + 恢复重启）；`runtime.node.heartbeat` 无 >30 s 断档（02:30 起 218 次，最后 `03:06:23Z`）；应用日志 legacy `/api/v1/market/sessions` **0 条**、`/api/v1/nodes/*/sessions` **3 条（02:58:17 探针）**、状态码 **625×200 + 2×403**、**5xx=0** |
| [`02-target-state-now.txt`](02-target-state-now.txt) | 恢复目标态只读快照 | 容器 `running restart=0 started=02:53:20Z`、image `a038a1f5…e4a3c2`、`rollback-b1=055be0b3…5e04ac46`、healthz **200**、migrations **70**；`policy` `#13`+`#19`（target=1）；node.win.1 `registered`/`revocation_epoch=2`/指纹 `E0:57:…:54:CA`（node=flt）/attestation `VALID`；`AUTHZ_PEP_MODE=<unset>`、`MARKET_*=<unset>`、`RUNTIME_IDENTITY_MODE=enforce`；`.env.prod` `b64e2353…efb688`、`compose.prod.yml` `e9bb19f5…9a6e38`（未漂移）；节点 session 轮询最后决策 **`02:58:17.932Z`**（02:55 起仅 3 条探针，**D-19**） |

## 复现（只读）

```bash
# 1) 窗口内逐分钟决策（D-16 / R1 行为）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
 "select to_char(date_trunc('minute', decided_at at time zone 'UTC'),'HH24:MI') m,
         coalesce(environment->>'routeId','(none)') r, decision, count(*)
  from authorization_decisions
  where decided_at >= '2026-12-14T02:30:00Z' and decided_at < '2026-12-14T03:12:00Z'
  group by 1,2,3 order by 1,2,3;"

# 2) R1 区间任意决策（02:43–02:57Z 期望 0 行 = 行为未发生）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
 "select coalesce(environment->>'routeId','(none)'), decision, count(*)
  from authorization_decisions
  where decided_at >= '2026-12-14T02:43:00Z' and decided_at < '2026-12-14T02:57:00Z'
  group by 1,2;"

# 3) legacy 路由历史基线（证明轮询无需业务 session）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
 "select decision, reason, count(*), min(decided_at), max(decided_at)
  from authorization_decisions where environment->>'routeId'='mkt.session.list'
    and decided_at >= '2026-11-30T00:00:00Z' group by 1,2;"

# 4) 节点 RIT 签发（节点重启时刻）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
 "select occurred_at from runtime_audit_event where action='runtime.identity.issue'
  and occurred_at >= '2026-12-14T02:40:00Z' order by 1;"

# 5) 节点心跳断档（liveness）
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
 "with h as (select occurred_at, lag(occurred_at) over (order by occurred_at) prev
   from runtime_audit_event where action='runtime.node.heartbeat'
    and occurred_at >= '2026-12-14T02:30:00Z')
  select prev, occurred_at, extract(epoch from (occurred_at-prev)) from h
   where prev is not null and extract(epoch from (occurred_at-prev)) > 30;"

# 6) 应用日志：legacy / nodes 请求与状态码
docker logs --since 2026-12-14T02:53:00Z deploy-governance-1 2>&1 | grep -cE '"url":"/api/v1/market/sessions'
docker logs --since 2026-12-14T02:53:00Z deploy-governance-1 2>&1 | grep -E '"url":"/api/v1/nodes/[^"]*/sessions'
docker logs --since 2026-12-14T02:53:00Z deploy-governance-1 2>&1 | grep -oE '"statusCode":[0-9]+' | sort | uniq -c

# 7) 恢复目标态（机械）
docker inspect deploy-governance-1 --format 'state={{.State.Status}} restart={{.RestartCount}} image={{.Image}}'
docker image inspect deploy-governance:rollback-b1 --format '{{.Id}}'
curl -s -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz
sha256sum /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml

# 8) D-19：节点 session 轮询是否恢复
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c \
 "select max(decided_at) from authorization_decisions where environment->>'routeId'='mkt.session.node.list';"
```

## 未覆盖 / 边界

- **节点本机**（`C:\eaagp\…`：实际 `RESIDENT_CONFIG`、任务、`resident.log`）不可达 → D-15/D-19 的**节点侧根因**未独立复核，须 Ops 回传脱敏原文。
- **R1 窗口应用日志不可回溯**：治理面容器于 02:52:34/02:53:04 两次 recreate，旧容器日志随容器删除；本文以**容器无关**的 `authorization_decisions`/`runtime_audit_event` 为准。
- **Caddy 访问日志**：窗口内 0 行（未输出），无法区分“未发”与“Caddy 拦截”；节点心跳/task 请求经同一 Caddy 正常到达，支持“未发”。
- **R3 时旧镜像 `nodes 404`**：不再二次回切镜像，无法独立复算（记录级）。
- **`authorization_decisions` 不存 HTTP 状态**：legacy 期望 `DENY/NO_ROLE_ASSIGNMENT`（shadow 下 HTTP 200），**DENY ≠ R1 失败**。
- **5xx=0 仅治理面应用层**；Caddy 层 502/504 不计（沿用既有口径）。
- 本包所有数值为**会话内实时只读查询输出**，不是对执行侧文档的复述。
