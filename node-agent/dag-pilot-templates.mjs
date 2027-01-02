// M5 预热（3a，E0 纯离线）：产线只读首试点 DAG 模板与只读静态策略守卫。
//
// 硬约束（严格对齐 PR-A Phase 1/2 治理红线，零旁路）：
// - 纯声明式只读模板（eaagp.dag-plan/v1），仅使用 dag-schema.mjs Phase 1 允许的 5 个只读 MCP 工具
//   与 6 个确定性内置算子（零写工具、零脚本/eval、零 LLM Token、有界超时与结果体积）；
// - 默认关闭：受 DAG_RUNNER_ENABLED=false、精确 allowlist、frozen_task_spec_verified=true、
//   可信冻结信封摘要比对、Kill-Switch（含 FS 异常 fail-closed）与每步实时 PEP/PDP 控制；
// - 严禁 task.input.__dagPlan 注入；所有导出模板对象递归冻结（Object.freeze）；
// - 本文件仅涵盖 E0 离线模板/校验与单测，不代表 PR-A Phase 3 / M5 实机试点或 E2/E3 验收。
import {
  DAG_ALL_READ_ONLY_MCP_TOOLS,
  DAG_ERROR_CODES,
  DAG_NODE_TYPES,
  DAG_PLAN_SCHEMA_VERSION,
  DAG_READ_ONLY_MCP_TOOLS,
  deepFreeze,
  digestOf,
  isForbiddenTriggerToolName,
  isWriteToolName,
  validateDagPlan,
  validateDataAgainstRestrictedSchema,
} from './dag-schema.mjs';
import {
  buildFrozenTaskSpecEnvelopeForFixture,
  resolveDagRoute,
} from './dag-router.mjs';

export const M5_PILOT_TEMPLATE_SCHEMA_VERSION = 'eaagp.m5-pilot-dag-template/v1';

export const PILOT_TEMPLATE_IDS = Object.freeze([
  'daily-production-report-ro',
  'workstation-kitting-lookup-ro',
]);

export const PILOT_TEMPLATE_ERROR_CODES = Object.freeze({
  PILOT_TEMPLATE_NOT_FOUND: 'PILOT_TEMPLATE_NOT_FOUND',
  PILOT_TEMPLATE_READ_ONLY_VIOLATION: 'PILOT_TEMPLATE_READ_ONLY_VIOLATION',
  PILOT_TEMPLATE_WRITE_TOOL_FORBIDDEN: 'PILOT_TEMPLATE_WRITE_TOOL_FORBIDDEN',
  PILOT_TEMPLATE_DIGEST_MISMATCH: 'PILOT_TEMPLATE_DIGEST_MISMATCH',
  PILOT_TEMPLATE_VALIDATION_FAILED: 'PILOT_TEMPLATE_VALIDATION_FAILED',
});

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * 试点模板 1：产线日报只读汇总模板（daily-production-report-ro）
 * - 严格输入白名单（lineCode / shiftDate / shiftCode / workOrderNo / productNo + 可选 defectLimit）；
 * - 仅只读工具：erp.query_work_order、erp.query_work_order_materials、qms.search_quality_records；
 * - 确定性汇总变换：table.aggregate + template.format_markdown + json.merge。
 */
