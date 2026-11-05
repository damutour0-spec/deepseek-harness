import type { PlatformPageConfig, PlatformView } from '@/types/platform'

// 仅保存未接入工作区的导航元数据，不包含演示指标或虚构业务记录。
export const platformPages: Partial<Record<PlatformView, PlatformPageConfig>> = {
  connectors: {
    workspace: '资产中心',
    eyebrow: 'MCP CONNECTOR REGISTRY',
    title: 'MCP 连接器',
  },
  'knowledge-sources': {
    workspace: '知识与上下文',
    eyebrow: 'KNOWLEDGE GOVERNANCE',
    title: '知识源',
  },
}
