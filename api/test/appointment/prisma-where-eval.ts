/**
 * A small evaluator for the Prisma `where` shapes the Activity Calendar filters build, so a test can
 * run the server's real `where` against fixture rows instead of trusting its shape.
 *
 * It keeps SQL's three-valued logic on purpose: `NOT (col IN (...))` and `NOT (col ILIKE x)` are
 * UNKNOWN - and the row is dropped - when `col` is NULL. That is the trap the category `where`s
 * guard against with explicit `{ col: null }` branches, and an evaluator with plain booleans would
 * let a missing guard pass.
 *
 * Supported: AND / OR / NOT (object or list), `field: null`, `field: value`, and the operators
 * equals (with mode: 'insensitive'), in, notIn, not, lt, lte, gt, gte, plus a to-one relation
 * (`employee: { userId: ... }`). Anything else throws, so an unsupported shape cannot pass quietly.
 */

type TV = boolean | null; // true / false / UNKNOWN
type Row = Record<string, any>;

const OPERATORS = new Set(['equals', 'in', 'notIn', 'not', 'lt', 'lte', 'gt', 'gte', 'mode']);

const and = (vs: TV[]): TV => (vs.includes(false) ? false : vs.includes(null) ? null : true);
const or = (vs: TV[]): TV => (vs.includes(true) ? true : vs.includes(null) ? null : false);
const not = (v: TV): TV => (v === null ? null : !v);

const val = (x: unknown) => (x instanceof Date ? x.getTime() : x);

function field(v: unknown, cond: unknown): TV {
  if (cond === null) return v == null;
  if (cond instanceof Date || typeof cond !== 'object') return v == null ? null : val(v) === val(cond);
  const c = cond as Record<string, unknown>;
  const keys = Object.keys(c);
  if (!keys.every((k) => OPERATORS.has(k))) {
    // a to-one relation
    if (v == null) return false;
    return evalWhere(v as Row, c);
  }
  const insensitive = c.mode === 'insensitive';
  const norm = (x: unknown) => (insensitive && typeof x === 'string' ? x.toLowerCase() : val(x));
  const parts: TV[] = [];
  for (const k of keys) {
    if (k === 'mode') continue;
    const arg = c[k];
    if (k === 'not' && arg === null) { parts.push(v != null); continue; }
    if (v == null) { parts.push(null); continue; }
    switch (k) {
      case 'equals': parts.push(norm(v) === norm(arg)); break;
      case 'not': parts.push(norm(v) !== norm(arg)); break;
      case 'in': parts.push((arg as unknown[]).map(norm).includes(norm(v))); break;
      case 'notIn': parts.push(!(arg as unknown[]).map(norm).includes(norm(v))); break;
      case 'lt': parts.push((val(v) as number) < (val(arg) as number)); break;
      case 'lte': parts.push((val(v) as number) <= (val(arg) as number)); break;
      case 'gt': parts.push((val(v) as number) > (val(arg) as number)); break;
      case 'gte': parts.push((val(v) as number) >= (val(arg) as number)); break;
      default: throw new Error(`unsupported operator ${k}`);
    }
  }
  return and(parts);
}

export function evalWhere(row: Row, where: Row | null | undefined): TV {
  if (!where) return true;
  const parts: TV[] = [];
  for (const [k, cond] of Object.entries(where)) {
    if (k === 'AND') parts.push(and((Array.isArray(cond) ? cond : [cond]).map((w) => evalWhere(row, w))));
    else if (k === 'OR') parts.push(or((cond as Row[]).map((w) => evalWhere(row, w)))); // OR: [] is false, as in Prisma
    else if (k === 'NOT') parts.push(and((Array.isArray(cond) ? cond : [cond]).map((w) => not(evalWhere(row, w)))));
    else parts.push(field(row[k], cond));
  }
  return and(parts);
}

/** A row is returned only when its `where` is TRUE - false and UNKNOWN both drop it. */
export const selects = (row: Row, where: Row | null | undefined) => evalWhere(row, where) === true;