const RAW_DAILY_PRODUCTION_REPORT_RO_PLAN = {
  schemaVersion: DAG_PLAN_SCHEMA_VERSION,
  dagId: 'mfg.pilot.daily-production-report-ro',
  dagVersion: '1.0.0',
  executionMode: 'DAG_DETERMINISTIC',
  fallbackPolicy: 'FAIL_CLOSED',
  description: 'M5 pilot read-only daily production shift report (ERP work order + materials + QMS quality records)',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['lineCode', 'shiftDate', 'shiftCode', 'workOrderNo', 'productNo'],
    properties: {
      lineCode: { type: 'string', minLength: 2, maxLength: 32, pattern: '^[A-Z0-9][A-Z0-9_-]{1,31}$' },
      shiftDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
      shiftCode: { type: 'string', enum: ['DAY', 'SWING', 'NIGHT'] },
      workOrderNo: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
      productNo: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
      defectLimit: { type: 'integer', minimum: 1, maximum: 50 },
    },
  },
  outputSchema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'lineCode',
      'materialSummary',
      'productNo',
      'qualitySummary',
      'report',
      'shiftCode',
      'shiftDate',
      'templateId',
      'workOrder',
      'workOrderNo',
    ],
    properties: {
      templateId: { const: 'daily-production-report-ro' },
      lineCode: { type: 'string', minLength: 2, maxLength: 32 },
      shiftDate: { type: 'string', minLength: 10, maxLength: 10 },
      shiftCode: { type: 'string', enum: ['DAY', 'SWING', 'NIGHT'] },
      workOrderNo: { type: 'string', minLength: 1, maxLength: 64 },
      productNo: { type: 'string', minLength: 1, maxLength: 64 },
      workOrder: { type: 'object' },
      materialSummary: {
        type: 'object',
        required: ['totalRows', 'count'],
        properties: {
          totalRows: { type: 'integer', minimum: 0 },
          count: { type: 'integer', minimum: 0 },
          sum: { type: 'number' },
          min: {},
          max: {},
        },
      },
      qualitySummary: {
        type: 'object',
        required: ['totalRows', 'count'],
        properties: {
          totalRows: { type: 'integer', minimum: 0 },
          count: { type: 'integer', minimum: 0 },
          sum: { type: 'number' },
          min: {},
          max: {},
        },
      },
      report: {
        type: 'object',
        additionalProperties: false,
        required: ['markdown'],
        properties: {
          markdown: { type: 'string', minLength: 1, maxLength: 8192 },
        },
      },
    },
  },
  budgets: {
    timeoutMs: 20_000,
    maxStepConcurrency: 3,
    maxRemoteCalls: 6,
    maxStepOutputBytes: 131_072,
    maxTotalMemoryBytes: 524_288,
  },
  steps: [
    {
      stepId: 'fetch_work_order',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: [],
      timeoutMs: 5_000,
      retry: { maxRetries: 1, initialBackoffMs: 200 },
      onError: 'FAIL_DAG',
      mcpTool: {
        server: 'erp',
        tool: 'erp.query_work_order',
        accessMode: 'READ_ONLY',
        arguments: {
          workOrderNo: { $ref: 'input.workOrderNo' },
        },
      },
    },
    {
      stepId: 'fetch_work_order_materials',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: [],
      timeoutMs: 5_000,
      retry: { maxRetries: 1, initialBackoffMs: 200 },
      onError: 'FAIL_DAG',
      mcpTool: {
        server: 'erp',
        tool: 'erp.query_work_order_materials',
        accessMode: 'READ_ONLY',
        arguments: {
          workOrderNo: { $ref: 'input.workOrderNo' },
        },
      },
    },
    {
      stepId: 'fetch_quality_records',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: [],
      timeoutMs: 5_000,
      retry: { maxRetries: 1, initialBackoffMs: 200 },
      onError: 'FAIL_DAG',
      mcpTool: {
        server: 'qms',
        tool: 'qms.search_quality_records',
        accessMode: 'READ_ONLY',
        arguments: {
          productNo: { $ref: 'input.productNo' },
          from: { $ref: 'input.shiftDate' },
          to: { $ref: 'input.shiftDate' },
          limit: { $ref: 'input.defectLimit' },
        },
      },
    },
    {
      stepId: 'aggregate_materials',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['fetch_work_order_materials'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'table.aggregate',
        inputs: {
          rows: { $ref: 'steps.fetch_work_order_materials.output.lines' },
        },
        params: {
          sumField: 'requiredQty',
        },
      },
    },
    {
      stepId: 'aggregate_defects',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['fetch_quality_records'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'table.aggregate',
        inputs: {
          rows: { $ref: 'steps.fetch_quality_records.output.items' },
        },
        params: {
          sumField: 'badAmount',
        },
      },
    },
    {
      stepId: 'format_report_markdown',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['fetch_work_order', 'aggregate_materials', 'aggregate_defects'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'template.format_markdown',
        inputs: {
          lineCode: { $ref: 'input.lineCode' },
          shiftDate: { $ref: 'input.shiftDate' },
          shiftCode: { $ref: 'input.shiftCode' },
          workOrderNo: { $ref: 'input.workOrderNo' },
          productNo: { $ref: 'input.productNo' },
          workOrderStatus: { $ref: 'steps.fetch_work_order.output.status' },
          materialLines: { $ref: 'steps.aggregate_materials.output.totalRows' },
          totalRequiredQty: { $ref: 'steps.aggregate_materials.output.sum' },
          defectRecords: { $ref: 'steps.aggregate_defects.output.totalRows' },
          totalBadAmount: { $ref: 'steps.aggregate_defects.output.sum' },
        },
        params: {
          template: [
            '# Daily Production Report (Read-Only)',
            '- Line: {{lineCode}} | Shift: {{shiftDate}} ({{shiftCode}})',
            '- WorkOrder: {{workOrderNo}} | Product: {{productNo}} | Status: {{workOrderStatus}}',
            '- Material Lines: {{materialLines}} (Required Qty Sum: {{totalRequiredQty}})',
            '- Quality Records: {{defectRecords}} (Defect Qty Sum: {{totalBadAmount}})',
          ].join('\n'),
        },
      },
    },
    {
      stepId: 'build_daily_summary',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['fetch_work_order', 'aggregate_materials', 'aggregate_defects', 'format_report_markdown'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'json.merge',
        inputs: {
          templateId: 'daily-production-report-ro',
          lineCode: { $ref: 'input.lineCode' },
          shiftDate: { $ref: 'input.shiftDate' },
          shiftCode: { $ref: 'input.shiftCode' },
          workOrderNo: { $ref: 'input.workOrderNo' },
          productNo: { $ref: 'input.productNo' },
          workOrder: { $ref: 'steps.fetch_work_order.output' },
          materialSummary: { $ref: 'steps.aggregate_materials.output' },
          qualitySummary: { $ref: 'steps.aggregate_defects.output' },
          report: { $ref: 'steps.format_report_markdown.output' },
        },
      },
    },
  ],
  outputBinding: {
    sourceStepId: 'build_daily_summary',
  },
};

