// 解压 DSH 会话日志（多帧 zstd JSONL）：按 zstd 帧魔数切分后逐帧解压
// 用法：node inspect-session.mjs <session.jsonl.zstd 路径> [行数]
import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const path = process.argv[2];
const n = Number(process.argv[3] ?? 8);
const buf = readFileSync(path);
const MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

const positions = [];
for (let i = 0; i <= buf.length - 4; i++) {
  if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) {
    positions.push(i);
  }
}

let out = '';
for (let i = 0; i < positions.length; i++) {
  const start = positions[i];
  const end = i + 1 < positions.length ? positions[i + 1] : buf.length;
  try {
    out += zstdDecompressSync(buf.subarray(start, end)).toString('utf8');
  } catch (e) {
    out += `\n[解压帧 ${i} 失败: ${e.message}]`;
  }
}

const lines = out.split('\n').filter(Boolean);
console.log('帧数:', positions.length, '| 总行数:', lines.length);
console.log('--- 前', Math.min(n, lines.length), '行 ---');
for (const l of lines.slice(0, n)) {
  try {
    const o = JSON.parse(l);
    const type = o.type ?? o.kind ?? o.event ?? o.role ?? '?';
    console.log(`[${type}]`, l.slice(0, 220));
  } catch {
    console.log('[raw]', l.slice(0, 220));
  }
}
