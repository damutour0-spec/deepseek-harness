# DELIV 截图与验证证据

- 状态：DRAFT（证据快照；随原型/文档变更需重新生成）
- 证据性质：**原型级证据**。15 张 PNG 均为 [prototype/deliv-prototype.html](./prototype/deliv-prototype.html) 的实机渲染，用于证明“UI 结构与状态可评审、原型逻辑可运行”；**不是**后端联调、真实签名/装载、E2 环境或业务验收证据。
- 数据性质：全部为 `PROTOTYPE` 演示数据（签名/digest/Ready 证据/Lease 均为浏览器内模拟值）。
- 生成时间：2026-11-11 15:32:11 ~ 15:32:58（Asia/Shanghai，见 `evidence/screenshot-hashes.json`）

## 1. 生成环境与方法

| 项 | 值 |
|---|---|
| 渲染器 | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`（headless） |
| 命令形态 | `msedge --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1440,900 --screenshot=<png> "file:///…/deliv-prototype.html?shot=<page>&shots=1"` |
| 视口 | 1440 × 900（`--window-size`；`--force-device-scale-factor=1`） |
| 页面 | `prototype/deliv-prototype.html`（单文件、零外部依赖、无网络请求） |
| 脚本 | [prototype/render-screenshots.ps1](./prototype/render-screenshots.ps1)（顺序渲染 15 张并写 hash 清单 + 自检 DOM） |
| 注意 | `?shots=1` 用于隐藏导览条并冻结 spinner，保证截图确定性 |

### 复现命令（Windows PowerShell，仓库根目录）

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".tasks\review\EAAGP-004-v2\pd-deliv\prototype\render-screenshots.ps1"
```

> 脚本使用 `-ExecutionPolicy Bypass` 仅为在受限执行策略的机器上运行；不改变系统策略。脚本仅做本地 headless 截图与哈希计算，不访问网络、不写仓库外敏感位置。

## 2. 截图清单（15 张，sha256 已校验）

| # | 文件 | 页面 / 状态 | URL 参数 | 尺寸 | 字节 | SHA-256 |
|---|---|---|---|---|---|---|
| 1 | [01-manifest-verify.png](./assets/01-manifest-verify.png) | DLV-01 会话准备 / Manifest 校验 | `?shot=dv-01&shots=1` | 1440×900 | 171945 | `4e66ea96f53edb6968558a33455a75ae7e409010f68b4068cea317ffd42963f0` |
| 2 | [02-loading.png](./assets/02-loading.png) | DLV-02 类型化装载清单 | `?shot=dv-02&shots=1` | 1440×900 | 187305 | `342820192f8cc2298dedd652deaa2d269aa868da63c2f68b53701137bd73bbb5` |
| 3 | [03-load-failed.png](./assets/03-load-failed.png) | DLV-03 装载失败（fail-closed） | `?shot=dv-03&shots=1` | 1440×900 | 168884 | `ab2b1ec20b19586675f26499eb93dee7bfdbe6d2e3928a655353b3202664d9c8` |
| 4 | [04-degraded.png](./assets/04-degraded.png) | DLV-04 可选降级（DD-31 双策略） | `?shot=dv-04&shots=1` | 1440×900 | 201146 | `1a177e11e4d0dff6dfd6f1e4d81b14e5e3311ae88eaaafe0330d394c70e74b28` |
| 5 | [05-ready-evidence.png](./assets/05-ready-evidence.png) | DLV-05 Ready 证据与校验 | `?shot=dv-05&shots=1` | 1440×900 | 197147 | `ccb990bc690408de2db569240bba2bf38527a2ecc9f68d341cd18088a7736733` |
| 6 | [05b-ready-evidence-invalid.png](./assets/05b-ready-evidence-invalid.png) | DLV-05b Ready 证据被拒绝 | `?shot=dv-05b&shots=1` | 1440×900 | 201998 | `7af40ebcf0a9a3a5a3d003a09cc4e9d7357c23797775699fbb0f0675e301ee70` |
| 7 | [06-session.png](./assets/06-session.png) | DLV-06 DSH 会话 | `?shot=dv-06&shots=1` | 1440×900 | 156958 | `075327462b7534cfe2b3a4509c8499b6d3f44b6a09889d1f8780fd163e94c4d3` |
| 8 | [07-terminated.png](./assets/07-terminated.png) | DLV-07 立即终止（partial） | `?shot=dv-07&shots=1` | 1440×900 | 174109 | `40c2553fa7376e6e08b7799075f673bcc1f7e39ecf9fe4be29c68aae5d6de4d9` |
| 9 | [08-offline-halted.png](./assets/08-offline-halted.png) | DLV-08 离线挂起 | `?shot=dv-08&shots=1` | 1440×900 | 152786 | `69314674bc36c5639d450d33319183f85bea3ecac0925f549e2ef76961724571` |
| 10 | [09-manifest-superseded.png](./assets/09-manifest-superseded.png) | DLV-09 Manifest 被取代 | `?shot=dv-09&shots=1` | 1440×900 | 160697 | `eecd87d6ef7ec9592149e35ac2b0e0fd2df0eb0b1b9fb2e216328d29926b021b` |
| 11 | [10-admin-session-evidence.png](./assets/10-admin-session-evidence.png) | DLV-C01 会话证据 P22 | `?shot=a1&shots=1` | 1440×900 | 175127 | `ebf165327474ee13cba3e48a99ff6b041cfab6b75aefb5acf9369a42bedceaba` |
| 12 | [11-admin-load-diagnosis.png](./assets/11-admin-load-diagnosis.png) | DLV-C02 装载失败诊断 | `?shot=a2&shots=1` | 1440×900 | 156190 | `461a62aa032a444d8dfca6b19e65f6d12e58086748d6265233da61273cddac80` |
| 13 | [12-admin-release-manifest.png](./assets/12-admin-release-manifest.png) | DLV-C03 ReleaseManifest | `?shot=a3&shots=1` | 1440×900 | 172399 | `edec8c24dfac7fff515fd0893a98cef1955154bf6cd4cb953aa62f3222cd3f19` |
| 14 | [13-admin-lease-monitor.png](./assets/13-admin-lease-monitor.png) | DLV-C04 Lease 监控 | `?shot=a4&shots=1` | 1440×900 | 154177 | `7b0db6545a3ea475b8574613719601a1cf841c91a9b2c8a5ec8a2c7e1ac06b00` |
| 15 | [14-selftest.png](./assets/14-selftest.png) | 原型自检（21/21） | `?shot=selftest&shots=1` | 1440×900 | 117580 | `96041bf55e30426f498aa8be418789dad9872939ee221cedc3a0551ef8216336` |

