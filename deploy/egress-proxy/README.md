# GW-02 egress proxy / 防火墙部署说明

- 状态：**PROPOSED / 配置说明**；真实代理/防火墙与网络验收 **NOT RUN**。
- 关联：TC-GW-01（策略面）、TC-GW-02（网络强制/DNS rebinding/MCP 接入）。
- 代码侧：`governance/src/gateway-policy.ts`（DNS 二次校验）、`bundles/permission-pep/mcp-gateway-guard.js`（MCP hook）。

## 1. Squid 样例

```bash
# 把 squid.conf / allowlist.txt 挂载到代理容器
docker run -d --name eaagp-egress \
  -p 3128:3128 \
  -v "$PWD/squid.conf:/etc/squid/squid.conf:ro" \
  -v "$PWD/allowlist.txt:/etc/squid/allowlist.txt:ro" \
  ubuntu/squid:latest
```

- `http_access deny all` 是默认拒绝；只有 `allowed_domains` 可出站。
- 节点/DSH 设置 `HTTP_PROXY` / `HTTPS_PROXY` 指向该代理；宿主防火墙默认拒绝直连出站。
- 代理转发前仍应调用治理面 `/gateway/egress/check`，按返回的 `pinnedIp` 连接（保留 Host/SNI）；仅靠 Squid 域名 ACL 不能防 check→connect 的 DNS rebinding。

## 2. 防火墙兜底（示例）

目标：只允许节点/DSH 访问 egress proxy，阻断其他出站。以下为思路，需按实际网段/端口落地：

```bash
# 示例（Linux nftables；必须在受控环境验证后再上生产）
nft add table inet eaagp_egress
nft add chain inet eaagp_egress out '{ type filter hook output priority 0; policy drop; }'
nft add rule inet eaagp_egress out oif lo accept
nft add rule inet eaagp_egress out ip daddr <EGRESS_PROXY_IP> tcp dport 3128 accept
nft add rule inet eaagp_egress out ct state established,related accept
```

> 不要在生产直接执行未验证的防火墙规则；规则错误会切断治理面/NATS/DB 连接。真实防火墙配置与回滚 **NOT RUN**。

## 3. DNS rebinding 二次校验（已实现）

`POST /gateway/egress/check` 现在：

1. 先做域名 allow/deny、字面量私网/元数据拒绝；
2. 对域名调用 `dns.lookup(all:true, verbatim:true)` 解析全部 A/AAAA；
3. 任一结果为私网/回环/链路本地/云元数据 → `EGRESS_DNS_PRIVATE_IP_DENIED`；
4. 解析失败/无结果 → `EGRESS_DNS_RESOLUTION_FAILED`；
5. 成功返回 `resolvedIps` 与 `pinnedIp`；调用方必须连接 `pinnedIp`，不能重新解析。

**未覆盖**：代理若忽略 `pinnedIp` 仍可被 rebinding；真实 DNS 攻击/多记录轮换/缓存投毒未实测（NOT RUN）。

## 4. MCP 强制接入（已实现）

`bundles/permission-pep` 的 `tools/pre-execute` 对 `mcp__<server>__<tool>`：

- 强制 `POST <gateway>/gateway/mcp/check`；
- 网关不可达/超时/非 2xx/`allowed!==true` → 拒绝（fail-closed）；
- 非 MCP 工具不触发；
- 配置 `mcpGateway.url` 或 `DSH_MCP_GATEWAY_URL`；
- 真实 DSH MCP 客户端端到端未实测（NOT RUN）。

## 5. NOT RUN 汇总

- 真实 Squid/防火墙部署与网络隔离；
- 真实 DNS rebinding 攻击与代理 pinnedIp 行为；
- 真实 DSH MCP 客户端端到端（PEP hook 单测通过）；
- 多节点/多租户网络策略验收。
