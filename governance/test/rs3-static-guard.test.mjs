// RS-3 静态护栏。
// U-03：governance/db 的 SQL 必须登记在 migrations.mjs，按 migrate-up 的 `--` 剥离和 `;` 切分后不得含函数体或 DO $$。
// U-04：npm test 只收集 test/*.test.mjs，tsconfig include 保持 src，不收 src/**/__tests__。
// U-06：已知语义不得再 CREATE TABLE；share_grant 的源码插入点只留在 share-grant-service.ts。
// Action：governance/src 里 action: 字面量必须能在 action-registry.json 解析为 canonical 或唯一别名。
// 条数从注册表读取，不把 188 / 49 写进断言。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE = join(HERE, '..');
const REPO = join(GOVERNANCE, '..');
const DB_DIR = join(GOVERNANCE, 'src', '..', 'db');
const SRC_DIR = join(GOVERNANCE, 'src');
const REGISTRY_PATH = join(REPO, '.tasks/review/EAAGP-003/action-registry.json');
const ARCHITECTURE_PATH = join(REPO, '.tasks/review/EAAGP-001/architecture-design-package.md');
const TEST_SCRIPT = 'node --import tsx --test test/*.test.mjs';
const UI_SCRIPT = 'node scripts/test-ui-runtime.mjs';
const SHARE_GRANT_WRITER = 'src/assets/share-grant-service.ts';
const CALL_ROOTS = ['assets', 'tools', 'candidates', 'dependencies', 'slices'];
const LEGACY_SHORT_NAMES = [
  'readMetadata',
  'readEvaluation',
  'readEndpoint',
  'readSecretRef',
  'highRiskApprove',
  'readRuntimeReference',
  'readSourceTaskRun',
  'attachEvidence',
  'readGraph',
];
// GAPA-R1-03-MANIFEST-LIFECYCLE：ast.version.evaluate 已在 canonical 注册表登记，不再是基线例外。
// 剩余的 ast.permission.read 仍是 P0 审计/权限事件名，本片不改 action-registry；多出来的名字失败并被点名。
const KNOWN_UNREGISTERED_ACTIONS = [
  'src/asset-permission.ts ast.permission.read',
];

const SEMANTIC_GROUPS = [
  {
    allowed: new Set(['ontology_term_mappings', 'ontology_terms']),
    match: (table) => table === 'ontology_terms' || table.startsWith('ontology_term_') || table.startsWith('ontology_terms_'),
  },
  {
    allowed: new Set(['schema_import_runs', 'schema_imports']),
    match: (table) => table === 'schema_imports' || table.startsWith('schema_import_'),
  },
  {
    allowed: new Set(['tool_connector_bindings', 'tool_runtime_bindings']),
    match: (table) => /^tool_.+_bindings?$/.test(table),
  },
  {
    allowed: new Set(['skill_regression_fixtures']),
    match: (table) => table.startsWith('skill_regression'),
  },
  {
    allowed: new Set(['share_grant']),
    match: (table) => table === 'share_grant' || table.startsWith('share_grant_'),
  },
  {
    allowed: new Set(['variant_revisions', 'variant_conflicts', 'variant_materializations']),
    match: (table) => /^variant_(?:revisions|conflicts|materializations)(?:_|$)/.test(table),
  },
  {
    allowed: new Set(['dependency_closures', 'impact_analyses', 'impact_analysis_items']),
    match: (table) => table === 'dependency_closures' || table.startsWith('dependency_closure_') || table.startsWith('impact_analys'),
  },
  {
    allowed: new Set([
      'asset_candidates',
      'candidate_transformations',
      'candidate_reviews',
      'candidate_regression_evidence',
      'candidate_handoffs',
    ]),
    match: (table) => table === 'asset_candidates' || table.startsWith('asset_candidate_') || table.startsWith('candidate_'),
  },
];

const ACTION_NAME = `(?:(?:ast|rbr|sec|mkt|fleet|run|kcx|dsh)\\.[a-z0-9]+\\.[a-z0-9]+|${LEGACY_SHORT_NAMES.join('|')})`;
const ACTION_FIELD = new RegExp(String.raw`\baction\s*[:=]\s*['"](${ACTION_NAME})['"]`, 'g');
const QUOTED_ACTION = new RegExp(String.raw`['"](${ACTION_NAME})['"]`, 'g');

