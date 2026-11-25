/**
 * EAAGP-PHASE2-P0 / task-68：把非 TS 资源（erp-assets/*.yaml|*.md）复制进 dist。
 *
 * 背景：tsc 只输出 JS，不复制 `src/integrations/erp-assets/**`；生产 `node dist/index.js`
 * / stdio `node dist/integrations/erp-mcp-stdio.js` 通过 `import.meta.url` 相对定位资产
 * （`dist/integrations/erp-assets/...`）。缺资产时 `loadErpKittingOntologySource` 会
 * fail-closed（ERP_CONFIG_INVALID），因此构建必须硬失败而不是静默产出缺资产的 dist。
 *
 * 用法：`npm run build`（package.json: tsc && node scripts/copy-erp-assets.mjs）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = resolve(HERE, '..');
const SOURCE_DIR = join(GOVERNANCE_DIR, 'src', 'integrations', 'erp-assets');
const TARGET_DIR = join(GOVERNANCE_DIR, 'dist', 'integrations', 'erp-assets');

function fail(message) {
  console.error(`[build] erp-assets copy failed: ${message}`);
  process.exit(1);
}

if (!existsSync(SOURCE_DIR) || !statSync(SOURCE_DIR).isDirectory()) {
  fail(`source directory is missing: ${SOURCE_DIR}`);
}

const sourceFiles = readdirSync(SOURCE_DIR)
  .filter((name) => /\.(yaml|yml|md)$/i.test(name))
  .sort();
if (sourceFiles.length === 0) {
  fail(`no .yaml/.yml/.md assets found under ${SOURCE_DIR}`);
}

mkdirSync(TARGET_DIR, { recursive: true });
cpSync(SOURCE_DIR, TARGET_DIR, { recursive: true, force: true });

// 硬门禁：逐文件确认已落到 dist（不依赖 cpSync 的平台行为）。
for (const name of sourceFiles) {
  const target = join(TARGET_DIR, name);
  if (!existsSync(target) || statSync(target).size === 0) fail(`asset was not copied: ${target}`);
}

console.log(`[build] copied ${sourceFiles.length} ERP asset(s) -> ${relative(GOVERNANCE_DIR, TARGET_DIR)}: ${sourceFiles.join(', ')}`);
