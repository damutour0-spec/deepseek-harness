/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology YAML 子集解析器（零依赖、确定性、fail-closed）。
 *
 * 为什么不是完整 YAML：`governance/package.json` 当前无 YAML 依赖；P0-3 的允许改动范围
 * 不包含 package.json/锁文件，架构草案 §5.3 要求的“引入维护良好的 yaml 包”需要依赖评审/ADR，
 * 不由本卡擅自引入。因此这里实现**有界子集**并在契约中冻结：
 *   docs/contracts/phase2-ontology-contract.md §2（YAML 子集）
 *
 * 支持：
 *   - 单个文档；可选 `---` 文档开始；`...` 结束；`#` 行内注释（引号外，前导空白或行首）；
 *   - 块映射（空格缩进，禁止 tab 缩进）、块序列 `- `、序列内紧凑映射/序列；
 *   - 流映射 `{k: v}`、流序列 `[a, b]`（可嵌套，可带引号）；
 *   - 单引号（`''` 转义）/双引号（常用反斜杠转义）；
 *   - 字面/折叠块标量 `|`、`|-`、`|+`、`>`、`>-`、`>+`；
 *   - 标量解析：null/~、true/false、整数、浮点、字符串。
 * 明确拒绝（fail-closed，`ONT_YAML_UNSUPPORTED`）：
 *   - 锚点/别名/标签（`&`/`*`/`!`）、指令（`%`）、显式 key（`? `）、多文档；
 *   - tab 缩进、重复 key、孤立引号、非法转义。
 *
 * 边界：本解析器只服务 Ontology M1 的 YAML→JSON 结构，不承诺通用 YAML 兼容；
 * 不做 YAML 1.1 布尔/时间戳隐式转换（避免 `status: 1` 之类被误读为业务语义）。
 */

export const ONTOLOGY_YAML_UNSUPPORTED_CODE = 'ONT_YAML_UNSUPPORTED';
export const ONTOLOGY_YAML_INVALID_CODE = 'ONT_YAML_INVALID';

export class OntologyYamlError extends Error {
  readonly code: string;
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column = 1, code = ONTOLOGY_YAML_INVALID_CODE) {
    super(message);
    this.name = 'OntologyYamlError';
    this.code = code;
    this.line = Math.max(1, line);
    this.column = Math.max(1, column);
  }
}

interface YamlToken {
  line: number;
  raw: string;
  indent: number;
  text: string;
  blank: boolean;
  tabIndent: boolean;
}

const INT_RE = /^[+-]?(?:0|[1-9][0-9]*)$/;
const FLOAT_RE = /^[+-]?(?:[0-9]+\.[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const EXP_RE = /^[+-]?[0-9]+[eE][+-]?[0-9]+$/;

function setKey(target: Record<string, unknown>, key: string, value: unknown, line: number): void {
  if (Object.prototype.hasOwnProperty.call(target, key)) {
    throw new OntologyYamlError(`duplicate mapping key "${key}"`, line);
  }
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** 去掉引号外的注释；返回剥掉注释后的行内容。 */
function stripComment(text: string): string {
  let single = false;
  let double = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (double) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') double = false;
      continue;
    }
    if (single) {
      if (c === "'") {
        if (text[i + 1] === "'") i += 1;
        else single = false;
      }
      continue;
    }
    if (c === '"') double = true;
    else if (c === "'") single = true;
    else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i);
  }
  return text;
}

