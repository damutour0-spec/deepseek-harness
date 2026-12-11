# 节点侧 Ops 一页卡：`node.win.1` 客户端证书轮换

> **窗口：2026-12-12（周六）14:00–15:30 CST ｜ `CERT-ROT-20261212-01` ｜ 状态：`PREPARED / NOT RUN`**
>
> 本卡**未执行**任何签发/切换/替换/RIT bump；2026-12-11 晚亦未执行。Owner 最终决定 **A：窗口保持 2026-12-12 14:00–15:30 CST**，原 9 项条件全部保留（见[执行确认单](node-cert-rotation-confirmation-20261212.md)）；窗口前须先由刘国良在 **12-12 13:45 CST 前**恢复节点心跳，否则 S0。任何一步不符期望 → 按 §7/§8 停止/回滚，不“跳过验证”。
> 配套方案（步骤编号 P0–P7、R1–R3 原文）：[`node-cert-rotation-plan.md`](node-cert-rotation-plan.md)（§6 执行、§7 回滚）。

## 0. 红线与边界

1. **新私钥只在节点本机生成/保存**；治理面只收 CSR（公钥）。不得把 `node.win.1.key`、新 key、`enrollment token`、`resident.env` 全文复制到治理面、聊天、工单、证据包或命令历史。
2. 只换**客户端叶证书（同一 `EAAGP Platform CA`）**；不改 Caddy trust_pool、不改服务端证书、不改 policy/env/compose、不部署治理面、不重启 `deploy-governance-1`/`deploy-caddy-1`。
3. **不生成/不读取 CA 私钥**；CA 签发在治理面 root 下执行，只记录权限/serial/指纹。
4. **CRL/OCSP 不存在**：旧证书只有**运行期失效**（DB 指纹切换后 `401 node_certificate_not_enrolled`）；禁止写“已吊销/CRL 已发布”。

## 1. 前置（缺一不开窗）

| # | 前置 | 判定 | 负责人 |
|---|---|---|---|
| 1 | Human 书面批准窗口/范围/RIT bump/销毁时点 | 有签字或书面指令 | Human |
| 2 | 节点侧 Ops 现场（管理员 PowerShell）+ 具名见证人 | 两人在场，私钥不出节点 | 节点 Ops + 见证人 |
| 3 | RIT bump 预授权（`POST /api/v1/runtime/identity/revoke`，`epoch 1→2`） | 书面批准；未批则跳过并登记残余风险 | Human / 治理面管理员 |
| 4 | 旧证书失效确认 | 开窗前旧证书基线 `200` 且**未** CA 吊销；切换后 `401` | 节点 Ops + 见证人 |
| 5 | `CRL NOT AVAILABLE` 接受 | Human 书面接受“CA 级吊销本窗口不可执行” | Human |
| 6 | 证据封存就绪 | 节点 `Administrators/SYSTEM`；治理面 `700 root:root`；`SHA256SUMS` | 双方 |

**基线事实（2026-12-11 只读复核）**：节点 `1.0.0-p1-25-b1`；`SESSION_PENDING_ROUTE=nodes`；`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；旧指纹 `C3:2B:8A:1F:91:3F:A2:94:FE:1A:5E:91:09:48:CF:E2:E5:48:52:CF:F7:DD:92:A5:37:65:8C:F1:5E:3A:CE:6A`；旧 serial `44D0…7064`；`revocation_epoch=1`。

## 2. 变量（节点，管理员 PowerShell，同一会话执行）

```powershell
$ErrorActionPreference = 'Stop'
$WINDOW = 'CERT-ROT-20261212-01'
$E  = "C:\eaagp\evidence\$WINDOW"
$R  = "C:\eaagp\secrets\$WINDOW"
$BK = "C:\eaagp\backups\$WINDOW"
New-Item -ItemType Directory -Force $E,$R,$BK | Out-Null
foreach ($d in @($E,$R,$BK)) { icacls $d /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null }

