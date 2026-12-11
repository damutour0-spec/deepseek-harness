// `@mfg/ontology-provider`（节点侧实现）：已校验落盘的 ONTOLOGY compiled JSON → DSH 读取桥。
//
// 与 `bundles/artifact-skill-provider` 同模式（task-8 / E3-7）：
//   - 只读 node-agent 写入的内容寻址目录 `<ontologiesRoot>/<assetId>/<version>/ontology.json`；
//   - 读取时**重新校验** sha256(canonical bytes) 与装载记录（不信任目录名、不放宽 digest）；
//   - 不回退远程来源；任何异常不冒泡到宿主：list() 失败 → { candidates: [], complete:false }，
//     get() 失败 → undefined（根因留在 `lastError`，供节点排障/测试断言）。
//
// 注册边界（NOT DONE，需跨卡协调）：
//   DSH 当前没有 ontology provider 注册点（`bundles/**` 与本卡允许目录都不含它；治理面 patch 由
//   `compiler.ts` 生成）。本模块提供与 DSH provider 契约一致的对象，`apply(ctx)` 只在宿主确实
//   暴露 `ctx.ontologies.registerProvider` 时注册；否则返回 no-op disposer，绝不伪造"已注册"。
//
// 注入 ≠ 授权：provider 只暴露语义（compiled JSON）；工具调用仍必须经 Tool Gateway/PDP/PEP。
import { canonicalJson } from './session-protocol.mjs';
import { listOntologyArtifacts, readOntologyArtifact, readOntologyRecord } from './ontology-artifact.mjs';

export const ONTOLOGY_PROVIDER_NAME = 'mfg-ontologies';

/**
 * 构造 ONTOLOGY provider（DSH provider 契约：`{ name, list(), get() }`）。
 * @param {{ontologiesRoot?:string, providerName?:string, maxAssets?:number, maxVersions?:number}} options
 */
export function createOntologyProvider(options = {}) {
  const root = options.ontologiesRoot ?? process.env.MFG_ONTOLOGY_DIR ?? null;
  const providerName = options.providerName ?? ONTOLOGY_PROVIDER_NAME;
  const state = { lastError: null };

  const locate = (candidate) => {
    if (typeof candidate?.assetId === 'string' && candidate.assetId
      && typeof candidate?.version === 'string' && candidate.version) {
      return { assetId: candidate.assetId, version: candidate.version };
    }
    if (typeof candidate?.locator === 'string' && candidate.locator) {
      const parts = candidate.locator.replace(/\\/g, '/').split('/').filter(Boolean);
      // <root>/<assetId>/<version>/ontology.json
      if (parts.length >= 3) return { assetId: parts[parts.length - 3], version: parts[parts.length - 2] };
    }
    return null;
  };

  return {
    name: providerName,
    /** 最近一次 list()/get() 的失败原因（不向上抛，便于节点审计；成功时清空）。 */
    get lastError() {
      return state.lastError;
    },
    async list() {
      try {
        state.lastError = null;
        const candidates = listOntologyArtifacts(root, options).map((item) => {
          // 只读 sidecar 元数据，不解析大对象；真正内容由 get() 校验后返回。
          const record = readOntologyRecord(root, item);
          return {
            ref: item.assetId,
            assetId: item.assetId,
            version: item.version,
            provider: providerName,
            source: 'custom',
            locator: item.path,
            ...(typeof record?.digest === 'string' ? { digest: record.digest } : {}),
            ...(typeof record?.schemaVersion === 'string' ? { schemaVersion: record.schemaVersion } : {}),
          };
        });
        return { candidates, complete: true };
      } catch (error) {
        state.lastError = { code: error?.code ?? 'ONTOLOGY_PROVIDER_LIST_FAILED', message: error?.message ?? String(error) };
        return { candidates: [], complete: false };
      }
    },
    async get(candidate) {
      try {
        const located = locate(candidate);
        if (!located) return undefined;
        if (typeof candidate?.digest === 'string' && candidate.digest) {
          // 目录名不是信任来源：先按候选 digest 与装载记录比对（内容由 readOntologyArtifact 复核）。
          const record = readOntologyRecord(root, located);
          if (record && typeof record.digest === 'string' && record.digest !== candidate.digest) {
            state.lastError = {
              code: 'LOAD_ONTOLOGY_DIGEST_MISMATCH',
              message: `requested ontology digest ${candidate.digest} does not match stored ${record.digest}`,
            };
            return undefined;
          }
        }
        const artifact = readOntologyArtifact(root, located);
        if (!artifact) return undefined;
        state.lastError = null;
        return {
          name: `${artifact.assetId}@${artifact.version}`,
          ref: artifact.assetId,
          assetId: artifact.assetId,
          version: artifact.version,
          digest: artifact.digest,
          schemaVersion: artifact.schemaVersion,
          sourceDigest: artifact.sourceDigest,
          compilerVersion: artifact.compilerVersion,
          mediaType: artifact.mediaType,
          toolRefs: artifact.toolRefs,
          provider: providerName,
          source: 'custom',
          locator: artifact.path,
          // compiled JSON 的原文字节（canonical），DSH/上层按需解析；不做授权判定。
          content: canonicalJson(artifact.compiled),
          ontology: artifact.compiled,
          metadata: {
            assetId: artifact.assetId,
            version: artifact.version,
            digest: artifact.digest,
            schemaVersion: artifact.schemaVersion,
            sourceDigest: artifact.sourceDigest,
            compilerVersion: artifact.compilerVersion,
            mediaType: artifact.mediaType,
            origin: 'ARTIFACT',
            authorization: 'none: ontology injection is not a grant',
          },
        };
      } catch (error) {
        state.lastError = { code: error?.code ?? 'ONTOLOGY_PROVIDER_GET_FAILED', message: error?.message ?? String(error) };
        return undefined;
      }
    },
  };
}

/**
 * Cordis 插件入口（与 artifact-skill-provider 的 `apply(ctx, config)` 同形）。
 * 没有 ontology 注册点时返回 no-op disposer；调用方不得据此认为 DSH 已能读取 ONTOLOGY。
 */
export function apply(ctx, config = {}) {
  const provider = createOntologyProvider({
    ontologiesRoot: config.ontologiesRoot,
    providerName: config.providerName,
    maxAssets: config.maxAssets,
    maxVersions: config.maxVersions,
  });
  const registry = ctx?.ontologies;
  if (!registry || typeof registry.registerProvider !== 'function') {
    return () => {};
  }
  return registry.registerProvider(() => provider);
}
