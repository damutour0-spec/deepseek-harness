/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：SecretRef 解析（凭证只存引用，不落明文）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §6.2。
 *
 * 方案（M1 mock 优先）：
 *   - 引用形态：`env:<NAME>`（进程环境）或 `file:<abs-or-rel-path>`（受控凭证文件，读取后去尾换行）；
 *   - `vault:`/`kms:` 等企业密钥系统只预留接口：`SecretResolver` 端口可由接入方替换，
 *     本卡不实现、不引入依赖（NOT RUN）；
 *   - 配置对象里**只允许** SecretRef；出现 `apiKey/password/token/secret` 明文值一律
 *     `ERP_CONFIG_INVALID` 拒绝（见 `assertNoPlaintextCredentialField`）；
 *     例外：`apiKeyHeader` 是请求头**名**（如 `x-api-key`），不是密钥本身，允许普通字符串；
 *   - 解析结果只在请求头构造时短暂存在，不写入配置、审计、错误信息或日志。
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve as resolvePath } from 'node:path';
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import type { SecretRef, SecretResolver, SecretScheme } from './erp-types.js';

const SCHEMES: readonly SecretScheme[] = Object.freeze(['env', 'file']);
const REF_PATTERN = /^(env|file):(.+)$/;

/** 允许的引用前缀（用于错误提示，不含任何真实值）。 */
export const SECRET_REF_SCHEMES = SCHEMES;

export function parseSecretRef(value: unknown, field = 'secretRef'): SecretRef {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `${field} must be a SecretRef string (env:<NAME> or file:<path>)`);
  }
  const match = REF_PATTERN.exec(value.trim());
  if (!match) {
    throw new ErpError(
      ERP_ERROR_CODES.CONFIG_INVALID,
      `${field} must use a supported SecretRef scheme (env:<NAME> or file:<path>); plaintext credentials are rejected`,
    );
  }
  const scheme = match[1] as SecretScheme;
  const name = match[2].trim();
  if (!name) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, `${field} SecretRef is missing its target name/path`);
  }
  return { scheme, name };
}

export function secretRefToString(ref: SecretRef): string {
  return `${ref.scheme}:${ref.name}`;
}

/** 凭证字段名（用于配置校验；这些键只接受 SecretRef 字符串）。 */
const CREDENTIAL_FIELD_PATTERN = /(api[-_]?key|password|passwd|token|secret|credential)/i;

/**
 * 名字命中凭证模式、但值**不是**凭证的字段（task-74）。
 *
 * `apiKeyHeader` 是携带密钥的请求头**名**（默认 `x-api-key`），由运维用普通 env 字符串配置；
 * 真正的密钥仍在 `apiKey` / `password` / `token` 字段，必须为 SecretRef。
 */
const NON_CREDENTIAL_FIELD_NAMES: ReadonlySet<string> = new Set(['apiKeyHeader', 'api_key_header']);

/**
 * 配置校验：凭证字段必须是 SecretRef（`env:`/`file:`），任何看似明文的值直接拒绝。
 * 递归检查，覆盖嵌套配置；数组元素若为字符串也按同样规则。
 * `apiKeyHeader` 等非凭证字段（请求头名）不参与此校验。
 */
export function assertNoPlaintextCredentialField(value: unknown, path = 'config'): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoPlaintextCredentialField(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const childPath = `${path}.${key}`;
    const credentialField = CREDENTIAL_FIELD_PATTERN.test(key) && !NON_CREDENTIAL_FIELD_NAMES.has(key);
    if (typeof entry === 'string' && credentialField && !REF_PATTERN.test(entry.trim())) {
      throw new ErpError(
        ERP_ERROR_CODES.CONFIG_INVALID,
        `${childPath} must be a SecretRef (env:<NAME> or file:<path>); plaintext credentials are not accepted`,
      );
    }
    assertNoPlaintextCredentialField(entry, childPath);
  }
}

export function createEnvSecretResolver(env: NodeJS.ProcessEnv = process.env): SecretResolver {
  return {
    async resolve(ref: SecretRef): Promise<string> {
      if (ref.scheme !== 'env') {
        throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, `secret ref ${secretRefToString(ref)} is not an env ref`);
      }
      const value = env[ref.name];
      if (typeof value !== 'string' || !value.length) {
        // 只报引用名，不回显值（值本来也不存在）。
        throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, `secret env:${ref.name} is not set`);
      }
      return value;
    },
  };
}

export function createFileSecretResolver(options: { baseDir?: string } = {}): SecretResolver {
  const baseDir = options.baseDir ?? process.cwd();
  return {
    async resolve(ref: SecretRef): Promise<string> {
      if (ref.scheme !== 'file') {
        throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, `secret ref ${secretRefToString(ref)} is not a file ref`);
      }
      const target = isAbsolute(ref.name) ? ref.name : resolvePath(baseDir, ref.name);
      let raw: string;
      try {
        raw = await readFile(target, 'utf8');
      } catch {
        // 不返回底层错误（可能包含宿主路径细节）；只报引用名。
        throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, `secret file:${ref.name} cannot be read`);
      }
      const value = raw.replace(/\r?\n$/, '');
      if (!value) {
        throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, `secret file:${ref.name} is empty`);
      }
      return value;
    },
  };
}

/** 默认解析器：env 优先、file 兜底；其他 scheme 由接入方替换端口实现。 */
export function createDefaultSecretResolver(options: { env?: NodeJS.ProcessEnv; baseDir?: string } = {}): SecretResolver {
  const envResolver = createEnvSecretResolver(options.env ?? process.env);
  const fileResolver = createFileSecretResolver({ baseDir: options.baseDir });
  return {
    async resolve(ref: SecretRef): Promise<string> {
      return ref.scheme === 'env' ? envResolver.resolve(ref) : fileResolver.resolve(ref);
    },
  };
}
