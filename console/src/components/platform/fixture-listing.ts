// 固定夹具（FIXTURE）Listing 的唯一事实来源。
//
// 用途：真实四眼验收的 Listing 链（docs/ops/four-eye-real-acceptance-card.md §5 / 附录 A1）。
// 本文件只放**固定夹具事实**：payload 与验收卡 A1 段逐字段一致；页面不提供通用作者能力
// （不能改标题/换能力/传任意 JSON），避免把夹具页做成第二个 Listing 作者入口。
//
// 证据等级：E0（固定夹具）。此处不调用外部系统、不生成模型输出；
// `source.*` 里的 digest 是验收卡记载的历史夹具锚点，创建时由治理面按提交内容重算 revisionDigest。
//
// 注意：不要在页面里“顺手”修改这些常量来自适配某次演示——改夹具等于改证据。

/** 夹具标识（同时是 Listing 标题）。 */
export const FIXTURE_LISTING_TITLE = 'TEST_FIXTURE_FOUR_EYE_20261201'

export type FixtureListingPayload = {
  title: string
  edition: string
  summary: string
  domain: string
  source: {
    rolePackageId: string
    packageDigest: string
    releaseId: string
    releaseContentDigest: string
    evaluationRunId: string
    evaluationDigest: string
    screenshotRefs: string[]
    frozen: boolean
    dependenciesClosed: boolean
    evaluationStatus: string
  }
  executionModes: string
  capabilityManifest: {
    skills: unknown[]
    tools: Array<{ toolId: string; version: string; schemaDigest: string; executionMode: string }>
    knowledge: Array<{ knowledgeId: string; version: string; contentDigest: string }>
    contexts: unknown[]
    dataScopes: string[]
  }
  dataScopes: string[]
}

/** 与验收卡 §A1 的 `payload` 完全一致（逐字段核对，勿改）。 */
export const FIXTURE_LISTING_PAYLOAD: FixtureListingPayload = {
  title: FIXTURE_LISTING_TITLE,
  edition: '1.0',
  summary: 'FOUR_EYE_REAL_ACCEPTANCE tenant-a Listing; not production admission',
  domain: 'quality',
  source: {
    rolePackageId: 'role.qms-e2e@2.0.0',
    packageDigest: 'sha256:7a8e8a79739c3485e9d0dafba34993a8bc0cfeded6561a30675d6bfe79f61abc',
    releaseId: 'rel.1796089372559',
    releaseContentDigest: 'sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538',
    evaluationRunId: 'evr.1796089372536',
    evaluationDigest: 'sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538',
    screenshotRefs: [],
    frozen: true,
    dependenciesClosed: true,
    evaluationStatus: 'PASSED',
  },
  executionModes: 'SESSION',
  capabilityManifest: {
    skills: [],
    tools: [{
      toolId: 'tool.qms.search_quality_records',
      version: '1.0.1',
      schemaDigest: 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4',
      executionMode: 'GATEWAY',
    }],
    knowledge: [{
      knowledgeId: 'knowledge.mfg-quality',
      version: '1.0.0',
      contentDigest: 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61',
    }],
    contexts: [],
    dataScopes: ['qms.quality.read'],
  },
  dataScopes: ['qms.quality.read'],
}

/** 批次元数据：谁申请、谁审批、证据出处。只读展示，不发送给后端。 */
export const FIXTURE_LISTING_META = {
  fixtureId: FIXTURE_LISTING_TITLE,
  evidenceClass: 'E0（固定夹具；非生产准入）',
  evidenceCard: 'docs/ops/four-eye-real-acceptance-card.md §5 / 附录 A1',
  applicant: '00002018',
  approvers: ['00001509', '00001481'],
  tenantId: 'tenant-a',
  note: '标题、能力与来源 digest 均为夹具常量；本页不是通用 Listing 作者页。',
} as const

/** 创建响应 / 详情里的 Listing 视图（governance/src/market/listing.ts mapListing）。 */
export type FixtureListingView = {
  listingId: string
  tenantId: string
  status: string
  currentRevisionNo: string | null
  currentRevisionDigest: string | null
  publisherId: string
  title: string | null
  edition: string | null
  summary: string | null
  domain: string | null
  createdAt: string
  updatedAt: string
  currentRevision: {
    revisionNo: string
    revisionDigest: string
    status: string
    approvalId: string | null
    payloadHash: string | null
  } | null
}