/**
 * 试点模板 2：工位扫码齐套/返工只读查询模板（workstation-kitting-lookup-ro）
 * - 严格输入白名单（stationId / workOrderNo + 可选 materialCode / productNo / reportDate）；
 * - 仅只读工具：erp.query_work_order_materials、eaagp.check_kitting、qms.search_quality_records；
 * - 确定性分支与汇总：CONDITION_BRANCH + kitting.summarize + table.aggregate + json.merge。
 */
const RAW_WORKSTATION_KITTING_LOOKUP_RO_PLAN = {
  schemaVersion: DAG_PLAN_SCHEMA_VERSION,
  dagId: 'mfg.pilot.workstation-kitting-lookup-ro',
  dagVersion: '1.0.0',
  executionMode: 'DAG_DETERMINISTIC',
  fallbackPolicy: 'FAIL_CLOSED',
  description: 'M5 pilot read-only workstation scan kitting and QMS rework lookup',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['stationId', 'workOrderNo'],
    properties: {
      stationId: { type: 'string', minLength: 2, maxLength: 32, pattern: '^[A-Z0-9][A-Z0-9_-]{1,31}$' },
      workOrderNo: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
      materialCode: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
      productNo: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
      reportDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
    },
  },
  outputSchema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'kittingSummary',
      'reworkSummary',
      'stationId',
      'templateId',
      'workOrderNo',
    ],
    properties: {
      templateId: { const: 'workstation-kitting-lookup-ro' },
      stationId: { type: 'string', minLength: 2, maxLength: 32 },
      workOrderNo: { type: 'string', minLength: 1, maxLength: 64 },
      materialCode: { type: 'string', minLength: 1, maxLength: 64 },
      kittingRatePct: { type: 'number', minimum: 0, maximum: 100 },
      totalItems: { type: 'integer', minimum: 0 },
      kittingSummary: {
        type: 'object',
        required: ['ready', 'hasShortage', 'shortageCount', 'status'],
        properties: {
          reportDate: {},
          workOrderNo: {},
          ready: { type: 'boolean' },
          hasShortage: { type: 'boolean' },
          shortageCount: { type: 'integer', minimum: 0 },
          shortageMaterialsIncluded: { type: 'boolean' },
          shortageItems: { type: 'array' },
          status: { type: 'string', enum: ['READY', 'SHORTAGE'] },
        },
      },
      reworkSummary: {
        type: 'object',
        required: ['totalRows', 'count'],
        properties: {
          totalRows: { type: 'integer', minimum: 0 },
          count: { type: 'integer', minimum: 0 },
          sum: { type: 'number' },
          min: {},
          max: {},
        },
      },
    },
  },
  budgets: {
    timeoutMs: 15_000,
    maxStepConcurrency: 2,
    maxRemoteCalls: 6,
    maxStepOutputBytes: 131_072,
    maxTotalMemoryBytes: 524_288,
  },
  steps: [
    {
      stepId: 'fetch_work_order_materials',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: [],
      timeoutMs: 4_000,
      retry: { maxRetries: 1, initialBackoffMs: 150 },
      onError: 'FAIL_DAG',
      mcpTool: {
        server: 'erp',
        tool: 'erp.query_work_order_materials',
        accessMode: 'READ_ONLY',
        arguments: {
          workOrderNo: { $ref: 'input.workOrderNo' },
        },
      },
    },
    {
      stepId: 'fetch_rework_records',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: [],
      timeoutMs: 4_000,
      retry: { maxRetries: 1, initialBackoffMs: 150 },
      onError: 'FAIL_DAG',
      mcpTool: {
        server: 'qms',
        tool: 'qms.search_quality_records',
        accessMode: 'READ_ONLY',
        arguments: {
          productNo: { $ref: 'input.productNo' },
          productCode: { $ref: 'input.materialCode' },
          batch: { $ref: 'input.workOrderNo' },
          defectType: 'REWORK',
          limit: 20,
        },
      },
    },
    {
      stepId: 'check_kitting',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: ['fetch_work_order_materials'],
      timeoutMs: 4_000,
      retry: { maxRetries: 1, initialBackoffMs: 150 },
      onError: 'FAIL_DAG',
      mcpTool: {
        server: 'erp',
        tool: 'eaagp.check_kitting',
        accessMode: 'READ_ONLY',
        arguments: {
          workOrderNo: { $ref: 'input.workOrderNo' },
          lines: { $ref: 'steps.fetch_work_order_materials.output.lines' },
        },
      },
    },
    {
      stepId: 'has_shortage',
      nodeType: 'CONDITION_BRANCH',
      dependsOn: ['check_kitting'],
      timeoutMs: 200,
      onError: 'FAIL_DAG',
      condition: {
        left: { $ref: 'steps.check_kitting.output.shortageCount' },
        op: 'gt',
        right: 0,
      },
    },
    {
      stepId: 'summarize_kitting',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['check_kitting', 'has_shortage', 'fetch_work_order_materials'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'kitting.summarize',
        inputs: {
          reportDate: { $ref: 'input.reportDate' },
          kitting: { $ref: 'steps.check_kitting.output' },
          hasShortage: { $ref: 'steps.has_shortage.output.matched' },
          shortageMaterials: { $ref: 'steps.check_kitting.output.shortages' },
        },
      },
    },
    {
      stepId: 'aggregate_rework',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['fetch_rework_records'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'table.aggregate',
        inputs: {
          rows: { $ref: 'steps.fetch_rework_records.output.items' },
        },
        params: {
          sumField: 'badAmount',
        },
      },
    },
    {
      stepId: 'build_station_view',
      nodeType: 'BUILTIN_TRANSFORM',
      dependsOn: ['summarize_kitting', 'aggregate_rework', 'check_kitting'],
      timeoutMs: 500,
      onError: 'FAIL_DAG',
      transform: {
        operator: 'json.merge',
        inputs: {
          templateId: 'workstation-kitting-lookup-ro',
          stationId: { $ref: 'input.stationId' },
          workOrderNo: { $ref: 'input.workOrderNo' },
          materialCode: { $ref: 'input.materialCode' },
          kittingRatePct: { $ref: 'steps.check_kitting.output.kittingRatePct' },
          totalItems: { $ref: 'steps.check_kitting.output.totalItems' },
          kittingSummary: { $ref: 'steps.summarize_kitting.output' },
          reworkSummary: { $ref: 'steps.aggregate_rework.output' },
        },
      },
    },
  ],
  outputBinding: {
    sourceStepId: 'build_station_view',
  },
};

