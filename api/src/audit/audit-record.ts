import type { AuditActionType } from './audit.service';

/**
 * Small helpers for the History drawer's audit rows (owner, 2026-12-01: "finish it - about 25
 * modules still write NO audit row").
 *
 * The shape is the one `describeAudit` (api/src/audit-logs/describe-audit.rules.ts) already reads:
 *   { changes: ['price', 'status'], before: { price: 1, status: 'a' }, after: { name, price: 2, status: 'b' } }
 * so "Updated product Model X - price: 1 to 2" comes out without touching the sentence builder.
 *
 * Two rules live here so no module has to remember them:
 *   - a field that may carry a secret or a customer's contact details is never copied - only its
 *     NAME goes into `changes`, so the History still says it was edited;
 *   - a long text, an object or a list is never copied either (file contents, question banks,
 *     photo lists) - again only the field name is recorded.
 */

/** Never copied into an audit row's values (the field name may still be listed as changed). */
// `passingScore` / `passed` are not secrets, so a bare `pass` prefix is not enough to match.
// `wechat` (2026-12-15) is a person's chat id, like a LINE id.
const PRIVATE_KEY = /^pass$|password|passwd|passcode|secret|token|api[_-]?key|credential|phone|mobile|email|line[_-]?id|wechat|tax[_-]?id|national|id[_-]?card|bank|account[_-]?no/i;
/** Longer text than this is not copied (a description, a material, a note body). */
const MAX_TEXT = 120;

type Row = Record<string, unknown> | null | undefined;

/** A value as it may be shown in History, or `undefined` when it must not be copied. */
function shown(key: string, v: unknown): unknown {
  if (PRIVATE_KEY.test(key)) return undefined;
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > MAX_TEXT ? undefined : v;
  // Prisma Decimal and friends print as a number.
  if (typeof v === 'object' && typeof (v as { toFixed?: unknown }).toFixed === 'function') return String(v);
  return undefined;
}

/** A comparable form, so `5` and Decimal('5'), or a Date and its ISO string, are equal. */
function key(v: unknown): string {
  if (v === undefined || v === null || v === '') return 'null';
  if (v instanceof Date) return isNaN(v.getTime()) ? 'null' : JSON.stringify(v.toISOString());
  if (typeof v === 'object' && typeof (v as { toFixed?: unknown }).toFixed === 'function') return JSON.stringify(String(Number(v)));
  if (typeof v === 'number') return JSON.stringify(String(v));
  if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) && /^-?\d+(\.\d+)?$/.test(v.trim())) return JSON.stringify(String(Number(v)));
  try { return JSON.stringify(v); } catch { return String(v); }
}

/**
 * What an edit changed, in the shape History reads. Only fields whose value really differs are
 * listed. `fields` limits the comparison (default: every key of `after`); `label` is merged into
 * `after` so the sentence can name the record (`{ name: 'Harmonia' }`).
 */
export function auditChanges(
  before: Row,
  after: Row,
  fields?: string[],
  label?: Record<string, unknown>,
): { changes: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
  const b = before ?? {};
  const a = after ?? {};
  const keys = fields ?? Object.keys(a);
  const changes: string[] = [];
  const outB: Record<string, unknown> = {};
  const outA: Record<string, unknown> = {};
  for (const k of keys) {
    if (!(k in a)) continue;
    if (key(b[k]) === key(a[k])) continue;
    changes.push(k);
    const sb = shown(k, b[k]);
    const sa = shown(k, a[k]);
    if (sb !== undefined) outB[k] = sb;
    if (sa !== undefined) outA[k] = sa;
  }
  return { changes, before: outB, after: { ...safeLabel(label), ...outA } };
}

/** A create or delete: the record's name and a few short facts, never private or long values. */
export function auditSnapshot(row: Row, fields: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of fields) {
    if (!row || !(k in row)) continue;
    const v = shown(k, row[k]);
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

function safeLabel(label: Record<string, unknown> | undefined): Record<string, unknown> {
  return label ? auditSnapshot(label, Object.keys(label)) : {};
}

/** The part of AuditService this file needs - so a test can hand in a stub. */
export interface AuditLike {
  log(userId: string | undefined, action: AuditActionType, entity: string, entityId?: string, metadata?: Record<string, unknown>): Promise<void> | void;
}

/**
 * Write one audit row and never let it fail or slow the user's action: not awaited, and a throw
 * (sync or async) is swallowed. A missing service (an old positional test) logs nothing.
 */
export function recordAudit(
  audit: AuditLike | null | undefined,
  userId: string | null | undefined,
  action: AuditActionType,
  entity: string,
  entityId: string | null | undefined,
  metadata?: Record<string, unknown>,
): void {
  if (!audit) return;
  try {
    void Promise.resolve(audit.log(userId || undefined, action, entity, entityId || undefined, metadata)).catch(() => {});
  } catch {
    /* History is a record of the work, never a reason for it to fail */
  }
}