export const listingPath = (listingId: string) => `/api/v1/market/listings/${encodeURIComponent(listingId)}`
export const listingSubmitPath = (listingId: string, revisionNo: string) =>
  `/api/v1/market/listings/${encodeURIComponent(listingId)}/revisions/${encodeURIComponent(revisionNo)}/submit`
export const listingPublishPath = (listingId: string) =>
  `/api/v1/market/listings/${encodeURIComponent(listingId)}/publish`

/** 从创建/详情响应里取出提交所需的三元组；缺任何一项都不能提交（禁止 latest/猜测）。 */
export function listingAnchor(view: FixtureListingView | null): { listingId: string; revisionNo: string; revisionDigest: string } | null {
  if (!view) return null
  const revisionNo = view.currentRevision?.revisionNo ?? view.currentRevisionNo ?? null
  const revisionDigest = view.currentRevision?.revisionDigest ?? view.currentRevisionDigest ?? null
  if (!view.listingId || !revisionNo || !revisionDigest) return null
  return { listingId: view.listingId, revisionNo, revisionDigest }
}

export type FixtureStep = {
  id: 'create' | 'submit' | 'approval' | 'publish'
  title: string
  endpoint: string
  /** 该步骤是否已有完成事实（来自后端的 listing/approval 视图）。 */
  done: boolean
  /** 该步骤现在能不能由本页触发（false 时同时给出 reason）。 */
  enabled: boolean
  reason: string | null
}

/**
 * 四步链路的可执行状态（纯函数，页面与测试共用）。
 * - create：还没有 listingId；
 * - submit：已有 anchor 且 Listing 仍是 DRAFT（scheme A 草稿）；
 * - approval：仅在 IN_REVIEW 之后可查（审批由两人在 SEC 双票审批页完成，本页不投票）；
 * - publish：审批 APPROVED 且 Listing 仍 IN_REVIEW（后端还会复核 payloadHash 与 revision）。
 */
export function fixtureSteps(input: {
  listing: FixtureListingView | null
  approvalStatus: string | null
}): FixtureStep[] {
  const listing = input.listing
  const anchor = listingAnchor(listing)
  const status = listing?.status ?? null
  return [
    {
      id: 'create',
      title: '创建夹具 Listing',
      endpoint: 'POST /api/v1/market/listings',
      done: Boolean(listing),
      enabled: !listing,
      reason: listing ? '已创建（同一夹具不重复创建）' : null,
    },
    {
      id: 'submit',
      title: '提交审核（生成 SEC 审批）',
      endpoint: 'POST /api/v1/market/listings/{id}/revisions/{no}/submit',
      done: Boolean(listing && status !== 'DRAFT' && status !== null),
      enabled: Boolean(anchor && status === 'DRAFT'),
      reason: !anchor ? '缺少 listingId / revisionNo / revisionDigest' : status !== 'DRAFT' ? `Listing 状态 ${status} 不可提交` : null,
    },
    {
      id: 'approval',
      title: '查看审批状态（由两位审批人投票）',
      endpoint: 'GET /api/v1/approvals/{approvalId}',
      done: input.approvalStatus === 'APPROVED',
      enabled: Boolean(listing?.currentRevision?.approvalId),
      reason: listing?.currentRevision?.approvalId ? null : '提交后才产生 approvalId',
    },
    {
      id: 'publish',
      title: '发布 Listing（消费审批事实）',
      endpoint: 'POST /api/v1/market/listings/{id}/publish',
      done: status === 'PUBLISHED',
      enabled: Boolean(listing && input.approvalStatus === 'APPROVED' && status === 'IN_REVIEW'),
      reason: status === 'PUBLISHED'
        ? '已发布'
        : input.approvalStatus !== 'APPROVED'
          ? `审批状态 ${input.approvalStatus ?? '未知'}，需 APPROVED 才能发布`
          : status !== 'IN_REVIEW' ? `Listing 状态 ${status} 不可发布` : null,
    },
  ]
}