/**
 * 静态只读策略守卫（fail-closed）：
 * 1) 在进入 dag-schema.mjs 前先显式拦截任何写工具、非 READ_ONLY 模式、触发器工具与非只读白名单工具；
 * 2) 再通过 dag-schema.mjs 的完整静态校验（Schema 受控子集、ReDoS、无环、$ref、预算上限）；
 * 3) 返回规范化计划、稳定 SHA-256 摘要与提取的只读工具清单。
 */
export function validateReadOnlyPilotTemplate(plan, options = {}) {
  if (!isPlainObject(plan)) {
    return {
      ok: false,
      code: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_VALIDATION_FAILED,
      message: 'Pilot template plan must be a plain object',
      details: {},
    };
  }

  if (plan.executionMode !== 'DAG_DETERMINISTIC' || plan.fallbackPolicy !== 'FAIL_CLOSED') {
    return {
      ok: false,
      code: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_READ_ONLY_VIOLATION,
      message: 'Pilot template must enforce executionMode=DAG_DETERMINISTIC and fallbackPolicy=FAIL_CLOSED',
      details: { executionMode: plan.executionMode ?? null, fallbackPolicy: plan.fallbackPolicy ?? null },
    };
  }

  const allowedSet = new Set(
    Array.isArray(options.allowedTools) && options.allowedTools.length > 0
      ? options.allowedTools.filter((t) => DAG_ALL_READ_ONLY_MCP_TOOLS.includes(t))
      : DAG_ALL_READ_ONLY_MCP_TOOLS,
  );

  if (Array.isArray(plan.steps)) {
    for (const step of plan.steps) {
      if (!isPlainObject(step)) continue;
      if (!DAG_NODE_TYPES.includes(step.nodeType)) {
        return {
          ok: false,
          code: DAG_ERROR_CODES.DAG_NODE_TYPE_UNSUPPORTED,
          message: `Unsupported nodeType "${String(step.nodeType)}" in pilot template`,
          details: { stepId: step.stepId ?? null, nodeType: step.nodeType ?? null },
        };
      }
      if (step.nodeType === 'MCP_TOOL_CALL' && isPlainObject(step.mcpTool)) {
        const { server, tool, accessMode } = step.mcpTool;
        if (isForbiddenTriggerToolName(tool)) {
          return {
            ok: false,
            code: DAG_ERROR_CODES.DAG_FORBIDDEN_TOOL,
            message: `Forbidden trigger tool "${String(tool)}" in pilot template`,
            details: { stepId: step.stepId ?? null, tool },
          };
        }
        if (accessMode !== 'READ_ONLY' || isWriteToolName(tool)) {
          return {
            ok: false,
            code: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_WRITE_TOOL_FORBIDDEN,
            dagErrorCode: DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP,
            message: `Write tool or non-READ_ONLY step "${String(tool)}" is strictly forbidden in read-only pilot templates`,
            details: { stepId: step.stepId ?? null, tool: tool ?? null, accessMode: accessMode ?? null },
          };
        }
        const serverTools = server === 'erp' || server === 'qms' ? DAG_READ_ONLY_MCP_TOOLS[server] : [];
        if (!serverTools.includes(tool) || !allowedSet.has(tool)) {
          return {
            ok: false,
            code: DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED,
            message: `Tool "${String(tool)}" is outside the read-only pilot allowlist for server "${String(server)}"`,
            details: { stepId: step.stepId ?? null, server: server ?? null, tool: tool ?? null },
          };
        }
      }
    }
  }

  const validated = validateDagPlan(plan);
  if (!validated.ok) {
    return {
      ok: false,
      code: validated.code,
      message: validated.message,
      details: validated.details ?? {},
    };
  }

  const readOnlyTools = Object.freeze([
    ...new Set(
      validated.normalizedPlan.steps
        .filter((s) => s.nodeType === 'MCP_TOOL_CALL')
        .map((s) => s.mcpTool.tool),
    ),
  ].sort());

  return {
    ok: true,
    normalizedPlan: validated.normalizedPlan,
    dagSpecDigest: validated.dagSpecDigest,
    rawPlanDigest: digestOf(plan),
    readOnlyTools,
    stepCount: validated.normalizedPlan.steps.length,
    topologicalLayers: validated.topologicalLayers.map((layer) => layer.map((s) => s.stepId)),
  };
}