function slash(path) {
  return path.replaceAll('\\', '/');
}

function stripJsComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function stripSqlComments(sql) {
  return sql.replace(/--[^\n]*/g, '');
}

function walkTs(dir, acc = []) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) walkTs(path, acc);
    else if (name.name.endsWith('.ts')) acc.push(path);
  }
  return acc;
}

function loadRegistry() {
  const json = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
  const canonical = new Set(json.actions.map((item) => item.action));
  const aliasTargets = new Map();
  for (const item of json.actions) {
    for (const alias of item.aliases ?? []) {
      const hits = aliasTargets.get(alias) ?? [];
      hits.push(item.action);
      aliasTargets.set(alias, hits);
    }
  }
  for (const [alias, hits] of Object.entries(json.ambiguousAliases ?? {})) aliasTargets.set(alias, [...hits]);
  return { json, canonical, aliasTargets };
}

function resolutionKind(registry, name) {
  if (registry.canonical.has(name)) return 'canonical';
  const hits = registry.aliasTargets.get(name);
  if (!hits || hits.length === 0) return 'unregistered';
  if (hits.length > 1) return 'ambiguous';
  return 'alias';
}

function registered(registry, name) {
  if (LEGACY_SHORT_NAMES.includes(name)) return false;
  const kind = resolutionKind(registry, name);
  return kind === 'canonical' || kind === 'alias';
}

function actionFieldProblems(filename, source, registry) {
  const problems = [];
  for (const match of stripJsComments(source).matchAll(ACTION_FIELD)) {
    if (!registered(registry, match[1])) problems.push(`${slash(filename)} ${match[1]}`);
  }
  return problems;
}

function quotedActionProblems(filename, source, registry) {
  const problems = [];
  for (const match of stripJsComments(source).matchAll(QUOTED_ACTION)) {
    if (!registered(registry, match[1])) problems.push(`${slash(filename)} ${match[1]}`);
  }
  return problems;
}

function uniqueSorted(items) {
  return [...new Set(items)].sort();
}

function sqlFiles() {
  return readdirSync(DB_DIR).filter((name) => statSync(join(DB_DIR, name)).isFile() && name.endsWith('.sql')).sort();
}

function registrationProblems(diskSql, listed) {
  const problems = [];
  const disk = new Set(diskSql);
  const seen = new Set();
  for (const name of listed) {
    if (!disk.has(name)) problems.push(`missing file ${name}`);
    if (seen.has(name)) problems.push(`duplicate registration ${name}`);
    seen.add(name);
  }
  for (const name of diskSql) {
    if (!seen.has(name)) problems.push(`unregistered sql ${name}`);
  }
  return problems.sort();
}

function migrationShapeProblems(filename, sql) {
  const stripped = stripSqlComments(sql);
  const problems = [];
  if (/\bDO\s+\$\$/i.test(stripped)) problems.push(`${filename}: DO $$`);
  if (/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b/i.test(stripped) || /\bCREATE\s+TRIGGER\b/i.test(stripped)) {
    problems.push(`${filename}: function body`);
  } else if (/\$\$/.test(stripped)) problems.push(`${filename}: DO $$`);
  return problems;
}

function createTableSites(filename, sql) {
  const sites = [];
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
  for (const match of stripSqlComments(sql).matchAll(re)) sites.push({ file: filename, table: match[1].toLowerCase() });
  return sites;
}

function semanticGroup(table) {
  return SEMANTIC_GROUPS.find((group) => group.match(table)) ?? null;
}

function semanticProblems(sites) {
  const problems = [];
  const counts = new Map();
  for (const site of sites) {
    const group = semanticGroup(site.table);
    if (!group) continue;
    counts.set(site.table, (counts.get(site.table) ?? 0) + 1);
    if (!group.allowed.has(site.table)) problems.push(`${site.file} CREATE TABLE ${site.table}`);
  }
  for (const [table, count] of counts) {
    if (count > 1) problems.push(`duplicate CREATE TABLE ${table}`);
  }
  return problems.sort();
}

