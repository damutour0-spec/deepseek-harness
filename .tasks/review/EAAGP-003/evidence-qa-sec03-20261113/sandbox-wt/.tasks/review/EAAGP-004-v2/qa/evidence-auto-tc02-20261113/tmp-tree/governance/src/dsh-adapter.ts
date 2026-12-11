// 兼容入口：旧 headless 适配器已统一到真实 DSH SDK ExecutionAdapter。
// 保留 createDshAdapter 签名，避免调用方继续落入模拟部署和空控制操作。
import type { ExecutionAdapter } from './adapter.js';
import { createDshSdkAdapter, type DshSdkConfig } from './dsh-sdk-adapter.js';

export interface DshAdapterConfig extends DshSdkConfig {
  dshCli?: string;
  runtimeVersion?: string;
}

export function createDshAdapter(config: DshAdapterConfig = {}): ExecutionAdapter {
  return createDshSdkAdapter(config);
}
