import { digestContent } from './compiler.js';

export const CONTEXT_SECTIONS = ['enterprise', 'domain', 'role', 'work', 'realtime'] as const;
export type ContextSection = typeof CONTEXT_SECTIONS[number];
export type ContextItem = {
  key: string;
  section: ContextSection;
  name: string;
  text: string;
  sourceRef: string;
  sourceVersion?: string;
  stable: boolean;
  contentDigest: string;
  locator?: unknown;
};

export function estimateTokens(text: string) {
  let units = 0;
  for (const character of text) units += /[\u3400-\u9fff\uf900-\ufaff]/.test(character) ? 1 : 0.25;
  return Math.max(1, Math.ceil(units));
}

function truncateToTokens(text: string, budget: number) {
  if (budget <= 0) return '';
  let low = 0;
  let high = Array.from(text).length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = Array.from(text).slice(0, middle).join('');
    if (estimateTokens(candidate) <= budget) low = middle;
    else high = middle - 1;
  }
  return Array.from(text).slice(0, low).join('');
}

export function composeContext(items: ContextItem[], tokenBudget: number) {
  const ordered = [...items].sort((left, right) => CONTEXT_SECTIONS.indexOf(left.section) - CONTEXT_SECTIONS.indexOf(right.section));
  const stableTokens = ordered.filter((item) => item.stable).reduce((total, item) => total + estimateTokens(item.text), 0);
  const estimatedTokens = ordered.reduce((total, item) => total + estimateTokens(item.text), 0);
  const manifest: Array<Record<string, unknown>> = [];
  const injected: Array<ContextItem & { estimatedTokens: number; truncated: boolean }> = [];
  let remaining = tokenBudget;
  let trimmedCount = 0;
  let conflictCount = 0;
  const stableKeys = new Set(ordered.filter((item) => item.stable).map((item) => item.key));
  const failed = stableTokens > tokenBudget;

  for (const item of ordered) {
    const tokens = estimateTokens(item.text);
    const base = {
      key: item.key, section: item.section, name: item.name, sourceRef: item.sourceRef,
      sourceVersion: item.sourceVersion ?? null, stable: item.stable, contentDigest: item.contentDigest,
      locator: item.locator ?? null, estimatedTokens: tokens,
    };
    if (!item.stable && stableKeys.has(item.key)) {
      conflictCount += 1;
      manifest.push({ ...base, injection: 'blocked', reason: 'priority_conflict' });
      continue;
    }
    if (failed) {
      manifest.push({ ...base, injection: 'blocked', reason: 'stable_context_over_budget' });
      continue;
    }
    if (item.stable) {
      remaining -= tokens;
      injected.push({ ...item, estimatedTokens: tokens, truncated: false });
      manifest.push({ ...base, injection: 'injected', injectedTokens: tokens, reason: null });
      continue;
    }
    if (remaining <= 0) {
      trimmedCount += 1;
      manifest.push({ ...base, injection: 'omitted', injectedTokens: 0, reason: 'token_budget' });
      continue;
    }
    const truncated = tokens > remaining;
    const text = truncated ? truncateToTokens(item.text, remaining) : item.text;
    const injectedTokens = estimateTokens(text);
    remaining -= injectedTokens;
    if (truncated) trimmedCount += 1;
    injected.push({ ...item, text, contentDigest: digestContent(text), estimatedTokens: injectedTokens, truncated });
    manifest.push({ ...base, injection: truncated ? 'truncated' : 'injected', injectedTokens, reason: truncated ? 'token_budget' : null });
  }
  return {
    status: failed ? 'failed' : 'passed', manifest, injected, estimatedTokens,
    injectedTokens: failed ? 0 : tokenBudget - remaining, trimmedCount, conflictCount,
    stableTokens,
  };
}
