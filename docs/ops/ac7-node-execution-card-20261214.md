# 任务卡：AC7 生产负向（node.win.1 本机执行）

- 执行：测试节点 Agent（管理员 PowerShell，**node.win.1 本机**）
- 见证：刘国良（admin 会话）、黄国庆 QA、SEC 观察
- 窗口：Owner 已批准**现在执行**
- 红线：私钥不出节点；token 不打印/不外发；不改生产配置；遇负向 2xx 立即 STOP

## 0. 前置确认（不做则停）
```powershell
Test-Path C:\eaagp\secrets\node.win.1.pem
Test-Path C:\eaagp\secrets\node.win.1.key
Test-Path C:\eaagp\secrets\server-ca.pem
Get-Content C:\eaagp\runtime\node-agent-resident-state.json -Raw
```
- 三个文件均 True
- `state.json` 的 `nodeId` 必须 = **node.win.1**
- **物理机 hostname 可以不同**（如 LAPTOP-…）；以逻辑 nodeId 为准

## 1. 下载脚本
```powershell
curl.exe -kL --fail -o C:\eaagp\ac7-node-mint-tokens.mjs https://eaagp.lcetron.com:4433/tools/b1/ac7-node-mint-tokens.mjs
curl.exe -kL --fail -o C:\eaagp\ac7-production-negative-probe.mjs https://eaagp.lcetron.com:4433/tools/b1/ac7-production-negative-probe.mjs
```

## 2. 节点身份签发测试 RIT（不打印 token）
```powershell
node C:\eaagp\ac7-node-mint-tokens.mjs
```
期望 5 行 `MINT_OK ...` + `TOKENS_FILE=C:\eaagp\tmp\ac7-tokens.json`
- 失败：`MINT_FAIL ...` → 停，上报
- **不要 `Get-Content` token 文件**

## 3. Dry-run
```powershell
node C:\eaagp\ac7-production-negative-probe.mjs --dry-run
```
- 记录 READY/BLOCKED 列表

## 4. 撤销 revokedGateway（由刘国良 admin 完成）
- 刘国良用 admin 会话调用 `POST /api/v1/runtime/identity/revoke`，body `{ "jti": "<revokedGateway jti>" }`
- 记录 HTTP、requestId、审计
- 节点 Agent 等待确认后继续

## 5. 正式负向
```powershell
node C:\eaagp\ac7-production-negative-probe.mjs `
  --base https://eaagp.lcetron.com:4433 `
  --cert C:\eaagp\secrets\node.win.1.pem `
  --key C:\eaagp\secrets\node.win.1.key `
  --ca C:\eaagp\secrets\server-ca.pem `
  --tokens C:\eaagp\tmp\ac7-tokens.json `
  --expect-mode enforce
```
- 退出码 0=全 MATCH；1=FAIL；2=STOP（负向 2xx）；64=BLOCKED；70=内部错误
- 任何 2xx 立即停

## 6. 证据保存
```powershell
$e = 'C:\eaagp\evidence\AC7-20261214'
New-Item -ItemType Directory -Force $e | Out-Null
# probe 输出（若未自动保存）重定向：
node C:\eaagp\ac7-production-negative-probe.mjs ... *> "$e\probe.log"
Get-Content C:\eaagp\runtime\node-agent-resident.out.log -Tail 50 > "$e\resident-tail.log"
Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem' | Select State > "$e\task-state.txt"
(Get-FileHash C:\eaagp\tmp\ac7-tokens.json -Algorithm SHA256).Hash > "$e\tokens.sha256"
Compress-Archive "$e\*" "$e.zip" -Force
(Get-FileHash "$e.zip" -Algorithm SHA256).Hash
```
- 证据目录/zip 只留 jti/exp/HTTP，**不得含 token/私钥**
- token 文件本身不复制进证据

## 7. 必须回传/上传
1. `MINT_OK` 5 行（jti/exp，无 token）
2. `--dry-run` READY/BLOCKED
3. probe 退出码 + 汇总（MATCH/FAIL/STOP/BLOCKED 数量）
4. 撤销结果：HTTP/requestId/审计
5. 证据 zip：
   - 上传到指定企业微信文件/共享盘
   - 回复：文件路径 + zip sha256
   - 同时贴关键文本（不含 token）
6. 节点状态：任务 State、心跳 age、日志无 `收敛失败`

## 8. 停止条件
- 负向返回 2xx
- 503 fail-closed（不算 PASS）
- 节点 drift / 心跳断 >5min
- token 文件权限异常/泄露迹象
- admin 撤销失败
→ 立即停、保留现场、上报 Owner

## 9. 边界
- 只跑负向/只读，不改配置/DB/policy
- 不切 `AUTHZ_PEP_MODE`、不开 `MARKET_*`
- PN-09/PN-12 保持 BLOCKED
- AC7-09 B-1 路由记 N/A，不写 PASS
- 不构成准入