$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\secrets\resident.env' }
$getEnv = { param($f,$k) $l=(Select-String -Path $f -Pattern "^$k=" | Select-Object -First 1); if($l){$l.Line.Substring($k.Length+1)}else{$null} }
$CERT = & $getEnv $cfg 'MTLS_CLIENT_CERT_FILE'; if (-not $CERT) { $CERT = 'C:\eaagp\secrets\node.win.1.pem' }
$KEY  = & $getEnv $cfg 'MTLS_CLIENT_KEY_FILE';  if (-not $KEY)  { $KEY  = 'C:\eaagp\secrets\node.win.1.key' }
$CA   = & $getEnv $cfg 'MTLS_CA_FILE';          if (-not $CA)   { $CA   = 'C:\eaagp\secrets\server-ca.pem' }
$TOKEN_FILE = "$R\enrollment-token.txt"
$openssl = (Get-Command openssl.exe -ErrorAction SilentlyContinue).Source
if (-not $openssl) { $openssl = 'C:\Program Files\Git\usr\bin\openssl.exe' }
if (-not (Test-Path $openssl)) { throw 'OPENSSL_NOT_FOUND' }
"CERT=$CERT`nKEY=$KEY`nCA=$CA`nCFG=$cfg" | Tee-Object "$E\p0-paths.txt"
```

## 3. 预检（只读；P0）

```powershell
# 3.1 任务与进程（只允许 1 个活动任务）
$tasks  = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$active = @($tasks | Where-Object { $_.State -in @('Running','Ready') })
if ($active.Count -ne 1) { throw "P0_ACTIVE_TASK_COUNT=$($active.Count) -> STOP" }
$TASK = $active[0].TaskName; "TASK=$TASK" | Tee-Object "$E\p0-task-name.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId | Tee-Object "$E\p0-processes.txt"

# 3.2 旧证书元数据必须 = DB 旧指纹；key/cert 成对
& $openssl x509 -in $CERT -noout -subject -issuer -serial -dates -fingerprint -sha256 |
  Tee-Object "$E\p0-cert.txt"
& $openssl x509 -in $CERT -noout -text |
  Select-String -Pattern 'DNS:|IP Address|TLS Web Client Authentication' |
  Tee-Object "$E\p0-cert-ext.txt"
Get-Item $CERT,$KEY,$CA | Select-Object FullName,Length,LastWriteTime | Tee-Object "$E\p0-files.txt"
icacls $KEY  | Tee-Object "$E\p0-acl-key.txt"
icacls $CERT | Tee-Object "$E\p0-acl-cert.txt"
w32tm /query /status | Tee-Object "$E\p0-time.txt"
```

**判定**：指纹 = `C3:2B:8A:…:CE:6A`；`$CA` 是**服务端** CA（DigiCert/`server-ca.pem`），**不是** `eaagp-ca.pem`；`$KEY` 仅 SYSTEM/Administrators/服务账号可读；否则先修 ACL/停止。

```powershell
# 3.3 备份（旧 cert/key + resident.env；私钥哈希不回传）
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item $CERT "$BK\node.win.1.pem.$stamp" -Force
Copy-Item $KEY  "$BK\node.win.1.key.$stamp" -Force
Copy-Item $cfg  "$BK\resident.env.$stamp"   -Force
foreach ($f in @("$BK\node.win.1.pem.$stamp","$BK\node.win.1.key.$stamp","$BK\resident.env.$stamp")) {
  (Get-FileHash $f -Algorithm SHA256).Hash | Add-Content "$BK\backup.sha256"
}
icacls $BK /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
"STAMP=$stamp" | Tee-Object "$E\p0-stamp.txt"
```

> `backup.sha256` 含私钥哈希，**只留节点** `$BK`；不得回传治理面/聊天。

## 4. 生成新 key + CSR（节点；P1）

```powershell
& $openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$R\node.win.1.new.key"
& $openssl req -new -key "$R\node.win.1.new.key" `
  -subj '/CN=node.win.1/O=EAAGP-Node' `
  -addext 'subjectAltName=DNS:node.win.1,IP:0.0.0.0' `
  -out "$R\node.win.1.new.csr"
& $openssl req -in "$R\node.win.1.new.csr" -noout -verify -subject | Tee-Object "$E\p1-csr-verify.txt"
& $openssl req -in "$R\node.win.1.new.csr" -noout -text |
  Select-String -Pattern 'Subject:|DNS:' | Tee-Object "$E\p1-csr-subject.txt"
Get-FileHash "$R\node.win.1.new.csr" -Algorithm SHA256 | Tee-Object "$E\p1-csr.sha256"
icacls "$R\node.win.1.new.key" /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
```

> SAN 沿用旧证书 `DNS:node.win.1,IP:0.0.0.0`（`node.win.1.ext`）。CSR 只含公钥，可经受控通道送治理面；**key 留在 `$R`**。

