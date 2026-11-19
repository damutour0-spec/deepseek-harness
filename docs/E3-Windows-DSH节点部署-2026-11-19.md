# EAAGP E3：Windows DSH 节点部署指南（2026-11-19）

- 目标：在 Windows 机器上跑真实 DSH + node-agent，完成 E3-1~E3-3。
- 前提：治理服务 `https://eaagp.lcetron.com:4433` 已可用（企业微信登录已通）。

---

## 一、Windows 节点要求

| # | 要求 | 说明 |
|---|---|---|
| 1 | **系统** | Windows Server 2019+ / Windows 10/11（x64） |
| 2 | **Node.js** | **>= 20**（x64，官方安装包） |
| 3 | **DSH** | **`0.2.2-rc.1`**（Windows 版） |
| 4 | **网络** | 出站能访问 `eaagp.lcetron.com:4433` |
| 5 | **资源** | 4C8G 起，磁盘 100GB+ |
| 6 | **访问** | RDP 或 SSH（Win10+ 自带 OpenSSH） |
| 7 | **时间** | NTP 同步（`w32tm /resync`） |
| 8 | **账号** | 管理员（安装服务用） |

---

## 二、安装步骤

### 2.1 装 Node.js

1. 下载 Node.js 20 LTS x64 → 安装（勾选 Add to PATH）；
2. 验证：
   ```powershell
   node --version   # >= v20
   npm --version
   ```

### 2.2 安装 DSH

按 DSH 官方安装包安装，验证：

```powershell
dsh --version   # 应为 0.2.2-rc.1
```

### 2.3 网络验证（关键）

```powershell
Test-NetConnection eaagp.lcetron.com -Port 4433
Invoke-WebRequest https://eaagp.lcetron.com:4433/healthz -UseBasicParsing
# 预期：200
```

> 若不通：检查 Windows 防火墙出站 / 公司网络策略 / DNS。

### 2.4 部署 node-agent

```powershell
# 1. 放置 node-agent 目录（从 repo node-agent/ 复制）
#    例如 C:\eaagp\node-agent

# 2. 配置环境变量（或 .env）
$env:GOVERNANCE_API_URL = "https://eaagp.lcetron.com:4433"
$env:NODE_ID = "node.win.1"
$env:RESOURCE_ID = "dshres.win.1"
$env:SESSION_PROTOCOL_ENABLED = "true"
$env:NODE_PUBLIC_KEY_FILE = "C:\eaagp\keys\node-public.pem"

# 3. 启动
node C:\eaagp\node-agent\node-agent.mjs
```

> node-agent 是 Node.js ESM，跨平台；进程树清理已用 `taskkill`（Windows 兼容）。

### 2.5 注册 DSHResource

由 node-agent 发起（mTLS + Ed25519 挑战签名），或管理台「运行中心 → DSH 注册资源」查看。

**预期**：`registrationStatus=REGISTERED`、`attestationState=VALID`。

### 2.6 服务化（可选，推荐）

用 `nssm` 或任务计划程序把 node-agent 注册为服务：

```powershell
# nssm
nssm install EAAGP-NodeAgent "C:\Program Files\nodejs\node.exe" "C:\eaagp\node-agent\node-agent.mjs"
nssm set EAAGP-NodeAgent AppEnvironmentExtra "GOVERNANCE_API_URL=https://eaagp.lcetron.com:4433"
nssm start EAAGP-NodeAgent
```

---

## 三、E3 验证场景（Windows）

| # | 场景 | 怎么验 | 预期 |
|---|---|---|---|
| **E3-1** | 资源注册 | node-agent 启动 → 管理台看 DSH 资源 | REGISTERED + VALID |
| **E3-2** | 会话装载/Ready | 创建 Session → node-agent 取 Manifest → 装载 → 回传 Ready | Lease ACTIVE |
| **E3-3** | 真实任务 | 建 TaskRun → dispatch/start → DSH 执行 → complete | 结果投递 |
| **E3-4** | 企业微信登录 | 已通 | ✅ |
| **E3-5** | 撤权终止 | 撤销 Grant | 会话/任务终止 |
| **E3-6** | 断网 | 禁用网卡 / 断网 | `TERMINATED_UNCERTAIN` |

---

## 四、Windows 特有注意

| # | 点 |
|---|---|
| 1 | **防火墙**：出站 4433 放行；入站按需 |
| 2 | **杀软**：可能拦 node 进程/端口，需加白名单 |
| 3 | **路径**：用 `\` 或 `/` 均可（Node 兼容），避免中文路径 |
| 4 | **服务账户**：nssm 用有权限的账户跑 |
| 5 | **时间**：`w32tm /resync` 校时 |
| 6 | **证书**：若 mTLS，平台 CA 证书需导入 Windows 证书存储（或 node 用文件） |

---

## 五、你需要做（4 步）

| # | 步 | 说明 |
|---|---|---|
| 1 | 装 **Node.js 20+** | x64 官方包 |
| 2 | 装 **DSH 0.2.2-rc.1** | Windows 版 |
| 3 | 放 **node-agent** | 从 repo 复制 |
| 4 | 配环境变量 + 启动 | `GOVERNANCE_API_URL` 等 |

### 给我 3 个信息

| # | 信息 |
|---|---|
| 1 | **Windows 节点 IP + RDP/SSH** |
| 2 | **Node 版本 + DSH 版本**（`node -v` / `dsh --version`） |
| 3 | 节点能否访问 `eaagp.lcetron.com:4433`（`Test-NetConnection` 结果） |

> 拿到后我远程部署 node-agent + 跑 E3-1~E3-3。

---

## 六、一页清单

- [ ] Windows Server 2019+ / Win10/11
- [ ] Node.js >= 20
- [ ] DSH 0.2.2-rc.1
- [ ] 出站 4433 可达（`Test-NetConnection`）
- [ ] node-agent 目录
- [ ] 环境变量（GOVERNANCE_API_URL / NODE_ID / RESOURCE_ID）
- [ ] 启动 + 注册资源
