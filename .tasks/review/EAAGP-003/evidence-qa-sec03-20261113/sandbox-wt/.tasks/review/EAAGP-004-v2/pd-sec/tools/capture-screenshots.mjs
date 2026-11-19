// T4-SEC 设计交付截图工具（设计工具，不是生产代码）
// 用法：node ".tasks/review/EAAGP-004-v2/pd-sec/tools/capture-screenshots.mjs"
// 依赖：本机 Chrome；Node >= 22（使用全局 WebSocket）；不安装任何 npm 包。
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pdSec = path.resolve(here, '..');
const htmlPath = path.join(pdSec, 'prototype', 'sec-console.html');
const assetsDir = path.join(pdSec, 'assets');
const evidenceDir = path.join(pdSec, 'evidence');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = Number(process.env.CAPTURE_DEBUG_PORT || 9678);
const profileDir = path.join(path.resolve(pdSec, '..', '..', '..', '..', '.tmp'), `pd-sec-chrome-${process.pid}`);
const fileUrl = pathToFileURL(htmlPath).href;
const VIEWPORT = { width: 1440, height: 900 };

const SHOTS = [
  ['grant-list', 'P01 授权管理 · 正常（生效中/待审批/撤销/到期/取代）'],
  ['grant-detail', 'P02 授权详情 · 正常（固定版本/能力裁剪/环境/运行投影/审计）'],
  ['grant-revoke-impact', 'M01 撤销影响确认模态 · 正常（原因必填 + 二次确认）'],
  ['grant-list-empty', 'P01 空数据（筛选为空 ≠ 读取失败）'],
  ['grant-list-loading', 'P01 加载中（骨架，不显示 0 条）'],
  ['grant-list-error', 'P01 读取失败（错误码 + requestId + 重试）'],
  ['grant-list-denied', 'P01 无权限（403，不泄露对象存在性）'],
  ['grant-list-stale', 'P01 投影 STALE（越权审计员只读视角）'],
  ['revocation-board', 'P03 撤权联动看板 · 正常（进行中/partial/UNKNOWN 批次）'],
  ['revocation-board-empty', 'P03 空数据（近期无联动触发）'],
  ['revocation-board-unknown', 'P03 UNKNOWN 视角（回执缺失，不显示成功）'],
  ['revocation-detail', 'P04 联动详情 · partial 收尾（安全点 + 补偿）'],
  ['revocation-detail-unknown', 'P04 联动详情 · TERMINATED_UNCERTAIN（不显示绿色成功）'],
  ['revocation-fencing', 'P04 联动详情 · fencing/epoch 与授权失效先于终止'],
  ['revocation-risk', 'P04 联动详情 · 风险处理/关闭条件（STALE 投影）'],
  ['approval-queue', 'P05 审批中心 · 正常（四类 kind 切换）'],
  ['approval-queue-empty', 'P05 空数据（当前筛选无待办）'],
  ['approval-queue-loading', 'P05 加载中（骨架）'],
  ['approval-grant', 'P06 审批详情 · market-agent-grant（校验项全通过）'],
  ['approval-grant-mismatch', 'P06 审批详情 · payloadHash 不一致 → INVALIDATED，禁止决策'],
  ['approval-grant-sod', 'P06 审批详情 · 职责分离失败（申请人=决策人）'],
  ['approval-subscribe', 'P06 审批详情 · market-automation-subscribe'],
  ['approval-listing', 'P06 审批详情 · market-listing-review'],
  ['approval-decided', 'P06 审批详情 · 已决策回执（nonce 已消费 + append-only）'],
  ['resource-revocation-view', 'P05 审批中心 · 资源吊销（双人复核）视图'],
  ['resource-202', 'P05 资源吊销 · R-05 202 REQUESTED（资源状态不变）'],
  ['resource-sod', 'P05 资源吊销 · 申请人不可审批（SoD）'],
  ['resource-request-modal', 'P05 发起吊销（需二次确认）模态'],
  ['resource-breakglass', 'P05 break-glass 立即吊销模态（24h 补复核）'],
  ['activation-receipt', 'P06 审批详情 · 跨模块激活回执 RECEIPT_LOST（不显示已生效）'],
  ['bulk-approval', 'P06 审批详情 · 批量撤权 kind（影响快照 + 二次审批）'],
  ['principal-list', 'P09 身份与主体 · 正常（Principal Registry 查询/同步异常）'],
  ['principal-detail', 'P09 主体详情 · 岗位与关联授权/同步状态'],
  ['principal-sync-exception', 'P09 主体详情 · 同步异常 UNKNOWN（不显示为有效）'],
  ['principal-orphaned', 'P09 主体详情 · 归属缺失 ORPHANED + 缺环'],
  ['bulk-request', 'P12 批量撤权申请 · 影响快照 + 二次审批（不复用 M01）'],
  ['bulk-execution', 'P12 批量撤权执行 · 逐 Grant 结果（部分失败可重试）'],
  ['action-registry', 'P10 Action 注册表 · 只读治理视图'],
  ['audit-links', 'P11 安全审计关联 · Principal→Termination 链路与缺环'],
  ['audit-incident-chain', 'P11 SECURITY_INCIDENT 关联链（含 break-glass 缺复核）'],
  ['keys-overview', 'P07 密钥与信任库 · 正常（purpose 隔离 / 信任锚 / 验签事件）'],
  ['keys-empty', 'P07 空数据（未配置密钥，不提供伪造创建）'],
  ['key-detail', 'P08 密钥详情 · 正常（公钥指纹 / 轮换历史 / 验签自检）'],
  ['key-detail-unknown', 'P08 密钥详情 · 信任锚同步 UNKNOWN'],
  ['key-rotate', 'P08 密钥轮换模态 · 重叠窗口确认'],
  ['key-target-disabled', 'P08 密钥详情 · 未实现 purpose 禁用轮换/验签'],
  ['key-emergency', 'P08 密钥详情 · 紧急吊销（NOT RUN）与正常轮换分离'],
  ['selftest', 'U01 原型自检（?selftest=1）'],
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let chrome = null;
let ws = null;
const runtimeErrors = [];

function stopProcess(child) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else child.kill('SIGTERM');
}
async function waitFor(url, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { const r = await fetch(url); if (r.ok) return r; } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}
function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