## 5. 治理面 CA 签发（`cocomao@10.0.6.185`，sudo；P2）

```bash
W='CERT-ROT-20261212-01'; GW=/opt/eaagp/evidence/$W
sudo install -d -m 700 -o root -g root "$GW" "$GW/from-node" "$GW/new"
sudo cp -p /path/to/node.win.1.new.csr "$GW/new/node.win.1.new.csr"   # 受控通道送入
sudo openssl req -in "$GW/new/node.win.1.new.csr" -noout -verify -subject
sudo openssl req -in "$GW/new/node.win.1.new.csr" -noout -text | grep -E 'Subject:|DNS:|IP Address'
sudo cp -p /opt/eaagp/deploy/mtls/eaagp-ca.srl "$GW/eaagp-ca.srl.before"
sudo openssl x509 -req -in "$GW/new/node.win.1.new.csr" \
  -CA /opt/eaagp/secrets/mtls/eaagp-ca.pem -CAkey /opt/eaagp/secrets/mtls/eaagp-ca.key \
  -CAserial /opt/eaagp/deploy/mtls/eaagp-ca.srl -days 365 -sha256 \
  -extfile /opt/eaagp/deploy/mtls/node.win.1.ext -out "$GW/new/node.win.1.new.pem"
sudo openssl verify -CAfile /opt/eaagp/secrets/mtls/eaagp-ca.pem "$GW/new/node.win.1.new.pem"
sudo openssl x509 -in "$GW/new/node.win.1.new.pem" -noout \
  -subject -issuer -serial -dates -fingerprint -sha256 -ext extendedKeyUsage
sudo sha256sum "$GW/new/node.win.1.new.pem" "$GW/new/node.win.1.new.csr" | sudo tee "$GW/new.sha256"
```

**判定**：`verify` OK；新 serial **大于且不等于**旧 serial `44D0…7064`；新指纹 ≠ 旧指纹；`CA:FALSE` + `TLS Web Client Authentication`；`notAfter` 记录。任一不符 → **S2**，不发证。

**证书回传节点后先校验（P3，仍不切换）**：

```powershell
Get-FileHash "$R\node.win.1.new.pem" -Algorithm SHA256 | Tee-Object "$E\p3-new-cert.sha256"
& $openssl x509 -in "$R\node.win.1.new.pem" -noout -subject -issuer -serial -dates -fingerprint -sha256 |
  Tee-Object "$E\p3-new-cert.txt"
```

哈希必须等于治理面 `$GW/new.sha256`；Subject/Issuer/serial 与签发输出一致。**不要**用节点 `$CA`（服务端 CA）验证客户端叶证书（链验证已在治理面 P2 完成）。

## 6. 切换（P4）

### 6.1 停 resident（`T_STOP`）

```powershell
Stop-ScheduledTask -TaskName $TASK; Start-Sleep -Seconds 5
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 3
$still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
if ($still.Count -gt 0) { throw 'P4_PROCESSES_REMAIN' }
"T_STOP_UTC=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))" | Tee-Object "$E\p4-stop.txt"
```

### 6.2 人类管理员签发一次性 token（治理面；TTL 900s）

```bash
ADMIN_JWT='<人类管理员短期 token；勿打印、勿入 history>'
umask 077; install -d -m 700 "$HOME/cert-rot"
curl -sS -X POST https://eaagp.lcetron.com:4433/api/v1/enrollment-tokens \
  -H "Authorization: Bearer $ADMIN_JWT" -H "content-type: application/json" \
  -d '{"nodeId":"node.win.1","tenantId":"tenant-a","ttlSeconds":900}' \
  -o "$HOME/cert-rot/token.json"
node -e 'const p=process.env.HOME+"/cert-rot/token.json";const j=require(p);require("fs").writeFileSync(process.env.HOME+"/cert-rot/enrollment-token.txt",j.token,{mode:0o600});console.log("EXPIRES_AT="+j.expiresAt)'
# 经受控一次性通道把 enrollment-token.txt 交付节点 $TOKEN_FILE；不得打印 token 值
```

### 6.3 新证书 + token 注册（切 DB 指纹；节点）

先把 §10 的 `rotate-register.mjs` 保存到 `$R\rotate-register.mjs`，再执行：

