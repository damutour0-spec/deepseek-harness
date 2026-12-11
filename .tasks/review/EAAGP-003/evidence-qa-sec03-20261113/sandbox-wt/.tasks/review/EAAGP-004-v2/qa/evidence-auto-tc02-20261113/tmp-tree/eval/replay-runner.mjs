// M4 replay 执行器：解压录制会话 → 提取实际输出 → 对比 golden_expect → 写 /eval/runs → 门禁
// 说明：真实回放需 dsh-llm-replay（回放已录制 session JSONL 里的 replayState 重建模型分块）；
//       本脚本先做「解压 + 提取 + 对比」的冒烟链路，证明数据面与治理面接口是通的。
// 用法：node replay-runner.mjs <session.jsonl.zstd 路径>
//       可选环境变量：BASE_URL（默认 http://localhost:3000）、ASSET_ID、ASSET_VERSION
import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const SESSION_PATH = process.argv[2];
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const ASSET_ID = process.env.ASSET_ID ?? null;
const ASSET_VERSION = process.env.ASSET_VERSION ?? null;

// 多帧 zstd 解压（DSH 会话日志是流式追加的多帧 zstd）
function decompressSession(path) {
  const buf = readFileSync(path);
  const M = [0x28, 0xb5, 0x2f, 0xfd];
  const pos = [];
  for (let i = 0; i <= buf.length - 4; i++) {
    if (buf[i] === M[0] && buf[i + 1] === M[1] && buf[i + 2] === M[2] && buf[i + 3] === M[3]) pos.push(i);
  }
  let out = '';
  for (let i = 0; i < pos.length; i++) {
    const s = pos[i];
    const e = i + 1 < pos.length ? pos[i + 1] : buf.length;
    try { out += zstdDecompressSync(buf.subarray(s, e)).toString('utf8'); } catch {}
  }
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

// 提取助手最终文本（assistant/message 的 data.message.content[].text）
function extractAssistantText(events) {
  const texts = [];
  for (const e of events) {
    if (e.type === 'assistant/message' && e.data?.message?.content) {
      for (const c of e.data.message.content) if (c.type === 'text' && c.text) texts.push(c.text);
    }
  }
  return texts.join('');
}

async function main() {
  if (!SESSION_PATH) {
    console.error('用法: node replay-runner.mjs <session.jsonl.zstd 路径>');
    process.exit(1);
  }
  const events = decompressSession(SESSION_PATH);
  const actual = extractAssistantText(events);
  console.log(`会话事件数: ${events.length} | 实际输出长度: ${actual.length} 字`);

  const res = await fetch(`${BASE}/eval/cases`);
  const cases = (await res.json()) ?? [];
  for (const c of cases) {
    const expect = c.golden_expect ?? '';
    // 冒烟判据：golden_expect 出现在实际输出里（后续换精确 judge/相似度）
    const passed = expect.length > 0 && actual.includes(expect);
    await fetch(`${BASE}/eval/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        caseId: c.id,
        assetId: ASSET_ID,
        assetVersion: ASSET_VERSION,
        passed,
        metrics: { judge: c.judge ?? 'rule', outputLen: actual.length },
      }),
    });
    console.log(`case ${c.id} (${c.scenario}): ${passed ? 'PASS' : 'FAIL'}`);
  }

  if (ASSET_ID && ASSET_VERSION) {
    const gate = await (await fetch(`${BASE}/eval/gate?assetId=${ASSET_ID}&version=${ASSET_VERSION}`)).json();
    console.log('gate:', JSON.stringify(gate));
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
