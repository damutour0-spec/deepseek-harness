/**
 * 语义校验器骨架（CI 阶段执行）
 * 规则清单见 ../validator-rules.md（V-001 ~ V-063）。
 * 骨架已实现：结构检查、命名规范、引用完整性、派生名唯一性、向后兼容。
 * 执行：npx tsx src/validator.ts ontology.yaml [--baseline v0.0.x]
 */

import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { OntologyModel, ObjectType, FunctionType, ActionType, toolName } from './types';

type Level = 'ERROR' | 'WARN' | 'INFO';
interface Finding { level: Level; code: string; message: string }

export class Validator {
  private findings: Finding[] = [];
  constructor(private model: OntologyModel, private baseline?: OntologyModel) {}

  private add(level: Level, code: string, message: string) {
    this.findings.push({ level, code, message });
  }

  run(): Finding[] {
    this.checkMeta();
    this.checkNaming();
    this.checkReferences();
    this.checkSafety();
    this.checkNormalization(); // V-060~V-063 跨系统语义归一化
    if (this.baseline) this.checkCompat();
    return this.findings;
  }

  // ── V-001~V-006 结构与 Schema ──────────────────────────────────────────
  private checkMeta() {
    const m = this.model.meta;
    if (!m?.name || !m?.domain || !m?.version) this.add('ERROR', 'V-002', 'meta 必填 name/domain/version');
    if (m?.compatibility !== 'additive-only') this.add('ERROR', 'V-003', 'v0.1 仅支持 additive-only 兼容契约');
    for (const o of this.model.objectTypes) {
      if (!o.name || !o.source || !o.identity) this.add('ERROR', 'V-004', `对象缺必填字段: ${o.name ?? '(unnamed)'}`);
      for (const p of o.properties) {
        if (!p.name || !p.type) this.add('ERROR', 'V-005', `属性缺 name/type: ${o.name}.${p.name ?? '?'}`);
      }
    }
    for (const f of this.model.functions) {
      if (!f.permission || !f.impl) this.add('ERROR', 'V-006', `函数缺 permission/impl: ${f.name}`);
    }
    for (const a of this.model.actions) {
      if (!a.permission || !a.target || !a.execution) this.add('ERROR', 'V-006', `动作缺 permission/target/execution: ${a.name}`);
    }
  }

  // ── V-010~V-015 命名规范 ───────────────────────────────────────────────
  private checkNaming() {
    const pascal = /^[A-Z][A-Za-z0-9]*$/;
    const camel = /^[a-z][A-Za-z0-9]*$/;
    const snake = /^[a-z][a-z0-9_]*$/;

    const objNames = new Set<string>();
    for (const o of this.model.objectTypes) {
      if (!pascal.test(o.name)) this.add('ERROR', 'V-010', `对象名须 PascalCase: ${o.name}`);
      if (objNames.has(o.name)) this.add('ERROR', 'V-010', `对象名重复: ${o.name}`);
      objNames.add(o.name);
    }
    const fnNames = new Set<string>();
    for (const f of this.model.functions) {
      if (!snake.test(f.name)) this.add('ERROR', 'V-012', `函数名须 domain_query: ${f.name}`);
      if (fnNames.has(f.name)) this.add('ERROR', 'V-012', `函数名重复: ${f.name}`);
      fnNames.add(f.name);
    }
    const actNames = new Set<string>();
    for (const a of this.model.actions) {
      if (!snake.test(a.name)) this.add('ERROR', 'V-013', `动作名须 verb_noun: ${a.name}`);
      if (actNames.has(a.name)) this.add('ERROR', 'V-013', `动作名重复: ${a.name}`);
      actNames.add(a.name);
    }

    // V-015 派生工具名唯一性（query_ 与 action_ 前缀也必须互不冲突）
    const toolNames = new Set<string>();
    for (const f of this.model.functions) {
      const t = toolName('query', f.name);
      if (toolNames.has(t)) this.add('ERROR', 'V-015', `派生工具名冲突: ${t}`);
      toolNames.add(t);
    }
    for (const a of this.model.actions) {
      const t = toolName('action', a.name);
      if (toolNames.has(t)) this.add('ERROR', 'V-015', `派生工具名冲突: ${t}`);
      if (t.length > 64) this.add('ERROR', 'V-050', `派生工具名超 64 字符: ${t}`);
      toolNames.add(t);
    }
  }

  // ── V-020~V-024 引用完整性 ─────────────────────────────────────────────
  private checkReferences() {
    const objNames = new Set(this.model.objectTypes.map((o) => o.name));
    const permSet = new Set(this.model.roles.flatMap((r) => r.permissions));

    for (const o of this.model.objectTypes) {
      for (const l of o.links) {
        if (!objNames.has(l.to)) this.add('ERROR', 'V-020', `链接悬空引用: ${o.name}.${l.name} -> ${l.to}`);
      }
    }
    const readPerms = this.model.objectTypes.map((o) => o.permission.read);
    const allPerms = [
      ...this.model.functions.map((f) => f.permission),
      ...this.model.actions.map((a) => a.permission),
      ...readPerms,
    ];
    for (const p of allPerms) {
      if (p && !permSet.has(p)) this.add('ERROR', 'V-021', `权限点未定义: ${p}`);
    }
  }

