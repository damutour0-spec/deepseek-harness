# TC-GW-01 QA P1 修复证据（SSRF / Docker lock）

- 日期：2026-11-13
- 任务：TC-GW-01（网关出站/MCP 白名单 + DSH 版本锁定）
- 触发：独立 QA FAIL，[run-gw-sec-acceptance.md](../qa/run-gw-sec-acceptance.md) §3/§4
- 状态：**SUBMITTED_FOR_REVIEW（P1 修复）**；未 commit/push，未声称 QA/Human 验收通过
- 范围：只修 GW 两项 P1（P1-1/P1-2）及证据一致性（P2-6）；未改 SEC/RUN/其他模块代码

## 1. 修复项

### P1-1 SSRF：IPv4-mapped IPv6 私网/元数据地址绕过

**根因**：WHATWG URL 将 `[::ffff:127.0.0.1]` 规范化为 `::ffff:7f00:1`，原 `PRIVATE_HOST_PATTERNS` 只匹配字面 `::ffff:127.*` 等点分形式，十六进制形式未命中。

**修复**（`governance/src/gateway-policy.ts`）：
- 新增 `ipv4MappedToIpv4(host)`：将 IPv4-mapped IPv6 归一化为 IPv4；
  - 支持 `::ffff:7f00:1` / `0:0:0:0:0:ffff:7f00:1`（十六进制）；
  - 支持 `::ffff:127.0.0.1` / `0:0:0:0:0:ffff:127.0.0.1`（点分）；
- `isPrivateHost` 先归一化再按 IPv4 私网规则判定（含 127/8、10/8、172.16/12、192.168/16、169.254/16、100.64/10、0.0.0.0）；
- 覆盖 QA 四个探针：`::ffff:7f00:1`、`::ffff:ac10:1`、`::ffff:a00:1`、`::ffff:a9fe:a9fe`；
- 公网 mapped 地址（如 `::ffff:8.8.8.8`）不会被误判为私网，是否放行仍由 allow/deny/default 决定。

### P1-2 Docker 运行镜像缺少 `config/dsh-version.lock`

**根因**：`COPY config ./config` 只在 build stage；runtime stage 只复制 `dist`/`public`，`registerGateway` 启动加载 lock 即 ENOENT。

**修复**（`governance/Dockerfile`）：
```dockerfile
COPY --from=build /app/dist ./dist
COPY --from=build /app/config ./config
COPY public ./public
```
- 运行镜像现在包含 `/app/config/dsh-version.lock`；`dsh-version-policy.ts` 默认路径 `../config/dsh-version.lock`（dist → /app/config）可读。
- 静态检查 Dockerfile；**真实 `docker build/run` 未执行（NOT RUN）**。

### P2-6 证据一致性

- 当前工作树 lock = **0.2.2-rc.1**（SEC/GW 协同更新；本卡未擅自改锁；lock note 记录 Human 2026-11-13 方案 A）。
- `node-agent/config.env.example`、`resident.env.example` 均为 `0.2.2-rc.1`；`dsh-version-lock.test.mjs` 断言其与 GW lock 一致（实际运行 env 文件被 gitignore，CI 校验 tracked example）。
- 本证据文件、`deploy/README-gateway-policy.md`、`governance/.env.example` 已同步到 0.2.2-rc.1；Dockerfile 描述与真实行为一致。

## 2. 变更文件（本次修复）

| 文件 | 变更 |
|---|---|
| `governance/src/gateway-policy.ts` | 新增 IPv4-mapped 归一化与私网判定 |
| `governance/test/gateway-policy.test.mjs` | 新增 P1-1 回归测试（4 个 QA 地址 + 完整/点分写法 + allow-all 场景） |
| `governance/Dockerfile` | runtime stage 增加 `COPY --from=build /app/config ./config` |
| `deploy/README-gateway-policy.md` | 版本状态/证据更新 |
| `governance/.env.example` | DSH_VERSION 注释更新 |
| `governance/scripts/assert-dsh-version.mjs` | 注释/路径修正 |
| 本文件 | 重写为当前实现与证据 |

## 3. 验证

环境：Windows 11 / Node v24.19.0（`C:\Program Files\nodejs\node.exe`）。

```powershell
cd governance
& 'C:\Program Files\nodejs\node.exe' node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# exit 0

& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/gateway-policy.test.mjs test/gateway-enforcement.test.mjs test/dsh-version-lock.test.mjs
# tests 25 / pass 25 / fail 0（当前工作树含 GW-02 DNS 测试；P1 修复时为 20）
```

覆盖新增：
- `ipv4MappedToIpv4` 四类地址与完整/点分写法；
- `egress.default=allow + allow:*` 下四个 mapped 私网/元数据地址仍被拒绝（`EGRESS_PRIVATE_NETWORK_DENIED`）；
- 公网 `::ffff:8.8.8.8` 不被误判私网；
- Docker runtime stage 必须 `COPY --from=build /app/config ./config`（P1-2 回归断言）。

版本断言：

```powershell
cd governance
node --import tsx scripts/assert-dsh-version.mjs
# lock=0.2.2-rc.1；无 DSH_VERSION，exit 0

$env:DSH_VERSION='0.2.2-rc.1'; node --import tsx scripts/assert-dsh-version.mjs
# PASS DSH_VERSION_MATCH；exit 0

$env:DSH_VERSION='0.2.1-rc.3'; node --import tsx scripts/assert-dsh-version.mjs
# FAIL DSH_VERSION_MISMATCH；exit 1（预期，锁已更新）
```

Dockerfile 静态检查：
- build stage 与 runtime stage 均出现 `COPY ... config ./config`；
- 运行镜像路径 `/app/config/dsh-version.lock` 与 `dist/dsh-version-policy.js` 的 `../config` 解析一致。

## 4. 审计（不变）

允许/拒绝均写 `authz_log`（`gateway.egress` / `gateway.mcp` / `gateway.dsh-version`）；审计写入失败 → 503 fail-closed。

## 5. NOT RUN

- 真实 `docker build` / `docker run` 与容器内启动验证（本机未执行 Docker 构建）。
- 真实 egress proxy/防火墙、DNS 解析后 IP 二次校验、MCP 客户端强制接入。
- 真实 PostgreSQL 写 `authz_log`（路由测试仍用 fake pool）。
- 全量 governance 测试；QA 报告指出当前工作树 8 个失败来自并行 TC-RUN-03，不在本卡范围。
- QA 复验与 Human/Manager 验收。

## 6. 回滚

- 回滚 `gateway-policy.ts` / 测试 / Dockerfile 即可；无 Migration。
- 不建议放宽策略文件默认值规避问题；默认 deny 与私网强制拒绝是安全边界。

## 7. 结论

- P1-1：已修复，QA 四个 mapped 地址在 allow-all 场景下均被拒绝，新增回归测试。
- P1-2：已修复 runtime stage 复制 config；静态路径与启动加载逻辑一致；真实容器启动待 QA 复验。
- P2-6：证据/部署文档/版本注释已同步到当前 lock 0.2.2-rc.1。
- 结论仅为 P1 修复提交，等待 QA 复验；不代表 QA/验收通过。