function buildFrozenTemplateEntry(templateId, taskDefinitionId, rawPlan) {
  const checked = validateReadOnlyPilotTemplate(rawPlan);
  if (!checked.ok) {
    throw new Error(`Built-in M5 pilot template "${templateId}" failed static validation: ${checked.code} ${checked.message}`);
  }
  return deepFreeze({
    schemaVersion: M5_PILOT_TEMPLATE_SCHEMA_VERSION,
    templateId,
    dagId: checked.normalizedPlan.dagId,
    dagVersion: checked.normalizedPlan.dagVersion,
    defaultTaskDefinitionId: taskDefinitionId,
    defaultEnabled: false,
    readOnlyOnly: true,
    readOnlyTools: checked.readOnlyTools,
    stepCount: checked.stepCount,
    topologicalLayers: checked.topologicalLayers,
    dagSpecDigest: checked.dagSpecDigest,
    rawPlanDigest: checked.rawPlanDigest,
    plan: checked.normalizedPlan,
  });
}

export const DAILY_PRODUCTION_REPORT_RO_TEMPLATE = buildFrozenTemplateEntry(
  'daily-production-report-ro',
  'td.pilot.daily-production-report-ro',
  RAW_DAILY_PRODUCTION_REPORT_RO_PLAN,
);