function tokenize(source: string): YamlToken[] {
  const tokens: YamlToken[] = [];
  const lines = source.split(/\r\n|\n|\r/);
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    let indent = 0;
    let tabIndent = false;
    while (indent < raw.length && raw[indent] === ' ') indent += 1;
    if (raw[indent] === '\t') tabIndent = true;
    const text = stripComment(raw.slice(indent)).replace(/\s+$/, '');
    if (tabIndent && text.trim() !== '') {
      // 结构行禁止 tab 缩进；块标量内容由 parseBlockScalar 使用 raw，不在这里报错。
      tabIndent = true;
    }
    tokens.push({
      line: index + 1,
      raw: raw.replace(/\s+$/, ''),
      indent,
      text,
      blank: text.trim() === '',
      tabIndent,
    });
  }

  // 文档标记：单个可选 `---`；`...` 之后不允许再有内容；多文档/指令/内联 doc 一律拒绝。
  let seenStart = false;
  let stopped = false;
  for (const token of tokens) {
    if (token.blank) continue;
    if (stopped) {
      throw new OntologyYamlError('content after YAML document end marker "..." is not supported', token.line);
    }
    if (token.text === '---') {
      if (seenStart) throw new OntologyYamlError('multiple YAML documents are not supported', token.line);
      seenStart = true;
      token.blank = true;
      token.text = '';
      continue;
    }
    if (token.text.startsWith('--- ')) {
      throw new OntologyYamlError('inline content after "---" is not supported', token.line);
    }
    if (token.text === '...') {
      token.blank = true;
      token.text = '';
      stopped = true;
      continue;
    }
    if (token.text.startsWith('%')) {
      throw new OntologyYamlError('YAML directives are not supported', token.line, 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
    }
  }
  return tokens;
}

function isSequenceStart(text: string): boolean {
  return text === '-' || text.startsWith('- ');
}

function isBlockScalarHeader(text: string): boolean {
  return /^[|>](?:[+-])?$/.test(text);
}

function skipSpaces(text: string, start: number): number {
  let index = start;
  while (index < text.length && (text[index] === ' ' || text[index] === '\t')) index += 1;
  return index;
}

function splitEntry(text: string): { key: string; rest: string } | null {
  if (!text) return null;
  // 流集合/锚点等不是块映射条目（序列项 `- { ... }` 必须走流解析）。
  if (text[0] === '{' || text[0] === '[' || /^[&*!]/.test(text)) return null;
  if (text[0] === '"' || text[0] === "'") {
    const quoted = readQuoted(text, 0, 0);
    const colonIndex = skipSpaces(text, quoted.next);
    if (text[colonIndex] !== ':') return null;
    const after = text.slice(colonIndex + 1);
    if (after !== '' && !/^\s/.test(after)) return null;
    return { key: quoted.value, rest: after.trimStart() };
  }
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== ':') continue;
    const next = text[index + 1];
    if (next !== undefined && next !== ' ' && next !== '\t') continue;
    const key = text.slice(0, index).trim();
    if (!key) return null;
    if (key === '?' || key.startsWith('? ')) {
      throw new OntologyYamlError('explicit mapping keys ("? ") are not supported', 1, 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
    }
    return { key, rest: text.slice(index + 1).trimStart() };
  }
  return null;
}

function readQuoted(text: string, start: number, line: number): { value: string; next: number } {
  const quote = text[start];
  let index = start + 1;
  let out = '';
  while (index < text.length) {
    const c = text[index];
    if (quote === "'") {
      if (c === "'") {
        if (text[index + 1] === "'") { out += "'"; index += 2; continue; }
        return { value: out, next: index + 1 };
      }
      out += c;
      index += 1;
      continue;
    }
    if (c === '"') return { value: out, next: index + 1 };
    if (c === '\\') {
      const escape = text[index + 1];
      const simple: Record<string, string> = {
        '\\': '\\', '"': '"', '/': '/', n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '0': '\0',
      };
      if (escape !== undefined && Object.prototype.hasOwnProperty.call(simple, escape)) {
        out += simple[escape];
        index += 2;
        continue;
      }
      if (escape === 'u' || escape === 'x' || escape === 'U') {
        const size = escape === 'u' ? 4 : escape === 'x' ? 2 : 8;
        const hex = text.slice(index + 2, index + 2 + size);
        if (hex.length !== size || !/^[0-9A-Fa-f]+$/.test(hex)) {
          throw new OntologyYamlError(`invalid \\${escape} escape sequence`, line, index + 1);
        }
        const codePoint = Number.parseInt(hex, 16);
        if (codePoint > 0x10FFFF) throw new OntologyYamlError('invalid unicode escape code point', line, index + 1);
        out += String.fromCodePoint(codePoint);
        index += 2 + size;
        continue;
      }
      throw new OntologyYamlError(`unsupported escape sequence "\\${String(escape)}"`, line, index + 1);
    }
    out += c;
    index += 1;
  }
  throw new OntologyYamlError('unterminated quoted string', line, start + 1);
}

