import type { PlatformView } from '@/types/platform'
import type { AssetItem } from '@/types/assets'
import type { RegistrationAssetType } from '@/components/registration/AssetRegistration'
import OverviewPage from './OverviewPage'
import { ConfiguredPage } from './PlatformCommon'
import { AssetsPage } from './AssetPages'
import { BuildsPage, ReleasesPage, RoleDefinitionsPage } from './RoleReleasePages'
import TaskPackageStudio from './TaskPackageStudio'
import { ApprovalsPage, AssignmentsPage, LedgerPage } from './GovernanceChainPages'
import { SecApprovalPage } from './SecApprovalPages'
import { FixtureListingPage } from './FixtureListingPage'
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
import { MarketApplyPage, MySubscriptionsPage } from './MarketLifecyclePages'
import { DshResourcesPage } from './DshResourcePages'
import { DeliverySessionsPage } from './DeliverySessionPages'
import { SessionObservabilityPage } from './SessionObservabilityPage'
import { AutomationDispatchesPage } from './AutomationDispatchPages'
import { RunReviewQueuePage } from './RunReviewPages'
import {
  AssetDetailPage,
  AssetOverviewPage,
  AssetRegistryPage,
  EvaluationCenterPage,
  OntologyEditorPage,
  PublicationPage,
} from './asset-workbench'

export default function PlatformPage({
  view,
  focusedRowId,
  focusedAssetId = null,
  onOpenAsset,
  onNavigate,
  onNotify,
  onRegister,
  assetRevision = 0,
}: {
  view: PlatformView
  focusedRowId?: string
  focusedAssetId?: string | null
  onOpenAsset?: (assetId: string) => void
  onNavigate: (view: PlatformView) => void
  onNotify: (message: string) => void
  onRegister: (type: RegistrationAssetType) => void
  onAssetsCreated: (assets: AssetItem[]) => void
  assetRevision?: number
}) {
  const openAsset = onOpenAsset ?? ((assetId: string) => { void assetId })
  switch (view) {
    case 'overview': return <OverviewPage onNavigate={onNavigate} onNotify={onNotify} />
    // ==================== EAAGP-PHASE2-P0 / P0-6：M1 六页 ====================
    case 'asset-overview': return <AssetOverviewPage onNavigate={onNavigate} onOpenAsset={openAsset} />
    case 'asset-registry': return <AssetRegistryPage onNavigate={onNavigate} onOpenAsset={openAsset} />
    case 'asset-detail': return <AssetDetailPage assetId={focusedAssetId} onOpenAsset={openAsset} onNavigate={onNavigate} />
    case 'ontology-editor': return <OntologyEditorPage onNotify={onNotify} onOpenAsset={openAsset} />
    case 'asset-evaluation': return <EvaluationCenterPage onNavigate={onNavigate} onOpenAsset={openAsset} />
    case 'asset-publication': return <PublicationPage onNavigate={onNavigate} onOpenAsset={openAsset} onNotify={onNotify} />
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
    // B-full：SEC 四眼（双票）真实审批页 + 固定夹具 Listing 链（只调真实治理 API，不替代后端 SoD）
    case 'sec-approvals': return <SecApprovalPage onNotify={onNotify} />
    case 'fixture-listing': return <FixtureListingPage onNotify={onNotify} onNavigate={onNavigate} />
    case 'grants': return <UsageGrantsPage onNotify={onNotify} />
    // P1-6：MKT 申请 / 我的订阅（最小闭环 UI）
    case 'market-apply': return <MarketApplyPage onNotify={onNotify} />
    case 'my-subscriptions': return <MySubscriptionsPage onNotify={onNotify} />
    case 'dsh-resources': return <DshResourcesPage onNotify={onNotify} />
    case 'delivery-sessions': return <DeliverySessionsPage onNotify={onNotify} onNavigate={onNavigate} />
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