export const WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE = buildFrozenTemplateEntry(
  'workstation-kitting-lookup-ro',
  'td.pilot.workstation-kitting-lookup-ro',
  RAW_WORKSTATION_KITTING_LOOKUP_RO_PLAN,
);

export const M5_PILOT_DAG_TEMPLATES = deepFreeze({
  'daily-production-report-ro': DAILY_PRODUCTION_REPORT_RO_TEMPLATE,
  'workstation-kitting-lookup-ro': WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE,
});

export function isRegisteredPilotTemplateId(templateId) {
  return typeof templateId === 'string' && Object.prototype.hasOwnProperty.call(M5_PILOT_DAG_TEMPLATES, templateId);
}

export function getPilotDagTemplate(templateId) {
  if (!isRegisteredPilotTemplateId(templateId)) return null;
  return M5_PILOT_DAG_TEMPLATES[templateId];
}

export function listPilotDagTemplates() {
  return Object.freeze(
    PILOT_TEMPLATE_IDS.map((id) => buildPilotTemplateDigestSummary(id)),
  );
}

/** 纯函数：返回指定只读试点模板（或自定义已校验只读计划）的不可变声明与稳定 SHA-256 摘要。 */
export function buildPilotTemplateDigestSummary(templateIdOrPlan) {
  if (typeof templateIdOrPlan === 'string') {
    const entry = getPilotDagTemplate(templateIdOrPlan);
    if (!entry) return null;
    return deepFreeze({
      schemaVersion: M5_PILOT_TEMPLATE_SCHEMA_VERSION,
      templateId: entry.templateId,
      dagId: entry.dagId,
      dagVersion: entry.dagVersion,
      defaultTaskDefinitionId: entry.defaultTaskDefinitionId,
      defaultEnabled: false,
      readOnlyOnly: true,
      readOnlyTools: [...entry.readOnlyTools],
      stepCount: entry.stepCount,
      topologicalLayers: entry.topologicalLayers.map((l) => [...l]),
      dagSpecDigest: entry.dagSpecDigest,
      rawPlanDigest: entry.rawPlanDigest,
    });
  }
  const checked = validateReadOnlyPilotTemplate(templateIdOrPlan);
  if (!checked.ok) return null;
  return deepFreeze({
    schemaVersion: M5_PILOT_TEMPLATE_SCHEMA_VERSION,
    templateId: null,
    dagId: checked.normalizedPlan.dagId,
    dagVersion: checked.normalizedPlan.dagVersion,
    defaultTaskDefinitionId: null,
    defaultEnabled: false,
    readOnlyOnly: true,
    readOnlyTools: [...checked.readOnlyTools],
    stepCount: checked.stepCount,
    topologicalLayers: checked.topologicalLayers.map((l) => [...l]),
    dagSpecDigest: checked.dagSpecDigest,
    rawPlanDigest: checked.rawPlanDigest,
  });
}