function resolvePlainScalar(raw: string, line: number): unknown {
  const text = raw.trim();
  if (text === '') return null;
  if (/^[&*!]/.test(text)) {
    throw new OntologyYamlError('YAML anchors/aliases/tags are not supported', line, 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
  }
  if (/^(?:null|Null|NULL|~)$/.test(text)) return null;
  if (/^(?:true|True|TRUE)$/.test(text)) return true;
  if (/^(?:false|False|FALSE)$/.test(text)) return false;
  if (/^[+-]?\.(?:inf|Inf|INF|nan|NaN|NAN)$/.test(text)) {
    throw new OntologyYamlError('special float values are not supported', line, 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
  }
  if (INT_RE.test(text)) {
    const value = Number(text);
    if (!Number.isSafeInteger(value)) {
      throw new OntologyYamlError(`integer ${text} exceeds the safe integer range`, line);
    }
    return value;
  }
  if (FLOAT_RE.test(text) || EXP_RE.test(text)) return Number(text);
  return text;
}

class FlowParser {
  private index = 0;

  constructor(private readonly text: string, private readonly line: number) {}

  parse(): unknown {
    const value = this.parseValue();
    this.skip();
    if (this.index < this.text.length) {
      throw new OntologyYamlError('unexpected characters after flow value', this.line, this.index + 1);
    }
    return value;
  }

  private skip(): void {
    while (this.index < this.text.length && /\s/.test(this.text[this.index])) this.index += 1;
  }

  private parseValue(): unknown {
    this.skip();
    if (this.index >= this.text.length) return null;
    const c = this.text[this.index];
    if (c === '{') return this.parseMapping();
    if (c === '[') return this.parseSequence();
    if (c === '"' || c === "'") {
      const quoted = readQuoted(this.text, this.index, this.line);
      this.index = quoted.next;
      return quoted.value;
    }
    if (/^[&*!]/.test(c)) {
      throw new OntologyYamlError('YAML anchors/aliases/tags are not supported', this.line, this.index + 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
    }
    const start = this.index;
    while (this.index < this.text.length && !',]}'.includes(this.text[this.index])) this.index += 1;
    return resolvePlainScalar(this.text.slice(start, this.index), this.line);
  }

  private parseKey(): string {
    this.skip();
    if (this.index >= this.text.length) throw new OntologyYamlError('flow mapping key is missing', this.line, this.index + 1);
    const c = this.text[this.index];
    if (c === '"' || c === "'") {
      const quoted = readQuoted(this.text, this.index, this.line);
      this.index = quoted.next;
      return quoted.value;
    }
    if (c === ',' || c === '}' || c === ']' || c === ':') {
      throw new OntologyYamlError('flow mapping key is empty', this.line, this.index + 1);
    }
    const start = this.index;
    while (this.index < this.text.length && !':,}]'.includes(this.text[this.index])) this.index += 1;
    return this.text.slice(start, this.index).trim();
  }

  private parseMapping(): Record<string, unknown> {
    this.index += 1; // {
    const out: Record<string, unknown> = {};
    this.skip();
    if (this.text[this.index] === '}') { this.index += 1; return out; }
    for (;;) {
      const key = this.parseKey();
      this.skip();
      if (this.text[this.index] !== ':') {
        throw new OntologyYamlError(`flow mapping entry "${key}" is missing ":"`, this.line, this.index + 1);
      }
      this.index += 1;
      const value = this.parseValue();
      setKey(out, key, value, this.line);
      this.skip();
      if (this.text[this.index] === ',') {
        this.index += 1;
        this.skip();
        if (this.text[this.index] === '}') { this.index += 1; return out; }
        continue;
      }
      if (this.text[this.index] === '}') { this.index += 1; return out; }
      throw new OntologyYamlError('flow mapping must be closed with "}"', this.line, this.index + 1);
    }
  }

  private parseSequence(): unknown[] {
    this.index += 1; // [
    const out: unknown[] = [];
    this.skip();
    if (this.text[this.index] === ']') { this.index += 1; return out; }
    for (;;) {
      out.push(this.parseValue());
      this.skip();
      if (this.text[this.index] === ',') {
        this.index += 1;
        this.skip();
        if (this.text[this.index] === ']') { this.index += 1; return out; }
        continue;
      }
      if (this.text[this.index] === ']') { this.index += 1; return out; }
      throw new OntologyYamlError('flow sequence must be closed with "]"', this.line, this.index + 1);
    }
  }
}

class BlockParser {
  private index = 0;

  constructor(private readonly tokens: YamlToken[]) {}

  parseDocument(): unknown {
    this.skipBlank();
    const first = this.peek();
    if (!first) return null;
    if (first.tabIndent) throw new OntologyYamlError('tab indentation is not supported', first.line, first.indent + 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
    if (first.indent !== 0) {
      throw new OntologyYamlError('the ontology YAML document must start at column 0', first.line, first.indent + 1);
    }
    const value = this.parseNode(0);
    this.skipBlank();
    const leftover = this.peek();
    if (leftover) {
      throw new OntologyYamlError('unexpected content after the document root', leftover.line, leftover.indent + 1);
    }
    return value;
  }

  private peek(): YamlToken | undefined {
    return this.tokens[this.index];
  }

  private skipBlank(): void {
    while (this.index < this.tokens.length && this.tokens[this.index].blank) this.index += 1;
  }

  private parseNode(indent: number): unknown {
    this.skipBlank();
    const token = this.peek();
    if (!token || token.indent < indent) return null;
    if (token.tabIndent) throw new OntologyYamlError('tab indentation is not supported', token.line, token.indent + 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
    if (token.indent > indent) {
      throw new OntologyYamlError('unexpected indentation', token.line, token.indent + 1);
    }
    if (isSequenceStart(token.text)) return this.parseSequence(indent);
    if (splitEntry(token.text)) return this.parseMapping(indent);
    this.index += 1;
    const value = this.parseInline(token.text, token.line);
    this.skipBlank();
    const next = this.peek();
    if (next && next.indent > indent) throw new OntologyYamlError('unexpected indentation after scalar value', next.line, next.indent + 1);
    return value;
  }

  private parseMapping(indent: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (;;) {
      this.skipBlank();
      const token = this.peek();
      if (!token || token.indent < indent) break;
      if (token.indent > indent) throw new OntologyYamlError('unexpected indentation', token.line, token.indent + 1);
      if (token.tabIndent) throw new OntologyYamlError('tab indentation is not supported', token.line, token.indent + 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
      if (isSequenceStart(token.text)) {
        throw new OntologyYamlError('a block sequence cannot start inside a mapping at the same indentation', token.line, token.indent + 1);
      }
      const entry = splitEntry(token.text);
      if (!entry) throw new OntologyYamlError('expected "key: value"', token.line, token.indent + 1);
      this.index += 1;
      let value: unknown;
      if (entry.rest === '') {
        this.skipBlank();
        const next = this.peek();
        if (next && next.indent > indent) value = this.parseNode(next.indent);
        else value = null;
      } else if (isBlockScalarHeader(entry.rest)) {
        value = this.parseBlockScalar(entry.rest, indent);
      } else {
        value = this.parseInline(entry.rest, token.line);
        this.skipBlank();
        const next = this.peek();
        if (next && next.indent > indent) throw new OntologyYamlError('unexpected indentation after scalar value', next.line, next.indent + 1);
      }
      setKey(out, entry.key, value, token.line);
    }
    return out;
  }

  private parseSequence(indent: number): unknown[] {
    const out: unknown[] = [];
    for (;;) {
      this.skipBlank();
      const token = this.peek();
      if (!token || token.indent < indent) break;
      if (token.indent > indent) throw new OntologyYamlError('unexpected indentation', token.line, token.indent + 1);
      if (!isSequenceStart(token.text)) break;
      if (token.tabIndent) throw new OntologyYamlError('tab indentation is not supported', token.line, token.indent + 1, ONTOLOGY_YAML_UNSUPPORTED_CODE);
      const afterDash = token.text.slice(1);
      const spaces = afterDash.length - afterDash.trimStart().length;
      const rest = afterDash.trimStart();
      if (rest === '') {
        this.index += 1;
        this.skipBlank();
        const next = this.peek();
        if (next && next.indent > indent) out.push(this.parseNode(next.indent));
        else out.push(null);
        continue;
      }
      if (isBlockScalarHeader(rest)) {
        this.index += 1;
        out.push(this.parseBlockScalar(rest, indent));
        continue;
      }
      const entry = splitEntry(rest);
      if (entry) {
        const virtualIndent = indent + 1 + spaces;
        token.text = rest;
        token.indent = virtualIndent;
        token.blank = false;
        out.push(this.parseMapping(virtualIndent));
        continue;
      }
      if (isSequenceStart(rest)) {
        const virtualIndent = indent + 1 + spaces;
        token.text = rest;
        token.indent = virtualIndent;
        token.blank = false;
        out.push(this.parseSequence(virtualIndent));
        continue;
      }
      this.index += 1;
      out.push(this.parseInline(rest, token.line));
      this.skipBlank();
      const next = this.peek();
      if (next && next.indent > indent) throw new OntologyYamlError('unexpected indentation after scalar value', next.line, next.indent + 1);
    }
    return out;
  }

  private parseInline(text: string, line: number): unknown {
    if (text.startsWith('{') || text.startsWith('[')) {
      return new FlowParser(text, line).parse();
    }
    if (text[0] === '"' || text[0] === "'") {
      const quoted = readQuoted(text, 0, line);
      const rest = text.slice(quoted.next).trim();
      if (rest !== '') throw new OntologyYamlError('unexpected characters after quoted scalar', line, quoted.next + 1);
      return quoted.value;
    }
    return resolvePlainScalar(text, line);
  }

  private parseBlockScalar(header: string, parentIndent: number): string {
    const body: YamlToken[] = [];
    let cursor = this.index;
    while (cursor < this.tokens.length) {
      const token = this.tokens[cursor];
      if (token.raw.trim() !== '' && token.indent <= parentIndent) break;
      body.push(token);
      cursor += 1;
    }
    this.index = cursor;
    const nonEmpty = body.filter((token) => token.raw.trim() !== '');
    const contentIndent = nonEmpty.length ? Math.min(...nonEmpty.map((token) => token.indent)) : parentIndent + 1;
    const lines = body.map((token) => {
      if (token.raw.trim() === '') return '';
      const cut = Math.min(contentIndent, token.indent);
      return token.raw.slice(cut).replace(/\s+$/, '');
    });
    let text: string;
    if (header[0] === '|') {
      text = lines.join('\n');
    } else {
      let folded = '';
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (index > 0) {
          if (line === '') folded += '\n';
          else if (lines[index - 1] === '') folded += '';
          else folded += ' ';
        }
        folded += line;
      }
      text = folded;
    }
    if (header.includes('-')) return text.replace(/\n+$/, '');
    if (header.includes('+')) return text;
    return text === '' ? '' : `${text.replace(/\n+$/, '')}\n`;
  }
}

/**
 * 解析 Ontology YAML 子集为 JS 值。
 * 语法/不支持构造抛 `OntologyYamlError`（含稳定 code + 1-based line/column）；调用方（compiler）转成诊断。
 */
export function parseOntologyYaml(source: string): unknown {
  if (typeof source !== 'string') {
    throw new OntologyYamlError('YAML source must be a string', 1, 1);
  }
  const text = source.startsWith('\uFEFF') ? source.slice(1) : source;
  if (text.includes('\u0000')) {
    throw new OntologyYamlError('YAML source must not contain NUL characters', 1, 1);
  }
  const tokens = tokenize(text);
  return new BlockParser(tokens).parseDocument();
}
