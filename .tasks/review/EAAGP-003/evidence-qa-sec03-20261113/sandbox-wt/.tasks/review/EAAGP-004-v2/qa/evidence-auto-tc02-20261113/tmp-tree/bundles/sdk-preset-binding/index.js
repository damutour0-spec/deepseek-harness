// SDK 宿主没有 Web 的 preset 选择流程；在 Agent 创建官方 setup 钩子中强制绑定下发岗位。
// 所有 SDK 新会话都经过此入口，绑定完成后才向客户端返回 AgentHandle。
export const inject = ['agents', 'agentPresets'];

export function apply(ctx, config) {
  if (typeof config?.presetId !== 'string' || !config.presetId) {
    throw new Error('sdk-preset-binding requires presetId');
  }
  const originalCreate = ctx.agents.create;
  ctx.agents.create = async function (options = {}) {
    const handle = await Reflect.apply(originalCreate, this, [{
      ...options,
      setup: async (agentCtx, agent) => {
        await ctx.agentPresets.select(agent, config.presetId);
        await options.setup?.(agentCtx, agent);
      },
    }]);
    // select 发生在 Agent 发布前；发布后在 Agent 自身作用域通知 PEP 读取真实工具 schema。
    handle.agent.ctx.emit('sdk-preset/bound', handle.agent, config.presetId);
    return handle;
  };
  return () => {
    ctx.agents.create = originalCreate;
  };
}