/** 严格按模板 inputSchema 校验业务输入（拒绝未知字段、非法字符与超长载荷）。 */
export function validatePilotTemplateInput(templateId, input) {
  const entry = getPilotDagTemplate(templateId);
  if (!entry) {
    return {
      ok: false,
      code: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_NOT_FOUND,
      message: `Unknown pilot template "${String(templateId)}"`,
      details: { templateId: String(templateId ?? '') },
    };
  }
  if (!isPlainObject(input)) {
    return {
      ok: false,
      code: DAG_ERROR_CODES.DAG_INPUT_SCHEMA_INVALID,
      message: 'Pilot template input must be a plain object',
      details: { templateId },
    };
  }
  if (Object.prototype.hasOwnProperty.call(input, '__dagPlan') && input.__dagPlan !== undefined) {
    return {
      ok: false,
      code: DAG_ERROR_CODES.DAG_INPUT_DAGPLAN_FORBIDDEN,
      message: 'input.__dagPlan injection is forbidden',
      details: { templateId },
    };
  }
  const res = validateDataAgainstRestrictedSchema(input, entry.plan.inputSchema, 'input');
  if (!res.ok) {
    return {
      ok: false,
      code: DAG_ERROR_CODES.DAG_INPUT_SCHEMA_INVALID,
      message: res.message,
      details: { templateId, ...(res.details ?? {}) },
    };
  }
  return { ok: true, templateId, dagSpecDigest: entry.dagSpecDigest };
}

/**
 * 仅供离线 E0 单测构造与治理面 `projectFrozenTaskSpecForTaskRun` 同口径的冻结任务夹具。
 * 生产路径由治理面签发冻结信封，节点永不自行签发。
 */
export function buildPilotFrozenTaskForFixture(templateId, {
  taskRunId = 'run.pilot.fixture.1',
  tenantId = 'tenant-a',
  taskDefinitionId = undefined,
  taskDefinitionVersionId = undefined,
  assemblyDigest = 'sha256:' + 'f'.repeat(64),
  input = {},
  triggerSource = 'fleet_dispatch',
  correlationId = 'corr.pilot.fixture.1',
  planOverride = undefined,
  verified = true,
} = {}) {
  const entry = getPilotDagTemplate(templateId);
  if (!entry) {
    throw Object.assign(new Error(`Unknown pilot template "${String(templateId)}"`), {
      code: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_NOT_FOUND,
    });
  }
  const tdId = taskDefinitionId ?? entry.defaultTaskDefinitionId;
  const tdVerId = taskDefinitionVersionId ?? `${tdId}@v1`;
  const dagPlan = structuredClone(planOverride ?? entry.plan);
  const task = {
    id: taskRunId,
    tenant_id: tenantId,
    task_definition_id: tdId,
    task_definition_version_id: tdVerId,
    assembly_digest: assemblyDigest,
    input: structuredClone(input),
    task_spec: {
      executionMode: 'DAG_DETERMINISTIC',
      dag: dagPlan,
    },
    dag_trigger_meta: {
      trigger_source: triggerSource,
      correlation_id: correlationId,
    },
  };
  task.frozen_task_spec_verified = verified;
  if (verified === true) {
    task.frozen_task_spec_envelope = buildFrozenTaskSpecEnvelopeForFixture(task, task.task_spec);
  }
  return task;
}