try {
  if (!existsSync(htmlPath)) throw new Error(`prototype not found: ${htmlPath}`);
  if (!existsSync(chromePath)) throw new Error(`chrome not found: ${chromePath}`);
  await mkdir(assetsDir, { recursive: true });
  await mkdir(evidenceDir, { recursive: true });
  await rm(profileDir, { recursive: true, force: true });

  chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--no-proxy-server',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, `--window-size=${VIEWPORT.width},${VIEWPORT.height}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  await waitFor(`http://127.0.0.1:${port}/json/version`);
  let page;
  for (let i = 0; i < 40; i += 1) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = list.find((p) => p.type === 'page');
    if (page) break;
    await sleep(200);
  }
  if (!page) throw new Error('no Chrome page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') runtimeErrors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'exception');
    if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') runtimeErrors.push(msg.params.entry.text);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const withTimeout = (promise, ms, label) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms)),
  ]);
  const evaluate = async (expression) => {
    const res = await withTimeout(send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }), 10000, 'evaluate');
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  };
  const waitReady = async (timeout = 12000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try { if (await evaluate("document.body && document.body.dataset.ready === '1'")) return true; } catch {}
      await sleep(100);
    }
    return false;
  };
  const navigate = async (query) => {
    runtimeErrors.length = 0;
    await withTimeout(send('Page.navigate', { url: `${fileUrl}${query}` }), 15000, 'Page.navigate');
    const ok = await waitReady();
    if (!ok) throw new Error('page not ready: ' + query);
    await sleep(150);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false });

  const captures = [];
  for (let i = 0; i < SHOTS.length; i += 1) {
    const [id, description] = SHOTS[i];
    const query = id === 'selftest' ? '?selftest=1' : `?shot=${encodeURIComponent(id)}`;
    await navigate(query);
    const info = await evaluate(`(() => ({
      title: document.title,
      pageTitle: document.querySelector('.page-title') ? document.querySelector('.page-title').innerText.replace(/\\s+/g, ' ').trim().slice(0, 90) : '',
      scenario: (document.querySelector('.drawer-body .state-btn.on') || {}).innerText || '',
      modals: document.querySelectorAll('.modal').length,
      h1: (document.querySelector('.page-title') || {}).innerText || '',
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      viewScrollHeight: document.querySelector('#view') ? document.querySelector('#view').scrollHeight : 0,
      viewClientHeight: document.querySelector('#view') ? document.querySelector('#view').clientHeight : 0,
      selftest: window.__selftest ? { total: window.__selftest.length, passed: window.__selftest.filter((r) => r.pass).length } : null
    }))()`);
    const shot = await withTimeout(send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }), 15000, 'captureScreenshot');
    const buf = Buffer.from(shot.data, 'base64');
    const size = pngSize(buf);
    const name = `${String(i + 1).padStart(2, '0')}-${id}.png`;
    await writeFile(path.join(assetsDir, name), buf);
    captures.push({
      index: i + 1, id, file: `assets/${name}`, description, query,
      pageTitle: info.pageTitle, documentTitle: info.title, modalOpen: info.modals > 0,
      scenario: 'normal (query default)', overflowX: info.overflowX,
      viewScrollHeight: info.viewScrollHeight, viewClientHeight: info.viewClientHeight,
      viewport: size,
      errors: runtimeErrors.slice(),
      selftest: info.selftest,
    });
    console.log(`[${i + 1}/${SHOTS.length}] ${name} ${size ? size.width + 'x' + size.height : 'size?'} ${runtimeErrors.length ? 'ERRORS=' + runtimeErrors.length : ''}`);
  }

  // selftest 结果落盘
  await navigate('?selftest=1');
  const selftest = await evaluate('window.__selftest || null');
  await navigate('?shot=selftest');
  const passed = selftest ? selftest.filter((r) => r.pass).length : 0;
  const total = selftest ? selftest.length : 0;

  const allWidthOk = captures.every((c) => c.viewport && c.viewport.width === VIEWPORT.width && c.viewport.height === VIEWPORT.height);
  const errors = captures.flatMap((c) => c.errors.map((e) => ({ id: c.id, error: e })));
  const result = {
    generatedAt: new Date().toISOString(),
    tool: 'tools/capture-screenshots.mjs',
    browser: chromePath,
    prototype: 'prototype/sec-console.html',
    viewport: VIEWPORT,
    shotCount: captures.length,
    allScreenshots1440x900: allWidthOk,
    runtimeErrors: errors,
    selftest: { total, passed, failed: total - passed, results: selftest },
    notes: [
      '截图来自本地单文件原型（file://），不调用后端；数据为设计演示数据。',
      '状态/角色为演示切换；无头 Chrome 实际渲染，非手绘概念图。',
      '本结果不是 QA/验收结论，不产生 E1~E3 环境证据。',
    ],
    captures,
  };
  await writeFile(path.join(evidenceDir, 'capture-result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ shots: captures.length, allScreenshots1440x900: allWidthOk, runtimeErrors: errors.length, selftest: `${passed}/${total}` }, null, 2));
  if (!allWidthOk || errors.length || total === 0 || passed !== total) {
    process.exitCode = 1;
  }
} finally {
  if (ws) ws.close();
  stopProcess(chrome);
  await rm(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
}
