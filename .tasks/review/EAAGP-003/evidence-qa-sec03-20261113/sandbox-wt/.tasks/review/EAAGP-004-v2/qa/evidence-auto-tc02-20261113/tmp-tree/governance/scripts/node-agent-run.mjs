// 兼容入口：只启动正式 Node Agent，不再维护第二套模拟执行链。
// 配置与正式节点一致；常驻运行推荐使用 node-agent/resident.mjs。
await import('../../node-agent/node-agent.mjs');