/**
 * 无旁路试点模板路由门禁：
 * 1) 强制校验 templateId 属于已登记只读试点模板；
 * 2) 直接复用 dag-router.mjs 的 resolveDagRoute（强制检查 DAG_RUNNER_ENABLED、allowlist、
 *    frozen_task_spec_verified=true、可信信封摘要、__dagPlan 拒绝、Kill-Switch/FS 异常 fail-closed）；
 * 3) 当分流命中 DAG_DETERMINISTIC 时，再二次核验冻结计划摘要与已登记只读模板摘要严格一致，
 *    并执行模板输入 Schema 校验（不通过一律 fail-closed REJECTED）。
 */
export function evaluatePilotTemplateRoute({
  templateId,
  env = process.env,
  task = {},
  runtimePolicy = null,
  integrations = null,
  killSwitchFile = null,
  runtimeKillSwitch = false,
  statFn = undefined,
  killSwitchAuditGate = undefined,
  onAudit = undefined,
  now = () => new Date().toISOString(),
  warn = undefined,
} = {}) {
  const entry = getPilotDagTemplate(templateId);
  if (!entry) {
    return {
      route: 'REJECTED',
      ruleId: 'PILOT_TEMPLATE_UNKNOWN',
      reasonCode: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_NOT_FOUND,
      decision: Object.freeze({
        templateId: String(templateId ?? ''),
        route: 'REJECTED',
        reasonCode: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_NOT_FOUND,
        dshSpawned: false,
      }),
      validated: null,
      expectedDagSpecDigest: null,
      details: { templateId: String(templateId ?? '') },
    };
  }

  const routed = resolveDagRoute({
    env,
    task,
    runtimePolicy,
    integrations,
    allowTestFixturePlan: false,
    killSwitchFile,
    runtimeKillSwitch,
    ...(statFn ? { statFn } : {}),
    killSwitchAuditGate,
    onAudit,
    now,
    warn,
  });

  if (routed.route !== 'DAG_DETERMINISTIC') {
    return routed;
  }

  // 二次绑定校验：防止用任意合法但非该试点模板的 DAG 冒充试点模板
  if (routed.decision.dagSpecDigest !== entry.dagSpecDigest) {
    return {
      route: 'REJECTED',
      ruleId: 'PILOT_TEMPLATE_DIGEST_MISMATCH',
      reasonCode: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_DIGEST_MISMATCH,
      decision: Object.freeze({
        ...routed.decision,
        route: 'REJECTED',
        ruleId: 'PILOT_TEMPLATE_DIGEST_MISMATCH',
        reasonCode: PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_DIGEST_MISMATCH,
        executionMode: 'REJECTED',
        dshSpawned: false,
      }),
      validated: null,
      expectedDagSpecDigest: entry.dagSpecDigest,
      details: {
        templateId: entry.templateId,
        expectedDagSpecDigest: entry.dagSpecDigest,
        actualDagSpecDigest: routed.decision.dagSpecDigest,
      },
    };
  }

  const inputCheck = validatePilotTemplateInput(entry.templateId, task?.input ?? {});
  if (!inputCheck.ok) {
    return {
      route: 'REJECTED',
      ruleId: 'PILOT_TEMPLATE_INPUT_INVALID',
      reasonCode: inputCheck.code,
      decision: Object.freeze({
        ...routed.decision,
        route: 'REJECTED',
        ruleId: 'PILOT_TEMPLATE_INPUT_INVALID',
        reasonCode: inputCheck.code,
        executionMode: 'REJECTED',
        dshSpawned: false,
      }),
      validated: null,
      expectedDagSpecDigest: entry.dagSpecDigest,
      details: inputCheck.details,
    };
  }

  return routed;
}
