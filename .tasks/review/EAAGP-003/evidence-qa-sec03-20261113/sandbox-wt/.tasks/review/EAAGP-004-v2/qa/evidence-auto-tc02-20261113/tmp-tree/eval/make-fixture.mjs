// 把 DSH 会话日志（多帧 zstd）解压成 dsh-llm-replay 可读的 JSONL fixture
// 用法：node make-fixture.mjs <session.jsonl.zstd 路径> <输出 .jsonl 路径>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { dirname } from 'node:path';

const src = process.argv[2];
const dst = process.argv[3];
if (!src || !dst) {
  console.error('用法: node make-fixture.mjs <session.jsonl.zstd> <输出.jsonl>');
  process.exit(1);
}

const buf = readFileSync(src);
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
mkdirSync(dirname(dst), { recursive: true });
writeFileSync(dst, out, 'utf8');
console.log('fixture 已写入:', dst, '|', out.split('\n').filter(Boolean).length, '行');
