# EAAGP 企业微信 OAuth 部署配置（lcetron.com）

- 域名：**`lcetron.com`**，使用子域名 **`eaagp.lcetron.com`**（推荐）。
- 目标：`https://eaagp.lcetron.com` 提供管理台 + 治理 API + 企业微信 OAuth 回调。
- 前置：DNS 可解析、80/443 可达、企业微信企业后台权限。

---

## 1. DNS（必须）

| 记录 | 类型 | 值 |
|---|---|---|
| `eaagp.lcetron.com` | **A** | 治理服务所在服务器的**公网 IP** |

> 若有 CDN/负载均衡，用 CNAME 指向；确保 80/443 对公网开放（Let's Encrypt 验证需要 80）。

验证：

```powershell
nslookup eaagp.lcetron.com
```

## 2. HTTPS 反向代理（Caddy，自动证书）

仓库已提供：`deploy/Caddyfile.lcetron`。

### 2.1 用 Docker 起 Caddy

在 `deploy/docker-compose.yml` 追加（或单独 compose）：

```yaml
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile.lcetron:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
      - ../console/dist:/srv/console:ro
    depends_on:
      - governance
volumes:
  caddy-data:
  caddy-config:
```

> 管理台先构建：`cd console && npm run build` → 产物 `console/dist`。

### 2.2 或裸机装 Caddy

```powershell
caddy run --config deploy/Caddyfile.lcetron
```

> Caddy 会自动向 Let's Encrypt 申请 `eaagp.lcetron.com` 证书（需 80 端口可达 + DNS 已解析）。

## 3. 企业微信后台配置（必须）

| 位置 | 填什么 |
|---|---|
| 企业微信管理后台 → 应用管理 → 自建应用 → **网页授权及JS-SDK → 可信域名** | `eaagp.lcetron.com`（**不带 `https://`、不带路径**） |
| 同一应用 → **企业可信IP** | 治理服务/服务器的**出口公网 IP** |
| 应用 → 可见范围 | 需登录的用户/部门 |

> 可信域名**必须**有 HTTPS 证书（Caddy 已自动提供）。

## 4. 环境变量（治理服务）

```ini
# governance/.env 或 docker-compose environment
WECOM_CORP_ID=ww<企业ID>
WECOM_CORP_SECRET=<应用Secret>          # 只放密钥管理，不入仓库
WECOM_AGENT_ID=<应用AgentId>
AUTH_REDIRECT_URI=https://eaagp.lcetron.com/auth/wecom/callback
AUTH_COOKIE_SECURE=true
AUTH_DISABLED=false
JWT_SECRET=<强随机，32+ 字节>
```

> `docker-compose.yml` 里 `AUTH_DISABLED: "${AUTH_DISABLED:-false}"` 默认 false；生产不要设 true。

## 5. 验证流程

```powershell
# 1. DNS
nslookup eaagp.lcetron.com

# 2. HTTPS 证书
curl.exe -I https://eaagp.lcetron.com/healthz

# 3. OAuth 入口（浏览器打开）
#    https://eaagp.lcetron.com/auth/wecom/login
#    预期：302 → open.weixin.qq.com 授权页 → 回调 /auth/wecom/callback → { token, userId }

# 4. 用 token 调 API
curl.exe -H "Authorization: Bearer <token>" https://eaagp.lcetron.com/auth/me
```

## 6. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `ERR_SSL_UNRECOGNIZED_NAME_ALERT` | 无 HTTPS 服务/证书 | 先起 Caddy；确认 DNS 已解析 |
| 证书申请失败 | 80 未开放 / DNS 未生效 | 检查 80 端口、DNS、防火墙 |
| 企业微信「可信域名不合法」 | 带了 `https://` 或路径 | 只填 `eaagp.lcetron.com` |
| 回调 401 `wecom_not_configured` | 环境变量缺 | 检查 4 个 WECOM/URI 变量 |
| 回调 401 `invalid_or_reused_oauth_state` | state 过期/重放 | 重新走 `/auth/wecom/login` |
| 登录后无权限 | 用户未分配角色/租户 | 补 `role_assignment` + `user_tenants` |

## 7. 一期边界

- 企业微信 OAuth 属于 **E3 真实环境**；本地可先用 `AUTH_DISABLED=true` 跳过。
- 企业 CA **一期不适用**（平台 CA）。
- 生产跑 E3 需 H-SEC-08 批准的测试窗口。

---

## 8. 一页清单

- [ ] DNS：`eaagp.lcetron.com` → 公网 IP
- [ ] 80/443 对公网开放
- [ ] `cd console && npm run build` 生成 `dist`
- [ ] Caddy 起在 80/443（自动证书）
- [ ] 企业微信后台：可信域名 `eaagp.lcetron.com` + 可信 IP
- [ ] `.env`：WECOM_CORP_ID / SECRET / AGENT_ID / AUTH_REDIRECT_URI / AUTH_COOKIE_SECURE=true
- [ ] 验证 `https://eaagp.lcetron.com/auth/wecom/login`