```powershell
& 'C:\Program Files\nodejs\node.exe' "$R\rotate-register.mjs" `
  --cert "$R\node.win.1.new.pem" --key "$R\node.win.1.new.key" `
  --token-file $TOKEN_FILE --ca $CA --url 'https://eaagp.lcetron.com:4433' `
  --node 'node.win.1' --name 'node.win.1' --tenant 'tenant-a' --evidence "$E\p4-register.txt"
if ($LASTEXITCODE -ne 0) { throw 'P4_REGISTER_FAILED' }
Remove-Item $TOKEN_FILE -Force
```

期望 `NODE_REGISTER_HTTP=200` + `NEW_FP=<新指纹>`。**失败先别重启**：只读查 DB `certificate_fingerprint`——仍是旧值 → **R1**；已是新值 → **R2**。

### 6.4 RIT epoch bump（治理面管理员；需预先批准）

```bash
ADMIN_JWT='<同一管理员 short token>'
curl -sS -X POST https://eaagp.lcetron.com:4433/api/v1/runtime/identity/revoke \
  -H "Authorization: Bearer $ADMIN_JWT" -H "content-type: application/json" \
  -d '{"nodeId":"node.win.1","tenantId":"tenant-a","reason":"cert-rotation-CERT-ROT-20261212-01"}'
# 期望 {"nodeId":"node.win.1","revocationEpoch":2,"revoked":true}
```

> 未获批准 → 跳过，并在证据中写“旧 RIT 在 TTL（≤3600s）内仍可能有效”；**不得**写已撤销。

### 6.5 替换 cert/key（原子替换）并启动

```powershell
& $openssl x509 -in $CERT -noout -fingerprint -sha256 | Tee-Object "$E\p4-before-replace.txt"   # 必须=旧指纹
Copy-Item "$R\node.win.1.new.pem" "$CERT.new" -Force
Copy-Item "$R\node.win.1.new.key" "$KEY.new"  -Force
Move-Item "$CERT.new" $CERT -Force
Move-Item "$KEY.new"  $KEY  -Force
icacls $KEY  /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
icacls $CERT /inheritance:r /grant:r '*S-1-5-32-544:R' '*S-1-5-18:R' | Out-Null
& $openssl x509 -in $CERT -noout -subject -issuer -serial -dates -fingerprint -sha256 |
  Tee-Object "$E\p4-after-replace.txt"
Start-ScheduledTask -TaskName $TASK
"T_START_UTC=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))" | Tee-Object "$E\p4-start.txt"
Start-Sleep -Seconds 20
Get-ScheduledTask -TaskName $TASK | Select-Object TaskName,State | Tee-Object "$E\p4-task-after.txt"
```

## 7. 验证（P5）与停止/回滚

```powershell
# 7.1 新证书 mTLS 200（§10 探针；rejectUnauthorized=true）
& 'C:\Program Files\nodejs\node.exe' "$R\probe-mtls.mjs" --cert $CERT --key $KEY --ca $CA `
  --url 'https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a' `
  --expect 200 --evidence "$E\p5-new-mtls.txt"

# 7.2 旧证书必须 401（旧 key 只在节点备份目录本地读取，不导出）
& 'C:\Program Files\nodejs\node.exe' "$R\probe-mtls.mjs" `
  --cert "$BK\node.win.1.pem.$stamp" --key "$BK\node.win.1.key.$stamp" --ca $CA `
  --url 'https://eaagp.lcetron.com:4433/api/v1/nodes?tenantId=tenant-a' `
  --expect 401 --evidence "$E\p5-old-cert-401.txt"
```

治理面只读核对（`cocomao@10.0.6.185`）：

```bash
docker exec deploy-postgres-1 psql -X -A -F '|' -U mfg -d mfg_governance -c \
 "SELECT id,enrollment_status,certificate_fingerprint,revocation_epoch,last_seen FROM node WHERE id='node.win.1';"
docker exec deploy-postgres-1 psql -X -A -F '|' -U mfg -d mfg_governance -c \
 "SELECT id,status,last_heartbeat FROM runtime_instance WHERE node_id='node.win.1';"
docker logs --since 15m deploy-governance-1 2>&1 | grep -E 'certificate|node_certificate|runtime.identity|401|403|500' | tail -30
```

