// 远程 SkillProvider（M1-5）：从中心技能库（治理面 /skills）拉取 skill
// 契约：ctx.skills.registerProvider(create) → { name, list, get }
export const inject = ['skills'];

// DSH skill loader 校验：description 非空、whenToUse 必须是 string（缺省时省略该字段）。
// 治理面历史数据/冒烟脚本可能漏传，这里统一兜底。
function ensureDescription(s) {
  const raw = s?.description;
  const hasDesc = typeof raw === 'string' && raw.trim().length > 0;
  return {
    description: hasDesc ? raw : `[missing description] skill "${s?.name ?? 'unknown'}" — please backfill in governance /skills`,
    missingDescription: !hasDesc,
  };
}

// whenToUse 只允许非空 string，否则返回 undefined（由调用方省略该字段）
function toWhenToUse(v) {
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined;
}

// 技能名只允许小写字母/数字/连字符，且以字母开头；非法名直接跳过，避免污染 DSH
const NAME_RE = /^[a-z][a-z0-9-]*$/;
function isValidName(name) {
  return typeof name === 'string' && NAME_RE.test(name);
}

export function apply(ctx, config) {
  const registryUrl = (config?.registryUrl || 'http://localhost:3000/skills').replace(/\/+$/, '');
  const providerName = 'mfg-skill-registry';

  const provider = {
    name: providerName,
    async list(options = {}) {
      try {
        const res = await fetch(registryUrl, { signal: options.signal });
        if (!res.ok) return { candidates: [], complete: false };
        const data = await res.json();
        const skills = Array.isArray(data) ? data : (data.skills ?? []);
        const candidates = skills
          .filter((s) => isValidName(s.name))
          .map((s, i) => {
          const { description, missingDescription } = ensureDescription(s);
          const candidate = {
            name: s.name,
            description,
            invocation: s.invocation ?? { modelInvocable: true, userInvocable: true },
            source: 'custom',
            provider: providerName,
            rank: i,
            locator: s.name,
            metadata: { ...(s.metadata ?? {}), missingDescription },
          };
          const w = toWhenToUse(s.whenToUse);
          if (w) candidate.whenToUse = w;
          return candidate;
        });
        return { candidates, complete: true };
      } catch {
        return { candidates: [], complete: false };
      }
    },
    async get(candidate, options = {}) {
      try {
        if (!isValidName(candidate.name)) return undefined;
        const res = await fetch(`${registryUrl}/${encodeURIComponent(candidate.name)}`, {
          signal: options.signal,
        });
        if (!res.ok) return undefined;
        const s = await res.json();
        const { description, missingDescription } = ensureDescription(s);
        const out = {
          name: s.name,
          description,
          invocation: s.invocation ?? { modelInvocable: true, userInvocable: true },
          source: 'custom',
          provider: providerName,
          content: s.content ?? '',
          metadata: { ...(s.metadata ?? {}), missingDescription },
        };
        const w = toWhenToUse(s.whenToUse);
        if (w) out.whenToUse = w;
        return out;
      } catch {
        return undefined;
      }
    },
  };

  // registerProvider 返回 disposer，作为插件清理函数
  return ctx.skills.registerProvider(() => provider);
}
