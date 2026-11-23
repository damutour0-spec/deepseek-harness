// @mfg/artifact-skill-provider —— EAAGP ARTIFACT 交付 → DSH SkillProvider 桥接（task-8）
//
// 目的：E3-7 采用 ARTIFACT 作为**唯一**技能来源。node-agent 已把验签通过的 skill 字节落盘到
//   <sessionsRoot>/<sessionId>/artifacts/SKILL.<entryRef>@<version>
// （见 node-agent/session-loader.mjs 的 materialize()）。
// 本 provider 只读这些**已验签落盘**的文件并暴露给 DSH，使 Agent 能发现/调用对应 skill。
//
// 明确不做：
//   - 不回退远程 /skills（ADR: docs/adr/E3-7-artifact-single-source.md）
//   - 不重新计算/放宽 digest（字节校验在 node-agent 装载阶段完成，本插件只消费结果）
//   - 任何异常都不得冒泡影响宿主：list/get 失败按「无候选 / undefined」处理
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const inject = ['skills'];

const PROVIDER_NAME = 'mfg-artifact-skills';
const NAME_RE = /^[a-z][a-z0-9-]*$/;
const SKILL_FILE_RE = /^SKILL\.(.+)@([^@/]+)$/;

/** DSH skill 名只允许小写字母/数字/连字符；entryRef（如 skill.e37.01）需规范化。 */
export function sanitizeSkillName(ref) {
  const raw = String(ref ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const name = raw.replace(/^[^a-z]+/, '');
  return NAME_RE.test(name) ? name : '';
}

function safeReadDir(dir) {
  try {
    return existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

/**
 * 扫描 sessionsRoot 下的 ARTIFACT skill 落盘文件。
 * 返回 [{ sessionId, entryRef, version, path, name }]（按 name 去重，新的优先）。
 */
export function discoverArtifactSkills(sessionsRoot, options = {}) {
  const maxSessions = Number(options.maxSessions ?? 200);
  if (typeof sessionsRoot !== 'string' || !sessionsRoot.trim()) return [];
  const found = [];
  for (const sessionId of safeReadDir(sessionsRoot).slice(0, maxSessions)) {
    const artifactsDir = join(sessionsRoot, sessionId, 'artifacts');
    for (const fileName of safeReadDir(artifactsDir)) {
      const match = SKILL_FILE_RE.exec(fileName);
      if (!match) continue;
      const [, entryRef, version] = match;
      const name = sanitizeSkillName(entryRef);
      if (!name) continue;
      found.push({ sessionId, entryRef, version, path: join(artifactsDir, fileName), name });
    }
  }
  // 同名只保留排序最后出现的一条（目录顺序不稳定，按 path 排序保证确定性）
  const byName = new Map();
  for (const item of found.sort((left, right) => String(left.path).localeCompare(String(right.path)))) {
    byName.set(item.name, item);
  }
  return [...byName.values()];
}

function readPayload(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function descriptionOf(payload, name) {
  const raw = payload?.description;
  return typeof raw === 'string' && raw.trim() ? raw : `[artifact skill] ${name}`;
}

function toWhenToUse(value) {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function createArtifactSkillProvider(options = {}) {
  const sessionsRoot = options.sessionsRoot ?? process.env.MFG_ARTIFACT_SKILLS_DIR ?? null;
  const providerName = options.providerName ?? PROVIDER_NAME;
  let scanned = null;
  const scan = () => {
    if (scanned) return scanned;
    scanned = discoverArtifactSkills(sessionsRoot, options);
    return scanned;
  };
  return {
    name: providerName,
    async list() {
      try {
        const candidates = scan().map((item, index) => {
          const payload = readPayload(item.path);
          const candidate = {
            name: item.name,
            description: descriptionOf(payload, item.name),
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'custom',
            provider: providerName,
            rank: index,
            locator: item.path,
            metadata: {
              artifactEntryRef: item.entryRef,
              artifactVersion: item.version,
              sessionId: item.sessionId,
              origin: 'ARTIFACT',
            },
          };
          const whenToUse = toWhenToUse(payload?.whenToUse);
          if (whenToUse) candidate.whenToUse = whenToUse;
          return candidate;
        });
        return { candidates, complete: true };
      } catch {
        return { candidates: [], complete: false };
      }
    },
    async get(candidate) {
      try {
        const name = String(candidate?.name ?? '');
        if (!NAME_RE.test(name)) return undefined;
        const item = scan().find((entry) => entry.name === name || entry.path === candidate?.locator);
        if (!item) return undefined;
        const payload = readPayload(item.path);
        if (!payload) return undefined;
        const out = {
          name,
          description: descriptionOf(payload, name),
          invocation: { modelInvocable: true, userInvocable: true },
          source: 'custom',
          provider: providerName,
          content: typeof payload.skillMarkdown === 'string' ? payload.skillMarkdown : '',
          metadata: {
            artifactEntryRef: item.entryRef,
            artifactVersion: item.version,
            sessionId: item.sessionId,
            origin: 'ARTIFACT',
            outputSchema: payload.outputSchema ?? null,
          },
        };
        const whenToUse = toWhenToUse(payload.whenToUse);
        if (whenToUse) out.whenToUse = whenToUse;
        return out;
      } catch {
        return undefined;
      }
    },
  };
}

export function apply(ctx, config = {}) {
  const provider = createArtifactSkillProvider({
    sessionsRoot: config.sessionsRoot,
    providerName: config.providerName,
    maxSessions: config.maxSessions,
  });
  // registerProvider 返回 disposer，作为插件清理函数（与 @mfg/skill-registry 一致）
  return ctx.skills.registerProvider(() => provider);
}
