/**
 * EAAGP-PHASE2-P1 / P1-3：真实 RAGFlow Adapter 的**预留接口**（未接真实 RAGFlow，NOT RUN）。
 *
 * 为什么只有骨架：
 *   - O-02（RAGFlow 部署/数据负责人/脱敏数据）未就绪，本卡禁止连接真实 RAGFlow；
 *   - 本类只固定「配置来源 + 凭证 SecretRef + fail-closed 行为」，任何方法被调用都立即抛
 *     `RAGFLOW_REMOTE_NOT_IMPLEMENTED`（503），不发起网络请求、不读取明文凭证；
 *   - 真实实现接入时必须新增契约测试（dataset/document/index/retrieve 对账、ACL 映射、超时/重试），
 *     并保留 mock 作为离线回归，不能用 mock 结果冒充真实验收。
 *
 * 配置（全部来自环境变量，禁止写入资产/版本/日志）：
 *   RAGFLOW_ADAPTER_MODE=ragflow     启用 remote 模式（默认 mock）
 *   RAGFLOW_ENDPOINT=https://...     引擎基地址（不允许带账号密码）
 *   RAGFLOW_API_KEY_SECRET_REF=...   SecretRef 名称（由部署侧注入实际密钥）
 *   RAGFLOW_PROVIDER_REF=...         providerRef（默认 ragflow-provider@1.0.0）
 */
import {
  DEFAULT_RAGFLOW_PROVIDER_REF,
  RagFlowError,
  RAGFLOW_ERROR_CODES,
  type RagflowAdapter,
  type RagflowCreateDatasetInput,
  type RagflowDatasetHandle,
  type RagflowIndexBuildStarted,
  type RagflowPollStatusInput,
  type RagflowPollStatusResult,
  type RagflowRetrieveInput,
  type RagflowRetrieveResult,
  type RagflowStartIndexBuildInput,
  type RagflowUploadDocumentInput,
  type RagflowUploadedDocument,
} from './ragflow-types.js';

export interface RemoteRagFlowConfig {
  endpoint: string;
  secretRef: string;
  providerRef?: string;
}

const MAX_ENDPOINT_LENGTH = 2000;
const SECRET_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,255}$/;

function notImplemented(method: string, providerRef: string): never {
  throw new RagFlowError(
    RAGFLOW_ERROR_CODES.REMOTE_NOT_IMPLEMENTED,
    503,
    `real RAGFlow adapter is a reserved interface; ${method} is NOT RUN until O-02 (use RAGFLOW_ADAPTER_MODE=mock)`,
    { method, providerRef, evidence: 'NOT_RUN', blocker: 'O-02' },
  );
}

export class RemoteRagFlowAdapter implements RagflowAdapter {
  readonly mode = 'remote' as const;
  readonly providerRef: string;
  readonly endpoint: string;
  readonly secretRef: string;

  constructor(config: RemoteRagFlowConfig) {
    const endpoint = String(config.endpoint ?? '').trim();
    const secretRef = String(config.secretRef ?? '').trim();
    if (!/^https?:\/\//i.test(endpoint) || endpoint.length > MAX_ENDPOINT_LENGTH) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
        'RAGFLOW_ENDPOINT must be an http(s) URL', { field: 'RAGFLOW_ENDPOINT' });
    }
    if (!SECRET_REF_PATTERN.test(secretRef)) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
        'RAGFLOW_API_KEY_SECRET_REF must be a SecretRef name (the secret value is injected by deployment, never stored)', {
          field: 'RAGFLOW_API_KEY_SECRET_REF',
        });
    }
    this.endpoint = endpoint;
    this.secretRef = secretRef;
    this.providerRef = config.providerRef?.trim() || DEFAULT_RAGFLOW_PROVIDER_REF;
  }

  async createDataset(_input: RagflowCreateDatasetInput): Promise<RagflowDatasetHandle> {
    return notImplemented('createDataset', this.providerRef);
  }

  async uploadDocument(_input: RagflowUploadDocumentInput): Promise<RagflowUploadedDocument> {
    return notImplemented('uploadDocument', this.providerRef);
  }

  async startIndexBuild(_input: RagflowStartIndexBuildInput): Promise<RagflowIndexBuildStarted> {
    return notImplemented('startIndexBuild', this.providerRef);
  }

  async pollStatus(_input: RagflowPollStatusInput): Promise<RagflowPollStatusResult> {
    return notImplemented('pollStatus', this.providerRef);
  }

  async retrieve(_input: RagflowRetrieveInput): Promise<RagflowRetrieveResult> {
    return notImplemented('retrieve', this.providerRef);
  }
}
