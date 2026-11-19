// 提取会话黄金内容：用户消息 + 助手回复（用于 M4 replay 的 golden_expect）
// 用法：node extract-golden.mjs <session.jsonl.zstd 路径>
import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const path = process.argv[2];
const buf = readFileSync(path);
const MAGIC = [0x28, 0xb5, 0x2f, 0xfd];
const positions = [];
for (let i = 0; i <= buf.length - 4; i++) {
  if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) positions.push(i);
}
let out = '';
for (let i = 0; i < positions.length; i++) {
  const start = positions[i];
  const end = i + 1 < positions.length ? positions[i + 1] : buf.length;
  try { out += zstdDecompressSync(buf.subarray(start, end)).toString('utf8'); } catch {}
}
const lines = out.split('\n').filter(Boolean);

// 事件类型计数
const counts = {};
const userTexts = [];
const assistantTexts = [];
for (const l of lines) {
  let o;
  try { o = JSON.parse(l); } catch { continue; }
  const t = o.type ?? '?';
  counts[t] = (counts[t] ?? 0) + 1;
  // 用户消息：agent/inbox/spliced 里 inserted 的 text
  if (t === 'agent/inbox/spliced' && o.data?.inserted) {
    for (const ins of o.data.inserted) {
      if (ins.content) {
        for (const c of ins.content) {
          if (c.type === 'text' && c.text) userTexts.push(c.text);
        }
      }
    }
  }
  // 助手回复：assistant/message 的 data.message.content[].text
  if (t === 'assistant/message' && o.data?.message?.content) {
    for (const c of o.data.message.content) {
      if (c.type === 'text' && c.text) assistantTexts.push(c.text);
    }
  }
}

console.log('=== 事件类型分布 ===');
for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 20)) {
  console.log(`${String(v).padStart(5)}  ${k}`);
}
console.log('\n=== 用户消息（前 2 条，各截 200 字） ===');
for (const t of userTexts.slice(0, 2)) console.log('  -', t.slice(0, 200));
console.log('\n=== 助手文本（合并后截 400 字） ===');
const all = assistantTexts.join('');
console.log(all.slice(0, 400));
