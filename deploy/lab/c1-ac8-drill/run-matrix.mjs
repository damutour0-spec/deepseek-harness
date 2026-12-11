// Re-run the C1 §11 suites plus tsc. Records real output; does not hide failures.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const gov = path.join(repo, 'governance');
const logDir = path.join(repo, '.tasks/in-progress/C1-AC8-DRILL/logs');
mkdirSync(logDir, { recursive: true });

const nodeDir = 'C:\\Program Files\\nodejs';
const env = {
  ...process.env,
  PATH: `${nodeDir};${process.env.PATH ?? ''}`,
};
delete env.RUNTIME_IDENTITY_MODE;
delete env.AUTH_DISABLED;

const suites = [
  'g1b-endpoint-audience-registry',
  'g1b-audit-input-bounds',
  'g1b-audit-denial-correlation',
  'g1b-o7-max-param-length',
  'g1b-hasroute-failclosed',
  'p17-rit-pep',
  'p1-7b-bearer-rit',
  'p1-16-qms-mcp-http',
  'p1-runtime-resolve',
];

function run(args, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd: gov, env, windowsHide: true });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    const timer = setTimeout(() => {
      child.kill();
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, signal, ms: Date.now() - started, out });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: 1, signal: null, ms: Date.now() - started, out: out + `\n${error.stack}` });
    });
  });
}

function tapSummary(text) {
  const plain = text.replace(/\u001b\[[0-9;]*m/g, '');
  const pick = (label) => {
    const match = plain.match(new RegExp(`^(?:#|ℹ)\\s+${label}\\s+(\\d+)`, 'm'));
    return match ? Number(match[1]) : null;
  };
  return { tests: pick('tests'), pass: pick('pass'), fail: pick('fail'), cancelled: pick('cancelled'), skipped: pick('skipped') };
}

const results = [];
for (const name of suites) {
  const file = `test/${name}.test.mjs`;
  console.log(`RUN ${file}`);
  const result = await run(['--import', 'tsx', '--test', file], 12 * 60 * 1000);
  const summary = tapSummary(result.out);
  const header = [
    `# ${file}`,
    `# exit=${result.code} signal=${result.signal ?? ''} duration_ms=${result.ms}`,
    `# node=${process.version}`,
    `# tap tests=${summary.tests} pass=${summary.pass} fail=${summary.fail} cancelled=${summary.cancelled} skipped=${summary.skipped}`,
    '',
  ].join('\n');
  writeFileSync(path.join(logDir, `matrix-${name}.txt`), header + result.out, 'utf8');
  results.push({ name, file, exit: result.code, duration_ms: result.ms, ...summary });
  console.log(`DONE ${name} exit=${result.code} pass=${summary.pass} fail=${summary.fail} ms=${result.ms}`);
}

console.log('RUN tsc');
const tsc = await run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--noEmit'], 8 * 60 * 1000);
writeFileSync(path.join(logDir, 'matrix-tsc.txt'), `# tsc -p tsconfig.json --noEmit\n# exit=${tsc.code} duration_ms=${tsc.ms}\n# node=${process.version}\n\n${tsc.out}`, 'utf8');
results.push({ name: 'tsc', file: 'tsconfig.json', exit: tsc.code, duration_ms: tsc.ms, tests: null, pass: null, fail: null });
console.log(`DONE tsc exit=${tsc.code} ms=${tsc.ms}`);

writeFileSync(path.join(logDir, 'matrix-summary.json'), JSON.stringify({ node: process.version, execPath: process.execPath, results }, null, 2));
const failed = results.filter((item) => item.exit !== 0);
process.exit(failed.length ? 1 : 0);
