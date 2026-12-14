# GAPA-R2-02.NEGATIVE-TEST

实验室验证。没有改产品代码，没有把内容列加回可更新名单，没有连接生产。

基线是 `feat/eaagp001-ontology-skill` @ `ad3c9cd14c8200ae7c32e017e217f6d174ef974e`（PR #83 合并，含 v72 与 `eaagp_app`）。

## 命令

工作目录 `governance`。Node v24.19.0（`C:\Program Files\nodejs\node.exe`）。

```text
node --import tsx --test --test-reporter=spec --test-timeout=300000 test/gapa-r2-02-negative.test.mjs
```

退出码 0。1 pass / 0 fail。用例本身 6315 ms，进程 7231 ms。完整 stdout 在 [stdout.txt](./stdout.txt)。

同一 Node 下，在 `governance` 目录执行 `npx tsc -p tsconfig.json --noEmit`，退出码 0。全量 `npm test` 没有跑。

## 隔离库

测试自己拉起一次性 `postgres:16`，跑完 `docker rm -f`。镜像 `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97`，`postgres (PostgreSQL) 16.15 (Debian 16.15-1.pgdg13+2)`。库 `mfg_r202_neg`，用户 `mfg`，端口绑在 `127.0.0.1` 的空闲端口。容器名 `r202-neg-<pid>`。结束后 `docker ps -a --filter name=r202-neg` 为空。没有连接生产端口 5432。

迁移按登记表应用，应用 v72 前由 `ensureEaagpAppRole` 创建 `eaagp_app`（`NOLOGIN`）。负向语句在 `SET ROLE eaagp_app` 之后执行。`current_user=eaagp_app`，`session_user=mfg`，`rolsuper=false`，`rolcanlogin=false`，`rolbypassrls=false`。

## 权限与语句

`asset_version` 上 `eaagp_app` 的表级权限只有 `INSERT` 和 `SELECT`。列级 `UPDATE` 正好是 10 个投影列：`approval_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`eval_status`、`lifecycle_revision`、`lifecycle_state`、`lifecycle_state_at`、`replaced_by_version_id`、`status`。

未冻结行 `skill.neg.probe@0.1.0` 由 `eaagp_app` 插入，`lifecycle_state=DRAFT`。9 个内容列的 `UPDATE` 都是 `42501`，回滚后原值仍在。`DELETE` 是 `42501`，行还在。10 个投影列的 `UPDATE` 在同一事务里 `RETURNING` 读到新值，然后回滚。

三条冻结路径在这条 REVOKE 之后、连接角色仍是 `eaagp_app` 时 HTTP 200：

| 路径 | 版本 | lifecycle_state | 复算 content_digest |
|---|---|---|---|
| Context | `context.r2neg@1.0.0` | FROZEN | `sha256:a1181b1f68365f3edea0b8b5c83915d85d0d5c03df80ee93cef656bd2221096b` |
| Knowledge | `knowledge.r2neg@1.0.0` | FROZEN | `sha256:37812a0412eee92099b26746ee431ca9e44bb019322ea82ed643dc734340a9c8` |
| Tool | `tool.qms.search_quality_records@1.0.0` | FROZEN | `sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4` |

Tool 夹具先冻结其 MCP Server 版本 `mcp-server-qms@1.0.0`（同样 HTTP 200，`FROZEN`，digest `sha256:ab131ec1ae742bb5ee4d82d82657ec83a4ec21f749c136d890ee6268b2516fb5`）。Context 复算用 `contextProviderContentDigest`，Knowledge 用 `recomputeKnowledgeContentDigest`，Tool 与 MCP Server 用落库 `schema/deps/acl/source` 的 `digestContent`。复算值与库里的 `content_digest` 逐字相同。

这 4 条已冻结行的 9 个内容列 `UPDATE` 与 `DELETE` 也都是 `42501`。已冻结的 Context 行上，10 个投影列 `UPDATE` 同样成功并回滚。超级用户没有拿来充当负向通过条件。

清理：探测用的两条未冻结行由 `current_user=mfg`（`rolsuper=true`）`DELETE`，`rowCount=2`。冻结行随容器删除，没有用 `eaagp_app` 删除。

## DELETE FROM asset_version 扫描

`governance/test` 里只有这三处：

- `rs2-sharegrant-actions.test.mjs`：从池里取出一条连接，`RESET ROLE` 后删除。
- `p1-knowledge-index-build.test.mjs`：两处清理都先 `RESET ROLE`。该 `client` 是迁移所有者连接。
- `gapc-p0-01-release-authority.test.mjs`：种子清理先 `RESET ROLE`。

这三处没有在本机重跑。Windows 账户名会使 embedded-postgres 的 initdb 失败，而它们默认走 embedded-postgres。本次跑过的是上面的一次性 `postgres:16` 负向用例。