  // ── V-030~V-037 安全与治理 ─────────────────────────────────────────────
  private checkSafety() {
    for (const f of this.model.functions) {
      if (!(f.maxRows > 0)) this.add('ERROR', 'V-032', `函数必须 maxRows>0: ${f.name}`);
    }
    for (const a of this.model.actions) {
      if (!a.compensation?.steps?.length) this.add('ERROR', 'V-030', `动作缺 compensation: ${a.name}`);
      if (!a.approval?.required) this.add('WARN', 'V-033', `动作默认应 required=true: ${a.name}`);
      if (!a.params.some((p) => p.name === 'reason')) this.add('WARN', 'V-034', `动作建议带 reason 参数: ${a.name}`);
      if (!a.validations?.length) this.add('WARN', 'V-073', `动作无 validations: ${a.name}`);
    }
    if (this.model.actions.length > this.model.objectTypes.length * 3) {
      this.add('WARN', 'V-036', '动作数量疑似 CRUD 全量建模，检查动作最少化原则');
    }
    // V-037 敏感字段脱敏（企业敏感字典示例）
    const SENSITIVE = new Set(['phone', 'email', 'salary', 'idCard', 'amount']);
    for (const o of this.model.objectTypes) {
      for (const p of o.properties) {
        if (SENSITIVE.has(p.name) && !p.masking) {
          this.add('ERROR', 'V-037', `敏感字段缺脱敏声明: ${o.name}.${p.name}`);
        }
      }
    }
  }

  // ── V-060~V-063 跨系统语义归一化（fieldMappings / 执行模式） ──────────
  private checkNormalization() {
    for (const o of this.model.objectTypes) {
      const mapped = new Set((o.fieldMappings ?? []).map((m) => m.property));
      // V-060 孤儿属性：声明了 fieldMappings 的对象，属性必须可追溯到源字段
      if (o.fieldMappings?.length) {
        for (const p of o.properties) {
          if (!mapped.has(p.name)) this.add('WARN', 'V-060', `孤儿属性（无源字段映射）: ${o.name}.${p.name}`);
        }
      }
      // V-061 多源无主源：同属性多源时须标记 primary（值归一化裁决）
      for (const m of o.fieldMappings ?? []) {
        if (m.sources.length > 1 && !m.sources.some((s) => s.primary)) {
          this.add('ERROR', 'V-061', `多源无主源（无法裁决）: ${o.name}.${m.property}`);
        }
      }
      // V-062 identity 不得直接映射自单一源系统字段（需实体解析/MDM）
      const idMap = (o.fieldMappings ?? []).find((m) => m.property === o.identity);
      if (idMap && idMap.sources.length === 1) {
        this.add('ERROR', 'V-062', `identity 直接映射自单系统字段（需实体解析）: ${o.name}.${o.identity}`);
      }
    }
    // V-063 执行模式声明：change-request 必须带 routing（写操作归源系统执行）
    for (const a of this.model.actions) {
      if (!a.execution?.mode) this.add('ERROR', 'V-063', `动作缺 execution.mode: ${a.name}`);
      else if (a.execution.mode === 'change-request' && !a.execution.routing?.targetSystem) {
        this.add('ERROR', 'V-063', `动作 change-request 模式必须带 routing.targetSystem: ${a.name}`);
      }
    }
  }

  // ── V-040~V-044 向后兼容（变更集模式） ────────────────────────────────
  private checkCompat() {
    const base = this.baseline!;
    const baseObj = new Map(base.objectTypes.map((o) => [o.name, o]));
    const baseFn = new Set(base.functions.map((f) => f.name));
    const baseAct = new Set(base.actions.map((a) => a.name));

    for (const o of this.model.objectTypes) {
      const bo = baseObj.get(o.name);
      if (!bo) continue;
      const bp = new Set(bo.properties.map((p) => p.name));
      for (const p of o.properties) {
        if (!bp.has(p.name)) continue; // 新增属性允许
        const old = bo.properties.find((x) => x.name === p.name)!;
        if (old.type !== p.type) this.add('ERROR', 'V-041', `属性 type 变更(破坏性): ${o.name}.${p.name}`);
      }
    }
    for (const f of this.model.functions) {
      if (!baseFn.has(f.name)) continue;
      const bf = base.functions.find((x) => x.name === f.name)!;
      const bp = new Map(bf.params.map((p) => [p.name, p.required]));
      for (const p of f.params) {
        if (bp.has(p.name) && bp.get(p.name) === true && !p.required) {
          this.add('ERROR', 'V-042', `参数由必填改选填(破坏性): ${f.name}.${p.name}`);
        }
      }
    }
    for (const a of this.model.actions) {
      if (!baseAct.has(a.name)) continue;
      // V-043 权限收紧检测：比较角色权限集（此处简化为动作 permission 是否移除）
      const ba = base.actions.find((x) => x.name === a.name)!;
      if (ba.permission && !a.permission) this.add('ERROR', 'V-043', `动作权限被移除: ${a.name}`);
    }
  }

  report(): { ok: boolean; findings: Finding[] } {
    const errors = this.findings.filter((f) => f.level === 'ERROR');
    for (const f of this.findings) console.log(`[${f.level}] ${f.code} ${f.message}`);
    console.log(`\n总计: ${this.findings.length} (ERROR ${errors.length})`);
    return { ok: errors.length === 0, findings: this.findings };
  }
}

// ── CLI 入口 ──────────────────────────────────────────────────────────────
async function main() {
  const [, , modelPath, flag, baselinePath] = process.argv;
  if (!modelPath) {
    console.error('用法: npx tsx src/validator.ts <ontology.yaml> [--baseline <prev.yaml>]');
    process.exit(2);
  }
  const model = load(readFileSync(modelPath, 'utf8')) as OntologyModel;
  let baseline: OntologyModel | undefined;
  if (flag === '--baseline' && baselinePath) {
    baseline = load(readFileSync(baselinePath, 'utf8')) as OntologyModel;
  }
  const { ok } = new Validator(model, baseline).report();
  process.exit(ok ? 0 : 1);
}

main();
