#!/usr/bin/env node
/**
 * EAAGP-003 S0 D-05／D-07：把设计包的 canonical Action 注册表快照进 `src/action-registry.data.ts`。
 *
 * 运行时（含编译后的 dist）不读 `.tasks/`，所以注册表以 TS 常量形式随源码分发；
 * `test/sec-action-registry.test.mjs` 校验快照与 `.tasks/review/EAAGP-003/action-registry.json` 一致，
 * 注册表变更后必须重跑本脚本，否则测试失败。
 *
 * 用法：node governance/scripts/gen-action-registry-snapshot.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';

const repo = new URL('../../', import.meta.url);
const source = new URL('.tasks/review/EAAGP-003/action-registry.json', repo);
const target = new URL('../src/action-registry.data.ts', import.meta.url);

const registry = JSON.parse(readFileSync(source, 'utf8'));
const snapshot = {
  schemaVersion: registry.schemaVersion,
  registryId: registry.registryId,
  status: registry.status,
  aliasVersion: registry.aliasVersion,
  actions: registry.actions.map((item) => ({
    action: item.action,
    domain: item.domain,
    resource: item.resource,
    risk: item.risk,
    aliases: item.aliases,
    status: item.status,
    ...(item.owner === undefined ? {} : { owner: item.owner }),
    ...(item.semantics === undefined ? {} : { semantics: item.semantics }),
    ...(item.authorization === undefined ? {} : { authorization: item.authorization }),
  })),
  ambiguousAliases: registry.ambiguousAliases ?? {},
};

const header = `/**
 * AUTOMATED SNAPSHOT of the canonical Action registry — do not edit by hand.
 *
 * Source: \`.tasks/review/EAAGP-003/action-registry.json\` (schemaVersion action-registry-v2).
 * Regenerate with \`node governance/scripts/gen-action-registry-snapshot.mjs\` after any registry change.
 * \`test/sec-action-registry.test.mjs\` fails when this snapshot and the source file diverge, so the
 * runtime never reads \`.tasks/\` (same rule as the approval enums: code is the runtime authority,
 * the design package is validated by tests).
 *
 * EAAGP-003 S0 D-05: \`/authz/check\` must reject unregistered / ambiguous Actions; S0 D-07:
 * audit writes canonical Actions only. Adding an Action requires updating the registry first.
 */

export interface ActionRegistryEntryData {
  action: string;
  domain: string;
  resource: string;
  risk: string;
  aliases: string[];
  status: string;
  owner?: string;
  semantics?: string;
  authorization?: string;
}

export interface ActionRegistryData {
  schemaVersion: string;
  registryId: string;
  status: string;
  aliasVersion: string;
  actions: ActionRegistryEntryData[];
  ambiguousAliases: Record<string, string[]>;
}

export const ACTION_REGISTRY_DATA: ActionRegistryData = `;

writeFileSync(target, `${header}${JSON.stringify(snapshot, null, 2)};\n`, 'utf8');
console.log(`wrote ${target.pathname} (${snapshot.actions.length} actions)`);
