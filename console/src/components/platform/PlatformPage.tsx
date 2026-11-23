import type { PlatformView } from '@/types/platform'
import type { AssetItem } from '@/types/assets'
import type { RegistrationAssetType } from '@/components/registration/AssetRegistration'
import OverviewPage from './OverviewPage'
import { ConfiguredPage } from './PlatformCommon'
import { AssetsPage } from './AssetPages'
import { BuildsPage, ReleasesPage, RoleDefinitionsPage } from './RoleReleasePages'
import TaskPackageStudio from './TaskPackageStudio'
import { ApprovalsPage, AssignmentsPage, LedgerPage } from './GovernanceChainPages'
import { FleetPage, TasksPage } from './RuntimePages'
import DeploymentsPage from './DeploymentsPage'
import { ToolStudio } from './ToolStudioPage'
import { ConnectorStudioPage } from './ConnectorStudioPage'
import { SchemaStudioPage } from './SchemaStudioPage'
import OntologyWorkspace from './OntologyWorkspace'
import SkillWorkspace from './SkillWorkspace'
import KnowledgeStudioPage from './KnowledgeStudioPage'
import AIModelingStudio from './AIModelingStudio'
import ContextStudio from './ContextStudio'
import { UsageGrantsPage } from './UsageGrantPages'
import { DshResourcesPage } from './DshResourcePages'
import { SessionObservabilityPage } from './SessionObservabilityPage'
import { AutomationDispatchesPage } from './AutomationDispatchPages'
import { RunReviewQueuePage } from './RunReviewPages'

export default function PlatformPage({ view, focusedRowId, onNavigate, onNotify, onRegister, assetRevision = 0 }: { view: PlatformView; focusedRowId?: string; onNavigate: (view: PlatformView) => void; onNotify: (message: string) => void; onRegister: (type: RegistrationAssetType) => void; onAssetsCreated: (assets: AssetItem[]) => void; assetRevision?: number }) {
  switch (view) {
    case 'overview': return <OverviewPage onNavigate={onNavigate} onNotify={onNotify} />
    case 'connectors': return <AssetsPage key={assetRevision} onNotify={onNotify} onRegister={onRegister} />
    case 'connector-studio': return <ConnectorStudioPage onNotify={onNotify} />
    case 'schema-studio': return <SchemaStudioPage onNotify={onNotify} />
    case 'tool-studio': return <ToolStudio onNotify={onNotify} />
    case 'skill-studio': return <SkillWorkspace onNotify={onNotify} />
    case 'ontology-studio': return <OntologyWorkspace onNotify={onNotify} />
    case 'knowledge-studio': return <KnowledgeStudioPage onNotify={onNotify} />
    case 'modeling-studio': return <AIModelingStudio onNotify={onNotify} />
    case 'context-providers': return <ContextStudio mode="providers" onNotify={onNotify} />
    case 'context-preview': return <ContextStudio mode="preview" onNotify={onNotify} />
    case 'deployments': return <DeploymentsPage onNavigate={onNavigate} onNotify={onNotify} />
    case 'role-definitions': return <RoleDefinitionsPage onNotify={onNotify} />
    case 'role-packages': return <TaskPackageStudio onNavigate={onNavigate} onNotify={onNotify} />
    case 'approvals': return <ApprovalsPage onNotify={onNotify} />
    case 'grants': return <UsageGrantsPage onNotify={onNotify} />
    case 'dsh-resources': return <DshResourcesPage onNotify={onNotify} />
    case 'sessions': return <SessionObservabilityPage onNotify={onNotify} />
    case 'dispatches': return <AutomationDispatchesPage onNotify={onNotify} />
    case 'review-tasks': return <RunReviewQueuePage onNotify={onNotify} />
    case 'assignments': return <AssignmentsPage onNotify={onNotify} />
    case 'ledger': return <LedgerPage onNotify={onNotify} />
    case 'builds': return <BuildsPage onNavigate={onNavigate} onNotify={onNotify} />
    case 'releases': return <ReleasesPage onNotify={onNotify} />
    case 'fleet': return <FleetPage onNotify={onNotify} />
    case 'tasks': return <TasksPage onNavigate={onNavigate} onNotify={onNotify} />
    default: return <ConfiguredPage key={`${view}-${focusedRowId ?? 'default'}`} view={view} focusedRowId={focusedRowId} onNotify={onNotify} onRegister={onRegister} />
  }
}