function testPathProblems(script, include, uiScript) {
  const problems = [];
  const banned = ['src/**/__tests__', 'tests/integration', 'tests/browser'];
  if (script !== TEST_SCRIPT) problems.push(`npm test script is ${script}`);
  if (JSON.stringify(include) !== '["src"]') problems.push(`tsconfig include is ${JSON.stringify(include)}`);
  if (uiScript !== UI_SCRIPT) problems.push(`test:ui script is ${uiScript}`);
  const haystack = `${script}\n${include.join('\n')}`;
  for (const token of banned) {
    if (haystack.includes(token)) problems.push(token);
  }
  return uniqueSorted(problems);
}

function testsInsideSrc() {
  const problems = [];
  function walk(dir) {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) {
        if (name.name === '__tests__') problems.push(slash(path.slice(SRC_DIR.length + 1)));
        else walk(path);
      } else if (/\.test\.tsx?$/.test(name.name)) problems.push(slash(path.slice(SRC_DIR.length + 1)));
    }
  }
  walk(SRC_DIR);
  return problems.sort();
}

function shareGrantWriters() {
  const problems = [];
  for (const file of walkTs(SRC_DIR)) {
    const relative = slash(file.slice(SRC_DIR.length + 1));
    const source = stripJsComments(readFileSync(file, 'utf8'));
    if (/INSERT\s+INTO\s+share_grant/i.test(source) && relative !== SHARE_GRANT_WRITER.slice('src/'.length)) {
      problems.push(`src/${relative} INSERT INTO share_grant`);
    }
  }
  return problems.sort();
}

const registry = loadRegistry();
const { migrations } = await import(pathToFileURL(join(DB_DIR, 'migrations.mjs')).href);
const diskSql = sqlFiles();
const corpusSites = diskSql.flatMap((name) => createTableSites(name, readFileSync(join(DB_DIR, name), 'utf8')));

test('U-03：db 里的 SQL 都登记在 migrations.mjs，且文件都在', () => {
  assert.deepEqual(registrationProblems(diskSql, migrations), []);
});

test('U-03 阴性：未登记的 SQL 文件被点名', () => {
  const named = registrationProblems(['schema.sql', 'migration-v99-rs3-unregistered.sql'], ['schema.sql']);
  assert.deepEqual(named, ['unregistered sql migration-v99-rs3-unregistered.sql']);
});

test('U-03：已登记 SQL 按分号切分时没有函数体或 DO $$', () => {
  const problems = [];
  for (const name of migrations) {
    problems.push(...migrationShapeProblems(name, readFileSync(join(DB_DIR, name), 'utf8')));
  }
  assert.deepEqual(problems, []);
});

test('U-03 阴性：DO $$ 和函数体被点名，注释里的字样不算', () => {
  const sample = [
    'CREATE TABLE share_grant (id text);',
    'DO $$',
    'BEGIN',
    '  PERFORM 1;',
    'END $$;',
    'CREATE FUNCTION rs3_bad() RETURNS void AS $$ BEGIN RETURN; END $$;',
  ].join('\n');
  assert.deepEqual(migrationShapeProblems('rs3-negative.sql', sample), [
    'rs3-negative.sql: DO $$',
    'rs3-negative.sql: function body',
  ]);
  assert.deepEqual(migrationShapeProblems('comment.sql', '-- runner rejects DO $$\nSELECT 1;\n'), []);
});

test('U-04：npm test 只收集 test/*.test.mjs，tsconfig include 只有 src', () => {
  const pkg = JSON.parse(readFileSync(join(GOVERNANCE, 'package.json'), 'utf8'));
  const tsconfig = JSON.parse(readFileSync(join(GOVERNANCE, 'tsconfig.json'), 'utf8'));
  assert.deepEqual(testPathProblems(pkg.scripts.test, tsconfig.include, pkg.scripts['test:ui']), []);
  assert.deepEqual(testsInsideSrc(), []);
});

test('U-04 阴性：src/**/__tests__ 路径被点名', () => {
  const named = testPathProblems(
    'node --import tsx --test src/**/__tests__/*.test.ts',
    ['src', 'src/**/__tests__'],
    UI_SCRIPT,
  );
  assert.equal(named.includes('src/**/__tests__'), true);
  assert.equal(named.includes('npm test script is node --import tsx --test src/**/__tests__/*.test.ts'), true);
  assert.equal(named.includes('tsconfig include is ["src","src/**/__tests__"]'), true);
});

