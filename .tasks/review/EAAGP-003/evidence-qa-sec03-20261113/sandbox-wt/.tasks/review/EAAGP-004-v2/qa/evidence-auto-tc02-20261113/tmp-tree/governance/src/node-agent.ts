// Node Agent 骨架（v3.1 §4.3，边缘侧）——注册/心跳/Desired-Observed 收敛/事件补传
// 说明：这是一个可运行的骨架（契约级），真实 DSH 部署/控制由 ExecutionAdapter 实现。
//       边缘侧进程主动出站连接控制面，不暴露本地 DSH 控制端口。
import type { ExecutionAdapter, ObservedRuntimeState } from './adapter.js';

export interface NodeAgentConfig {
  controlPlane: string; // 治理面 base URL
  nodeId: string;
  tenantId: string;
  heartbeatMs?: number;
}

export interface NodeAgent {
  register(): Promise<void>;
  reconcile(adapter: ExecutionAdapter): Promise<void>;
  stop(): void;
}

export function createNodeAgent(config: NodeAgentConfig): NodeAgent {
  const { controlPlane, nodeId, tenantId, heartbeatMs = 15000 } = config;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function register() {
    const res = await fetch(`${controlPlane}/api/v1/nodes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: nodeId, tenantId }),
    });
    if (!res.ok) throw new Error(`register failed: ${res.status}`);
  }

  async function heartbeat(observed: Partial<ObservedRuntimeState> & { instanceId: string }) {
    await fetch(`${controlPlane}/api/v1/runtime-instances/${observed.instanceId}/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(observed),
    });
  }

  // 收敛：拉取 DesiredState → 与 ObservedState 对比 → 触发 adapter.deploy/activate/rollback
  async function reconcile(adapter: ExecutionAdapter) {
    const instances = await (await fetch(`${controlPlane}/api/v1/runtime-instances?nodeId=${nodeId}`)).json() as { items: any[] };
    for (const inst of instances.items ?? []) {
      const observed = await adapter.reconcile(inst.id);
      const desired = inst.desired_release_id;
      // drift：Desired 与 Observed 的 artifact/digest 不一致时触发部署/激活
      const drift = desired && observed.artifactId !== desired;
      const state = { ...observed, drift, instanceId: inst.id };
      await heartbeat(state);
    }
  }

  return {
    async register() {
      await register();
      timer = setInterval(() => {
        // 实际实现里这里持有 adapter 并调用 reconcile；骨架只做节点心跳
        fetch(`${controlPlane}/api/v1/nodes/${nodeId}/heartbeat`, { method: 'POST' }).catch(() => {});
      }, heartbeatMs);
    },
    async reconcile(adapter: ExecutionAdapter) {
      await reconcile(adapter);
    },
    stop() {
      if (timer) clearInterval(timer);
    },
  };
}