机读清单：[evidence/screenshot-hashes.json](./evidence/screenshot-hashes.json)（含 `renderedAt`、`generator`、`viewport`、`note`）。

## 3. 已执行的检查

| # | 检查 | 方法 | 结果 |
|---|---|---|---|
| 1 | 截图渲染成功 | Edge headless 逐页渲染（脚本内置失败即抛错） | 15 / 15 生成 |
| 2 | 视口一致 | 脚本固定 `--window-size=1440,900`；PNG 尺寸程序校验 | 15 / 15 为 1440×900 |
| 3 | 哈希一致 | `Get-FileHash SHA256` 与 JSON 比对 | 15 / 15 一致，0 mismatch |
| 4 | 原型 JS 语法 | `node --check`（提取 `<script>`） | exit 0，通过 |
| 5 | 原型自检 | `?selftest=1` 渲染；`evidence/selftest-dom.html` 统计 | **PASS=21，FAIL=0**（行数 21，`<td><span class="pill p-green">PASS</span></td>` 计数 21） |
| 6 | 截图人工检视 | 逐张查看 15 张 PNG（1440×900） | 无文字重叠/裁切；关键区块完整；CJK 正常渲染；状态色/文案一致 |
| 7 | 文档—原型一致性 | 页面 ID、URL 参数、状态名、按钮动作交叉核对 | 一致（见 §6） |

### 自检覆盖的 21 项（原型逻辑）

1. 强制失败不可 Ready（fail-closed）
2. 可选失败时强制项全绿、结果 DEGRADED
3. 全部就绪时结果 READY
4. 可选失败必须显式出现在 `degraded[]`
5. 证据绑定 manifestDigest
6. 证据绑定 leaseId / nonce / sequence
7. 有效证据通过 11 项校验
8. 篡改 manifestDigest 被拒绝
9. 重放 nonce 被拒绝（READY_REPLAY）
10. PEP 未安装被拒绝
11. runtimeConfig 未应用被拒绝
12. 时钟偏差 >60s 被拒绝
13. 强制项缺失被拒绝
14. Lease 只在证据校验通过后 ACTIVE
15. 终止 → Lease REVOKED 且工具不可用
16. 工具子集 ⊆ Grant 允许（只减不增）
17. 数据范围只减不增
18. 强制/可选由 `manifest.mandatory` 驱动（不硬编码）
19. SessionManifest 被取代时不可重试/续租
20. 离线/过期后工具不可用（fail-closed）
21. 版本固定：无 latest / 客户端选择入口

> 自检是**原型状态逻辑检查**，不执行真实签名/验签，不连接任何服务。

