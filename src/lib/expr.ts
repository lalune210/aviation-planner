// Small, safe expression language (no eval). Supports numbers, variables, + - * / % ^,
// unary +/-, parentheses, function calls, and multi-line formulas "name = expression".
// Trig functions with a "d" suffix take/return degrees (aviation-friendly).

type Node =
  | { t: 'num'; v: number }
  | { t: 'var'; n: string }
  | { t: 'un'; op: string; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'call'; n: string; args: Node[] };

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sind: (x) => Math.sin(x * D2R), cosd: (x) => Math.cos(x * D2R), tand: (x) => Math.tan(x * D2R),
  asind: (x) => Math.asin(x) * R2D, acosd: (x) => Math.acos(x) * R2D, atand: (x) => Math.atan(x) * R2D,
  atan2d: (y, x) => Math.atan2(y, x) * R2D,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10,
  pow: Math.pow, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil,
  round: (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; },
  norm360: (x) => ((x % 360) + 360) % 360,
  hypot: Math.hypot, sign: Math.sign
};
export const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

interface Tok { k: 'num' | 'id' | 'op' | '(' | ')' | ','; v: string }
function tokenize(src: string): Tok[] {
  const out: Tok[] = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/);
      if (!m) throw new Error(`ตัวเลขไม่ถูกต้องที่ตำแหน่ง ${i}`);
      out.push({ k: 'num', v: m[0] }); i += m[0].length; continue;
    }
    if (/[A-Za-z_\u0E00-\u0E7F]/.test(c)) {
      const m = src.slice(i).match(/^[A-Za-z_\u0E00-\u0E7F][A-Za-z0-9_\u0E00-\u0E7F]*/)!;
      out.push({ k: 'id', v: m[0] }); i += m[0].length; continue;
    }
    if ('+-*/%^×÷'.includes(c)) { out.push({ k: 'op', v: c === '×' ? '*' : c === '÷' ? '/' : c }); i++; continue; }
    if (c === '(' || c === ')' || c === ',') { out.push({ k: c as any, v: c }); i++; continue; }
    throw new Error(`ไม่รู้จักตัวอักษร "${c}"`);
  }
  return out;
}

export function parse(src: string): Node {
  const toks = tokenize(src); let p = 0;
  const peek = () => toks[p];
  const eat = (k?: string, v?: string) => {
    const t = toks[p];
    if (!t || (k && t.k !== k) || (v && t.v !== v)) throw new Error(`ไวยากรณ์ผิด ใกล้ "${t ? t.v : 'จบบรรทัด'}"`);
    p++; return t;
  };
  // expr := term (('+'|'-') term)*
  function expr(): Node {
    let n = term();
    while (peek() && peek().k === 'op' && (peek().v === '+' || peek().v === '-')) { const op = eat().v; n = { t: 'bin', op, a: n, b: term() }; }
    return n;
  }
  function term(): Node {
    let n = unary();
    while (peek() && peek().k === 'op' && '*/%'.includes(peek().v)) { const op = eat().v; n = { t: 'bin', op, a: n, b: unary() }; }
    return n;
  }
  function unary(): Node {
    if (peek() && peek().k === 'op' && (peek().v === '-' || peek().v === '+')) { const op = eat().v; return { t: 'un', op, a: unary() }; }
    return power();
  }
  function power(): Node {
    const base = primary();
    if (peek() && peek().k === 'op' && peek().v === '^') { eat(); return { t: 'bin', op: '^', a: base, b: unary() }; } // right assoc
    return base;
  }
  function primary(): Node {
    const t = peek();
    if (!t) throw new Error('นิพจน์ไม่สมบูรณ์');
    if (t.k === 'num') { eat(); return { t: 'num', v: parseFloat(t.v) }; }
    if (t.k === '(') { eat('('); const n = expr(); eat(')'); return n; }
    if (t.k === 'id') {
      eat();
      if (peek() && peek().k === '(') {
        eat('(');
        const args: Node[] = [];
        if (!(peek() && peek().k === ')')) { args.push(expr()); while (peek() && peek().k === ',') { eat(','); args.push(expr()); } }
        eat(')');
        if (!FUNCTIONS[t.v]) throw new Error(`ไม่รู้จักฟังก์ชัน ${t.v}()`);
        return { t: 'call', n: t.v, args };
      }
      return { t: 'var', n: t.v };
    }
    throw new Error(`ไวยากรณ์ผิด ใกล้ "${t.v}"`);
  }
  const n = expr();
  if (p < toks.length) throw new Error(`ไวยากรณ์ผิด ใกล้ "${toks[p].v}"`);
  return n;
}

