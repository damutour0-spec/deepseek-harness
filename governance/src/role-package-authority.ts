/**
 * GAPC-P0-02：新 RolePackage 把每一项钉到 GAPC-P0-01 的 A Release 读模型。
 *
 * Digest、Release ID、版本和冻结状态只取 `readAuthoritativeAssetRelease` 的返回值。
 * 请求里的 digest 只参与比对，不写入 manifest。
 * Ontology 闭包写在新行的 dependency_manifest 上。旧行保持 NULL，不重算 content_digest。
 * NULL manifest 不是已对账；本模块不改 Listing（那是 GAPC-P0-03）。
 * 不写 release.CONSUMABLE，也不把冻结状态改名。
 */
import { assetError } from './assets/identity.js';
import { readAuthoritativeAssetRelease } from './release-authority-read.js';

type Db = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

export const ROLE_PACKAGE_AUTHORITY_SCHEMA = 'eaagp.role-package-authority/v1';
export const ONTOLOGY_CLOSURE_MISSING = 'ONTOLOGY_CLOSURE_MISSING';

const CLOSURE_GAP = new Set([
  'RELEASE_NOT_FROZEN',
  'RELEASE_NOT_APPROVED',
  'RELEASE_NOT_PUBLISHED',
  'RELEASE_NOT_FOUND',
]);

export interface PinnedComponentRef {
  usageType: string;
  releaseId: string;
  assetId: string;
  claimedDigest: string | null;
}

export interface PinnedOntologyRef {
  releaseId: string;
  assetId: string;
  claimedDigest: string | null;
}

export interface AuthorityManifestEntry {
  usageType: string;
  releaseId: string;
  assetId: string;
  version: string;
  digest: string;
  freezeStatus: string;
}

export interface OntologyClosureEntry {
  releaseId: string;
  assetId: string;
  version: string;
  digest: string;
  dependencyClosure: unknown;
}

export interface RolePackageAuthorityManifest {
  schemaVersion: typeof ROLE_PACKAGE_AUTHORITY_SCHEMA;
  entries: AuthorityManifestEntry[];
  ontologyClosure: OntologyClosureEntry[];
}

export function claimedDigestOf(reference: unknown): string | null {
  if (typeof reference === 'string' || reference == null) return null;
  if (typeof reference !== 'object') return null;
  const raw = (reference as { digest?: unknown; contentDigest?: unknown; compiledDigest?: unknown }).digest
    ?? (reference as { contentDigest?: unknown }).contentDigest
    ?? (reference as { compiledDigest?: unknown }).compiledDigest;
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw assetError(400, 'RELEASE_DIGEST_INVALID', 'digest must be a string');
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : null;
}

/** 旧包与未钉住的行都不是已对账。Listing 不得把 NULL 当成对账通过。 */
export function rolePackageManifestIsAuthorityPinned(manifest: unknown): boolean {
  if (!manifest || typeof manifest !== 'object') return false;
  const body = manifest as { entries?: unknown; ontologyClosure?: unknown };
  if (!Array.isArray(body.entries) || body.entries.length === 0) return false;
  if (!Array.isArray(body.ontologyClosure) || body.ontologyClosure.length === 0) return false;
  const entryPinned = body.entries.every((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const row = entry as AuthorityManifestEntry;
    return typeof row.releaseId === 'string' && row.releaseId.length > 0
      && typeof row.digest === 'string' && row.digest.length > 0
      && row.freezeStatus === 'PUBLISHED'
      && !Object.prototype.hasOwnProperty.call(row, 'consumable');
  });
  const closurePinned = body.ontologyClosure.every((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const row = entry as OntologyClosureEntry;
    return typeof row.releaseId === 'string' && row.releaseId.length > 0
      && typeof row.digest === 'string' && row.digest.length > 0
      && row.dependencyClosure !== undefined
      && !Object.prototype.hasOwnProperty.call(row, 'consumable');
  });
  return entryPinned && closurePinned;
}

function rejectDeprecated(error: any): void {
  if (error?.details?.freezeStatus === 'DEPRECATED') {
    const releaseId = error.details.releaseId ?? 'version';
    throw assetError(409, 'ASSET_VERSION_DEPRECATED', `${releaseId} is deprecated`, error.details);
  }
}

function rejectOntologyGap(error: any, releaseId: string): never {
  rejectDeprecated(error);
  if (CLOSURE_GAP.has(error?.code)) {
    throw assetError(409, ONTOLOGY_CLOSURE_MISSING, 'ontology version is not closed onto an authoritative A release', {
      releaseId,
      cause: error.code,
      freezeStatus: error.details?.freezeStatus ?? null,
    });
  }
  throw error;
}

async function pinOne(
  db: Db,
  tenantId: string,
  releaseId: string,
  claimedDigest: string | null,
  usageType: string,
  assetId: string,
): Promise<AuthorityManifestEntry> {
  let view;
  try {
    view = await readAuthoritativeAssetRelease(db, releaseId, [tenantId], claimedDigest);
  } catch (error: any) {
    if (usageType === 'ontologies') rejectOntologyGap(error, releaseId);
    rejectDeprecated(error);
    throw error;
  }
  return {
    usageType,
    releaseId: view.releaseId,
    assetId,
    version: view.version,
    digest: view.digest,
    freezeStatus: view.freezeStatus,
  };
}

