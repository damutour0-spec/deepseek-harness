// P0-7 前置 / task-68 交付 3：dist 资源打包（tsc 不复制非 TS 资产）。
//
// 覆盖：
//   1) `npm run build` = tsc + `scripts/copy-erp-assets.mjs`：先执行真实构建，再断言
//      `dist/integrations/erp-assets/*.yaml|*.md` 存在且与 `src` 字节一致；
//   2) 编译后的模块（`dist/integrations/erp-asset.js`）用 `import.meta.url` 定位到 **dist 内**资产，
//      并编译到 READY_FOR_BUILD、digest 与源码树一致（证明不是"只有文件没有语义"）；
//   3) 生产入口产物存在：`dist/index.js` / `dist/integrations/erp-mcp-stdio.js`（DSH stdio）；
//   4) Dockerfile 在 build 阶段硬门禁 dist 资产存在（容器构建本身 NOT RUN，需部署窗口）。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = join(HERE, '..');
const SRC_ASSETS = join(GOVERNANCE_DIR, 'src/integrations/erp-assets');
const DIST_ASSETS = join(GOVERNANCE_DIR, 'dist/integrations/erp-assets');
const ASSET_FILES = ['ontology.erp-kitting.yaml', 'skill.erp-kitting.md'];

const { compileErpKittingOntology } = await import('../src/integrations/erp-asset.ts');

test('npm run build 把 erp-assets 复制进 dist；编译后模块可在 dist 内定位并编译资产', { timeout: 600000 }, async () => {
  // 1) 真实构建：与 package.json `build` 同一命令序列（tsc 输出 → 复制资产）。
  execFileSync(process.execPath, ['./node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], {
    cwd: GOVERNANCE_DIR,
    stdio: 'pipe',
  });
  execFileSync(process.execPath, ['scripts/copy-erp-assets.mjs'], { cwd: GOVERNANCE_DIR, stdio: 'pipe' });

  // 2) 资产存在且与源码字节一致。
  for (const name of ASSET_FILES) {
    const source = join(SRC_ASSETS, name);
    const target = join(DIST_ASSETS, name);
    assert.equal(existsSync(source), true, `source asset missing: ${source}`);
    assert.equal(existsSync(target), true, `dist asset missing: ${target} (build did not copy erp-assets)`);
    assert.ok(statSync(target).size > 0, `dist asset is empty: ${target}`);
    assert.deepEqual(readFileSync(target), readFileSync(source), `dist asset differs from source: ${name}`);
  }

  // 3) 生产入口产物存在（HTTP 由 dist/index.js 装配；stdio 由 DSH 拉起）。
  assert.equal(existsSync(join(GOVERNANCE_DIR, 'dist/index.js')), true);
  assert.equal(existsSync(join(GOVERNANCE_DIR, 'dist/integrations/erp-mcp-stdio.js')), true);

  // 4) 编译后的资产加载器指向 dist 内路径，并编译出与源码树一致的 digest。
  const distAssetModule = await import(pathToFileURL(join(GOVERNANCE_DIR, 'dist/integrations/erp-asset.js')).href);
  assert.equal(distAssetModule.ERP_KITTING_ONTOLOGY_SOURCE_PATH.replace(/\\/g, '/').includes('/dist/integrations/erp-assets/'), true);
  assert.equal(existsSync(distAssetModule.ERP_KITTING_ONTOLOGY_SOURCE_PATH), true, `dist loader resolves a missing asset: ${distAssetModule.ERP_KITTING_ONTOLOGY_SOURCE_PATH}`);

  const sourceCompiled = compileErpKittingOntology();
  const distCompiled = distAssetModule.compileErpKittingOntology();
  assert.equal(distCompiled.report.readyForBuild, true);
  assert.equal(distCompiled.report.valid, true);
  assert.equal(distCompiled.compiledDigest, sourceCompiled.compiledDigest);
  assert.equal(distCompiled.sourceDigest, sourceCompiled.sourceDigest);
});

test('构建/发布契约：package.json build 含资产复制脚本；Dockerfile 硬门禁 dist 资产', () => {
  const pkg = JSON.parse(readFileSync(join(GOVERNANCE_DIR, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.build, /tsc -p tsconfig\.json/);
  assert.match(pkg.scripts.build, /scripts\/copy-erp-assets\.mjs/);
  assert.equal(existsSync(join(GOVERNANCE_DIR, 'scripts/copy-erp-assets.mjs')), true);

  const dockerfile = readFileSync(join(GOVERNANCE_DIR, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /RUN npm run build/);
  assert.match(dockerfile, /COPY --from=build \/app\/dist \.\/dist/);
  for (const name of ASSET_FILES) {
    assert.ok(dockerfile.includes(`dist/integrations/erp-assets/${name}`), `Dockerfile must hard-gate dist/integrations/erp-assets/${name}`);
  }
  assert.ok(dockerfile.includes('dist/integrations/erp-mcp-stdio.js'));
});
