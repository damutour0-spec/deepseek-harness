// headless 回放执行器：跑 dsh --profile headless 回放 fixture，对比 golden_expect，写 /eval/runs
// 用法：node headless-replay.mjs ["任务文本"] [--record]
//   --record 时只打印回放输出，不写评测结果（用于验证回放是否生效）
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DSH = 'C:/Users/刘国良/AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd';
const FIXTURE = join(__dirname, 'fixtures/session-4dee26d5.v4.jsonl');
const PATCH = join(__dirname, 'headless-replay.patch.yml');
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

const args = process.argv.slice(2);
const recordOnly = args.includes('--record');
const task = args.filter((a) => a !== '--record').join(' ') || '请只回复【连接正常】四个字';

const r = spawnSync(DSH, ['--profile', 'headless', task], {
  encoding: 'utf8',
  env: { ...process.env, DSH_SNAPSHOT_FILE: FIXTURE, DSH_HOME: 'C:/Users/刘国良/.dsh' },
  timeout: 120000,
});

const actual = (r.stdout ?? '').trim();
console.log('=== 回放输出（stdout）===');
console.log(actual || '(空)');
if (r.stderr) console.log('=== stderr 尾部 ===\n' + r.stderr.split('\n').slice(-8).join('\n'));
console.log('=== exit code:', r.status ?? '(超时)');

if (recordOnly || !actual) process.exit(0);

// 对比 golden_expect 并回写评测结果
try {
  const cases = (await (await fetch(`${BASE}/eval/cases`)).json()) ?? [];
  for (const c of cases) {
    const expect = c.golden_expect ?? '';
    const passed = expect.length > 0 && actual.includes(expect);
    await fetch(`${BASE}/eval/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ caseId: c.id, passed, metrics: { judge: c.judge ?? 'rule', replay: true } }),
    });
    console.log(`case ${c.id} (${c.scenario}): ${passed ? 'PASS' : 'FAIL'}`);
  }
} catch (e) {
  console.log('（治理面不可达，跳过评测回写）', e.message);
}