export function evaluate(n: Node, scope: Record<string, number>): number {
  switch (n.t) {
    case 'num': return n.v;
    case 'var': {
      if (Object.prototype.hasOwnProperty.call(scope, n.n)) return scope[n.n];
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, n.n)) return CONSTANTS[n.n];
      throw new Error(`ยังไม่ได้กำหนดค่า ${n.n}`);
    }
    case 'un': { const a = evaluate(n.a, scope); return n.op === '-' ? -a : a; }
    case 'bin': {
      const a = evaluate(n.a, scope), b = evaluate(n.b, scope);
      switch (n.op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; case '^': return Math.pow(a, b); }
      throw new Error('op');
    }
    case 'call': return FUNCTIONS[n.n](...n.args.map((x) => evaluate(x, scope)));
  }
}

export function variablesOf(n: Node, acc = new Set<string>()): Set<string> {
  if (n.t === 'var' && !(n.n in CONSTANTS)) acc.add(n.n);
  else if (n.t === 'un') variablesOf(n.a, acc);
  else if (n.t === 'bin') { variablesOf(n.a, acc); variablesOf(n.b, acc); }
  else if (n.t === 'call') n.args.forEach((a) => variablesOf(a, acc));
  return acc;
}

export const calc = (src: string, scope: Record<string, number> = {}) => evaluate(parse(src), scope);

// ---------- multi-line formula ----------
export interface CompiledFormula {
  inputs: string[]; outputs: string[]; labels: Record<string, string>;
  steps: { name: string; node: Node; src: string }[];
}
/**
 * Body syntax, one statement per line:
 *   # dist: ระยะทาง (NM)      <- label for a variable (optional)
 *   time_h = dist / gs
 *   fuel = time_h * burn
 * Free variables (not assigned before use) become inputs.
 */
export function compileFormula(body: string): CompiledFormula {
  const labels: Record<string, string> = {};
  const steps: CompiledFormula['steps'] = [];
  const assigned = new Set<string>(); const inputs: string[] = [];
  body.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('#') || line.startsWith('//')) {
      const m = line.replace(/^(#|\/\/)\s*/, '').match(/^([A-Za-z_\u0E00-\u0E7F][\w\u0E00-\u0E7F]*)\s*:\s*(.+)$/);
      if (m) labels[m[1]] = m[2].trim();
      return;
    }
    const m = line.match(/^([A-Za-z_\u0E00-\u0E7F][\w\u0E00-\u0E7F]*)\s*=(?!=)\s*(.+)$/);
    const name = m ? m[1] : `result${steps.length ? steps.length + 1 : ''}`;
    const src = m ? m[2] : line;
    let node: Node;
    try { node = parse(src); } catch (e: any) { throw new Error(`บรรทัด ${idx + 1}: ${e.message}`); }
    for (const v of variablesOf(node)) if (!assigned.has(v) && !inputs.includes(v)) inputs.push(v);
    if (FUNCTIONS[name]) throw new Error(`บรรทัด ${idx + 1}: ห้ามใช้ชื่อฟังก์ชัน "${name}" เป็นตัวแปร`);
    assigned.add(name); steps.push({ name, node, src });
  });
  if (!steps.length) throw new Error('ยังไม่มีสูตร (เช่น time = dist / gs)');
  const outputs = [...new Set(steps.map((s) => s.name))];
  return { inputs, outputs, labels, steps };
}

export function runFormula(f: CompiledFormula, inputs: Record<string, number>): Record<string, number> {
  const scope: Record<string, number> = { ...inputs };
  const out: Record<string, number> = {};
  for (const s of f.steps) { scope[s.name] = evaluate(s.node, scope); out[s.name] = scope[s.name]; }
  return out;
}