test('U-06：已知语义的 CREATE TABLE 只有既有那一张，share_grant 只有一个源码插入点', () => {
  assert.deepEqual(semanticProblems(corpusSites), []);
  assert.deepEqual(shareGrantWriters(), []);
});

test('U-06 阴性：再 CREATE TABLE share_grant 或 ontology_terms_v2 被点名', () => {
  const sample = [
    'CREATE TABLE share_grant (id text);',
    'CREATE TABLE ontology_terms_v2 (id text);',
  ].join('\n');
  const sites = corpusSites.concat(createTableSites('rs3-negative.sql', sample));
  assert.deepEqual(semanticProblems(sites), [
    'duplicate CREATE TABLE share_grant',
    'rs3-negative.sql CREATE TABLE ontology_terms_v2',
  ]);
});

test('Action：001 调用根目录里的字面量都已登记', () => {
  const problems = [];
  for (const root of CALL_ROOTS) {
    for (const file of walkTs(join(SRC_DIR, root))) {
      const relative = slash(file.slice(GOVERNANCE.length + 1));
      problems.push(...quotedActionProblems(relative, readFileSync(file, 'utf8'), registry));
    }
  }
  assert.deepEqual(problems, []);
});

test('Action：src 里新增的未登记 action 字面量会被点名', () => {
  const found = [];
  for (const file of walkTs(SRC_DIR)) {
    const relative = slash(file.slice(GOVERNANCE.length + 1));
    found.push(...actionFieldProblems(relative, readFileSync(file, 'utf8'), registry));
  }
  const unique = uniqueSorted(found);
  const extra = unique.filter((item) => !KNOWN_UNREGISTERED_ACTIONS.includes(item));
  const missing = KNOWN_UNREGISTERED_ACTIONS.filter((item) => !unique.includes(item));
  assert.deepEqual(extra, [], `unregistered actions:\n${extra.join('\n')}`);
  assert.deepEqual(missing, [], `baseline drifted:\n${missing.join('\n')}`);
});

test('阴性注入：未登记动作和短名被逐一点名，登记过的名字留下', () => {
  const source = [
    "export const bad = { action: 'ast.rs3.unregistered' };",
    "export const legacy = { action: 'readMetadata' };",
    "export const ok = { action: 'ast.asset.read' };",
  ].join('\n');
  assert.deepEqual(actionFieldProblems('src/assets/injected.ts', source, registry), [
    'src/assets/injected.ts ast.rs3.unregistered',
    'src/assets/injected.ts readMetadata',
  ]);
  assert.deepEqual(quotedActionProblems('src/assets/injected.ts', "export const name = 'ast.rs3.unregistered';\nexport const short = 'readMetadata';\n", registry), [
    'src/assets/injected.ts ast.rs3.unregistered',
    'src/assets/injected.ts readMetadata',
  ]);
});

test('C-7：架构注记条数等于 action-registry.json，引用块不写死旧的 44', () => {
  const doc = readFileSync(ARCHITECTURE_PATH, 'utf8');
  const block = doc.match(/<!-- rs0-registry-citation\r?\n([\s\S]*?)-->/);
  assert.ok(block, 'architecture package must carry rs0-registry-citation');
  const citation = Object.fromEntries(block[1].trim().split(/\r?\n/).map((line) => {
    const index = line.indexOf(':');
    return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
  }));
  const astCount = registry.json.actions.filter((item) => String(item.action).startsWith('ast.')).length;
  assert.equal(citation.aliasVersion, registry.json.aliasVersion);
  assert.equal(Number(citation.actionCount), registry.json.actions.length);
  assert.equal(Number(citation.astActionCount), astCount);
  assert.equal(block[1].includes('44'), false);
  assert.equal(registry.json.aliasVersion.length > 0, true);
  assert.equal(registry.json.actions.length > 0, true);
  assert.equal(astCount > 0, true);
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  assert.equal(/assert\.equal\([^;\n]*\b188\b/.test(self), false);
  assert.equal(/assert\.equal\([^;\n]*\bastActionCount,\s*49\b/.test(self), false);
});