## 4. 人工检视记录（截图级）

| 页面 | 检视要点 | 结果 |
|---|---|---|
| DLV-01 | 7 项校验、8 步进度、固定版本/租约摘要、无版本选择入口 | 无重叠/裁切 |
| DLV-02 | 强制/可选计数与 tag、delivery/executionMode、门禁禁用、能力裁剪链 | 9 行清单完整；右栏不溢出 |
| DLV-03 | 失败结论/禁止项、错误码与原因、重试策略、无进入会话入口、完整清单折叠 | 首屏聚焦失败与出路 |
| DLV-04 | DEGRADED 结论、degraded 清单与影响、DD-31 双策略、按钮状态 | 琥珀语义一致 |
| DLV-05 | 证据四段、loaded[] 9 行、11 项校验、结论/按钮 | 全部可见 |
| DLV-05b | 失败校验项与错误码、不激活 Lease、重新上报/终止 | 红色语义一致 |
| DLV-06 | Leas/版本/工具/数据范围四卡、TTL、终止入口、无版本切换 | 四卡完整无溢出 |
| DLV-07 | 冻结记录、终止时间线、partial、输入禁用、证据保留 | 无“正常完成”误导 |
| DLV-08 | 过期事实、只读、离线禁止项、恢复路径、与终止区分 | 与 07 可区分 |
| DLV-09 | 5/7 校验、原因链、同类失败对照、只能新建会话 | 无“回退旧版”入口 |
| C01 | 列表+证据链详情、只读、审计、导出提示 | 详情完整可见 |
| C02 | 错误码分布、失败明细、健康告警、处置建议 | 标签不换行溢出 |
| C03 | 元数据、entries 9 行、取代历史、签名信封 | 表格完整 |
| C04 | KPI、Lease 列表、状态机、告警、clockSkew 标红 | 列表完整 |
| 自检 | 21 行 PASS | 全部 PASS |

## 5. NOT RUN（未执行/未验证）

| 项 | 说明 |
|---|---|
| 真实 Ed25519 签名/验签 | 原型未执行密码学运算；`signature.value` 为占位 |
| 真实 Manifest 拉取/HTTP API | 未连接 EAAGP 后端；无网络请求 |
| 真实 DSH 装载 | 未做 Skill 内容寻址下载、只读 overlay、connector 建连、PEP 安装 |
| Ready 证据服务端校验 | 未实现/未调用 EAAGP 校验算法；自检仅为规则模拟 |
| Lease 服务端激活/续租/撤销 | 未联调；sequence/TTL 为演示值 |
| 数据库/并发/幂等冲突 | 未执行（409/幂等为文案层演示） |
| 性能/容量/多会话 | 未测试 |
| 无障碍自动化（axe 等） | NOT RUN；仅人工检视对比度/文案 |
| 跨浏览器兼容 | 仅 Edge headless；Chrome/Firefox/Safari 未验证 |
| 真实 Human 评审与设计基线冻结 | 未发生；本包状态 DRAFT |
| 移动端/窄屏适配 | 未做完整适配（原型桌面优先） |

## 6. 文档—原型一致性抽查

| 项 | 文档 | 原型 | 一致 |
|---|---|---|---|
| 页面 ID/数量 | 13（9+4） | 路由 13 个（`dv01`～`dv09` 含 05b、`a1`～`a4`） | ✓ |
| 截图 URL | §2 表 | `applyShot` 映射 | ✓ |
| 状态名 | `S-LOAD-FAILED`、`S-DEGRADED`、`S-READY-EVIDENCE-INVALID` 等 | 页面文案/横幅 | ✓ |
| 强制/可选计数 | 7 / 2（9 entries） | `ENTRY_DEF` 7 强制 + 2 可选 | ✓ |
| 自检数 | 21 | `runSelftest` 21 项 | ✓ |
| 失败页禁止项 | 无降级/跳过/回退 | 页面仅 3 个动作 | ✓ |
| 管理端只读 | 无写操作 | 仅筛选/切换/导出提示 | ✓ |

## 7. 证据边界声明

1. 截图证明**设计可评审**，不证明产品已实现；Task Order 的 AC-1/AC-2/AC-3 需实现阶段以真实测试/证据验收。
2. 原型自检是**浏览器内逻辑检查**，不能替代后端测试、契约测试、联调或 QA 独立验收。
3. 演示数据中的 digest/签名/版本号/资源 ID 均为构造值，**不得**被引用为真实环境事实。
4. 本包未修改生产代码、未 commit/push、未修改其他模块/Architect/PD 文件。
5. 设计基线冻结与 Human 确认**尚未发生**；任何“已确认/已冻结”表述均不成立。