**通过标准**：新证书 `200/TLSv1.3/AUTHORIZED=true`；旧证书 `401`（`node_certificate_not_enrolled` 或等价），**不得** 200；DB 指纹 = 新指纹、`last_seen` ≤30s；`revocation_epoch=2`（若批准）；`runtime_instance` `ready`、心跳新鲜；RIT `runtime.identity.issue` PERMIT、scope 含 `qms.tool.invoke`,`mkt.session.read`；15–30 分钟无 >2 分钟心跳断档、无新增 5xx、resident 任务 Running。

| 触发 | 动作 |
|---|---|
| `P4-2` 注册失败且 DB 仍是旧指纹 | **R1**（§8.1） |
| 注册成功但替换/启动/验证失败；新证书 401；心跳 >2 分钟；crash loop | **R2**（§8.2，≤10 分钟决定） |
| DB 指纹与预期不符 / 旧证书仍 200 | 停止，查 DB/脚本；必要时 R2 |
| 治理面 5xx / healthz 非 200 | 停止节点段；治理面按既有流程，**本窗口不改治理面** |

## 8. 回滚

### 8.1 R1（指纹未切换）

```powershell
Start-ScheduledTask -TaskName $TASK; Start-Sleep -Seconds 20
& $openssl x509 -in $CERT -noout -fingerprint -sha256   # 应仍=旧指纹
```

DB 无需操作；旧证书 `GET /nodes` 200、心跳恢复。新 key/CSR 可删除或留待下次（节点受控目录）。

### 8.2 R2（指纹已切到新证书，旧 key 未销毁）

```powershell
# 1) 停 resident（同 6.1）
# 2) 治理面人类管理员签发“回滚 token” → $R\rollback-token.txt（TTL 900s，不打印）
# 3) 用旧证书 + 回滚 token 切回旧指纹：
& 'C:\Program Files\nodejs\node.exe' "$R\rotate-register.mjs" `
  --cert "$BK\node.win.1.pem.$stamp" --key "$BK\node.win.1.key.$stamp" `
  --token-file "$R\rollback-token.txt" --ca $CA --url 'https://eaagp.lcetron.com:4433' `
  --node 'node.win.1' --name 'node.win.1' --tenant 'tenant-a' --evidence "$E\p7-rollback.txt"
