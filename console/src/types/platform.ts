export type PlatformView =
  | 'overview'
  | 'asset-overview'
  | 'asset-registry'
  | 'asset-detail'
  | 'ontology-editor'
  | 'asset-evaluation'
  | 'asset-publication'
  | 'connectors'
  | 'connector-studio'
  | 'schema-studio'
  | 'tool-studio'
  | 'capabilities'
  | 'skill-studio'
  | 'ontology-studio'
  | 'variants'
  | 'modeling-studio'
  | 'knowledge-sources'
  | 'knowledge-studio'
  | 'knowledge-snapshots'
  | 'knowledge-search'
  | 'context-assets'
  | 'context-providers'
  | 'context-preview'
  | 'task-packages'
  | 'role-definitions'
  | 'role-packages'
  | 'builds'
  | 'releases'
  | 'deployments'
  | 'fleet'
  | 'assignments'
  | 'tasks'
  | 'ledger'
  | 'datasets'
  | 'evaluations'
  | 'analytics'
  | 'usage'
  | 'feedback'
  | 'access'
  | 'policies'
  | 'approvals'
  | 'sec-approvals'
  | 'grants'
  | 'market-apply'
  | 'fixture-listing'
  | 'my-subscriptions'
  | 'dsh-resources'
  | 'delivery-sessions'
  | 'sessions'
  | 'dispatches'
  | 'review-tasks'
  | 'leases'
  | 'audit'
  | 'settings'

export interface MetricItem {
  label: string
  value: string
  note: string
  alert?: boolean
}

export interface PlatformPageConfig {
  workspace: string
  eyebrow: string
  title: string
}