/**
 * 把本次组包的每个组件钉到 A。Ontology 必须出现在 ontologyClosure 里，否则不返回 manifest。
 * 调用方只在校验通过之后插入 RolePackage。
 */
export async function pinRolePackageComponents(
  db: Db,
  input: {
    tenantId: string;
    references: PinnedComponentRef[];
    ontologies: PinnedOntologyRef[];
    /** 组包请求带了 ontology 时为 true：闭包不齐就不返回，调用方不得插入。 */
    requireOntologyClosure: boolean;
  },
): Promise<{ dependencyManifest: RolePackageAuthorityManifest }> {
  const entries: AuthorityManifestEntry[] = [];
  for (const reference of input.references) {
    entries.push(await pinOne(
      db,
      input.tenantId,
      reference.releaseId,
      reference.claimedDigest,
      reference.usageType,
      reference.assetId,
    ));
  }
  const ontologyClosure: OntologyClosureEntry[] = [];
  for (const ontology of input.ontologies) {
    const pinned = await pinOne(
      db,
      input.tenantId,
      ontology.releaseId,
      ontology.claimedDigest,
      'ontologies',
      ontology.assetId,
    );
    const spec = (await db.query(
      'SELECT dependency_closure FROM ontology_spec WHERE asset_version_id=$1',
      [pinned.releaseId],
    )).rows[0];
    if (!spec) {
      throw assetError(409, ONTOLOGY_CLOSURE_MISSING, 'ontology version has no dependency closure on the authoritative release', {
        releaseId: pinned.releaseId,
      });
    }
    ontologyClosure.push({
      releaseId: pinned.releaseId,
      assetId: pinned.assetId,
      version: pinned.version,
      digest: pinned.digest,
      dependencyClosure: spec.dependency_closure ?? {},
    });
    entries.push(pinned);
  }
  if (input.requireOntologyClosure) {
    if (input.ontologies.length === 0 || ontologyClosure.length !== input.ontologies.length) {
      throw assetError(409, ONTOLOGY_CLOSURE_MISSING, 'a new role package requires an ontology closure over authoritative A releases');
    }
    const seen = new Set(ontologyClosure.map((entry) => entry.releaseId));
    for (const ontology of input.ontologies) {
      if (!seen.has(ontology.releaseId)) {
        throw assetError(409, ONTOLOGY_CLOSURE_MISSING, `ontology ${ontology.releaseId} is missing from the manifest closure`, {
          releaseId: ontology.releaseId,
        });
      }
    }
  }
  entries.sort((left, right) => left.usageType.localeCompare(right.usageType) || left.releaseId.localeCompare(right.releaseId));
  ontologyClosure.sort((left, right) => left.assetId.localeCompare(right.assetId) || left.releaseId.localeCompare(right.releaseId));
  return {
    dependencyManifest: {
      schemaVersion: ROLE_PACKAGE_AUTHORITY_SCHEMA,
      entries,
      ontologyClosure,
    },
  };
}

/**
 * 构建时再读一次 A。已钉住的包对不上就拒绝构建；旧包（manifest 为空）保持原构建路径。
 * 返回值的 digest 来自这一次读模型，不回放库存 manifest 里的自报值。
 */
export async function rereadPinnedRolePackageAuthority(
  db: Db,
  rolePackage: { role_id?: string; dependency_manifest?: unknown } | null | undefined,
): Promise<{ dependencyManifest: RolePackageAuthorityManifest } | null> {
  const manifest = rolePackage?.dependency_manifest;
  if (!manifest || typeof manifest !== 'object' || !Array.isArray((manifest as { ontologyClosure?: unknown }).ontologyClosure)) {
    return null;
  }
  const stored = manifest as RolePackageAuthorityManifest;
  const role = (await db.query('SELECT tenant_id FROM role_definition WHERE id=$1', [rolePackage?.role_id])).rows[0];
  const tenantId = typeof role?.tenant_id === 'string' ? role.tenant_id.trim() : '';
  if (!tenantId) {
    throw assetError(422, 'ROLE_TENANT_UNRESOLVED', 'role package has no tenant for the authoritative release read');
  }
  const references: PinnedComponentRef[] = [];
  for (const entry of stored.entries ?? []) {
    if (!entry || entry.usageType === 'ontologies') continue;
    if (typeof entry.digest !== 'string' || !entry.digest.trim() || typeof entry.releaseId !== 'string' || !entry.releaseId.trim()) {
      throw assetError(409, 'RELEASE_DIGEST_MISMATCH', 'pinned manifest entry has no authoritative digest', {
        releaseId: entry?.releaseId ?? null,
      });
    }
    references.push({
      usageType: entry.usageType,
      releaseId: entry.releaseId,
      assetId: entry.assetId,
      claimedDigest: entry.digest,
    });
  }
  const ontologies: PinnedOntologyRef[] = stored.ontologyClosure.map((entry) => {
    if (!entry || typeof entry.digest !== 'string' || !entry.digest.trim() || typeof entry.releaseId !== 'string') {
      throw assetError(409, ONTOLOGY_CLOSURE_MISSING, 'stored ontology closure is missing an authoritative digest');
    }
    return {
      releaseId: entry.releaseId,
      assetId: entry.assetId,
      claimedDigest: entry.digest,
    };
  });
  return pinRolePackageComponents(db, { tenantId, references, ontologies, requireOntologyClosure: true });
}