Remove-Item "$R\rollback-token.txt" -Force
# 4) Case A（6.5 已替换过）：恢复旧 cert/key 并还原 ACL；Case B（文件仍是旧证书）重复复制无害
Copy-Item "$BK\node.win.1.pem.$stamp" $CERT -Force
Copy-Item "$BK\node.win.1.key.$stamp" $KEY  -Force
icacls $KEY  /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
icacls $CERT /inheritance:r /grant:r '*S-1-5-32-544:R' '*S-1-5-18:R' | Out-Null
# 5) 启动 + 验证旧指纹/心跳/RIT；6) 安全删除新 key/证书；窗口标记 ROLLED BACK
```

> R2 前提：旧证书**尚未** CA 吊销、旧 key 未销毁。若已进入销毁/吊销 → 只能 R3（重新签发，非回滚），按新变更处理。

## 9. 收尾与证据（P6/P7）

- 证据目录：节点 `$E`（`p0-*`/`p1-*`/`p3-*`/`p4-*`/`p5-*`）、治理面 `$GW`（`new/`、`*.srl.*`、`post/`）；各生成 `SHA256SUMS`。
- **禁止入证据**：私钥、token 值、`resident.env` 全文、完整 Authorization/日志。只存状态码、`requestId`、serial/指纹、哈希、时间。
- CRL 记录：`CRL_NOT_AVAILABLE: platform CA has no openssl ca database; governance/Caddy do not consume CRL/OCSP`。
- 24h 后（无回滚需求、QA/SEC 复核）再销毁旧 key 与治理面旧副本；此前保留 R2 能力。

## 10. 脚本模板（节点本机；未执行）

> 保存为 `$R\rotate-register.mjs`（只做 `POST /api/v1/nodes`，token 只读不打印）与 `$R\probe-mtls.mjs`（只读 `GET`）。

```js
// rotate-register.mjs — 新证书/旧证书注册，切换 DB 指纹
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
const args = Object.fromEntries(process.argv.slice(2).reduce((a,c,i,r)=>{ if(c.startsWith('--')) a.push([c.slice(2),r[i+1]]); return a; },[]));
for (const k of ['cert','key','token-file','ca','url','node']) if(!args[k]){ console.error(`MISSING_ARG=${k}`); process.exit(2); }
const log=[]; const say=l=>{log.push(l);console.log(l);};
const u=new URL(args.url); const token=readFileSync(args['token-file'],'utf8').trim();
if(!token.startsWith('enr.')){ say('TOKEN_FORMAT_INVALID'); process.exit(1); }
const body=JSON.stringify({id:args.node,name:args.name??args.node,enrollmentToken:token});
const r=request({hostname:u.hostname,port:u.port||4433,path:'/api/v1/nodes',method:'POST',
  cert:readFileSync(args.cert),key:readFileSync(args.key),ca:readFileSync(args.ca),rejectUnauthorized:true,
  headers:{'content-type':'application/json','content-length':Buffer.byteLength(body)}},(res)=>{
  let t=''; res.on('data',d=>t+=d); res.on('end',()=>{
    say(`NODE_REGISTER_HTTP=${res.statusCode}`);
    say(`REQUEST_ID=${res.headers['x-request-id']||''}`);
    if(res.statusCode!==200){ say(`NODE_REGISTER_BODY=${t.slice(0,300)}`); if(args.evidence) writeFileSync(args.evidence,log.join('\n')+'\n'); process.exit(1); }
    const row=JSON.parse(t); say(`NODE_ID=${row.id??''}`); say(`NEW_FP=${row.certificate_fingerprint??''}`);
    if(args.evidence) writeFileSync(args.evidence,log.join('\n')+'\n');
    process.exit(row.certificate_fingerprint?0:1);
  });
});
r.on('error',e=>{ say(`ERROR=${e.code??e.message}`); if(args.evidence) writeFileSync(args.evidence,log.join('\n')+'\n'); process.exit(1); });
r.end(body);
```

```js
// probe-mtls.mjs — 只读 mTLS 探针
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
const a=Object.fromEntries(process.argv.slice(2).reduce((x,c,i,r)=>{ if(c.startsWith('--')) x.push([c.slice(2),r[i+1]]); return x; },[]));
for(const k of ['cert','key','ca','url']) if(!a[k]){ console.error(`MISSING_ARG=${k}`); process.exit(2); }
const expect=Number(a.expect??200), u=new URL(a.url), log=[]; const say=l=>{log.push(l);console.log(l);};
const r=request({hostname:u.hostname,port:u.port||4433,path:u.pathname+u.search,method:'GET',
  cert:readFileSync(a.cert),key:readFileSync(a.key),ca:readFileSync(a.ca),rejectUnauthorized:true},(res)=>{
  let b=''; res.on('data',d=>b+=d); res.on('end',()=>{
    say(`MTLS_HTTP=${res.statusCode}`); say(`TLS_PROTOCOL=${res.socket?.getProtocol?.()??''}`);
    say(`AUTHORIZED=${res.socket?.authorized===true}`); say(`REQUEST_ID=${res.headers['x-request-id']||''}`);
    say(`BODY_PREFIX=${b.slice(0,200).replace(/\s+/g,' ')}`);
    if(a.evidence) writeFileSync(a.evidence,log.join('\n')+'\n');
    process.exit(res.statusCode===expect?0:1);
  });
});
r.on('error',e=>{ say(`ERROR=${e.code??e.message}`); if(a.evidence) writeFileSync(a.evidence,log.join('\n')+'\n'); process.exit(1); });
r.end();
```

## 11. 签署（窗口时填写，不代签）

```text
Window: CERT-ROT-20261212-01
Old: serial=44D0…7064 fp=C3:2B:…:CE:6A notAfter=2036-11-16
New: serial=________ fp=________ notAfter=________
CA: Platform CA fp=02:C7:…:01:60  srl sha256 before/after=________
T_STOP=________ T_REGISTER=________ T_START=________
DB: before fp=C3:2B:…:CE:6A epoch=1  after fp=________ epoch=________
mTLS: new=200/TLSv1.3/authorized=true  old=401/node_certificate_not_enrolled
CRL: NOT AVAILABLE (no CA database; no CRL/OCSP consumer)
Rollback: NONE | R1 | R2 | R3
节点操作人/见证人/CA 操作人/回滚负责人: ________ / ________ / ________ / ________
```

**本文结束。状态：`PREPARED / NOT RUN`；窗口 `CERT-ROT-20261212-01`（2026-12-12 14:00–15:30 CST）；前置：12-12 13:45 前恢复节点心跳并重做 G0；窗口内由治理面操作员 sudo 签发。**
