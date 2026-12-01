/**
 * What an edit changed, in the shape the History drawer reads (owner, 2026-12-01: "whom edit
 * information or add new information").
 *
 * `describeAudit` (audit-logs/describe-audit.rules.ts) turns `{ changes, before, after }` into
 * "changed name, zone" or, for one field, "status: draft to active". So an update's audit row
 * carries the CHANGED fields only - never the whole record - and nothing else.
 *
 * `keys` limits what is compared: a caller lists the fields a person edits on the form, so a
 * secret, a file path, a phone number or a blob in the same row can never reach the audit log
 * by accident. Values are normalised (dates to ISO, arrays sorted, `undefined` to `null`) so a
 * field that was resent unchanged is not reported as a change.
 */
type Plain = Record<string, unknown>;

function norm(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return [...v].map(norm).sort();
  if (v && typeof v === 'object' && typeof (v as { toNumber?: unknown }).toNumber === 'function') {
    return (v as { toNumber: () => number }).toNumber(); // Prisma.Decimal
  }
  return v === undefined ? null : v;
}

export type AuditChanges = {
  changes: string[];
  before: Plain;
  after: Plain;
};

/**
 * The fields in `keys` whose value differs between `before` and `after`. A key absent from
 * `after` (not sent) is not a change. Empty `changes` = nothing changed.
 */
export function changedFields(before: Plain | null | undefined, after: Plain, keys: readonly string[]): AuditChanges {
  const out: AuditChanges = { changes: [], before: {}, after: {} };
  const b = before ?? {};
  for (const k of keys) {
    if (!(k in after) || after[k] === undefined) continue;
    const x = norm(b[k]);
    const y = norm(after[k]);
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    out.changes.push(k);
    out.before[k] = x;
    out.after[k] = y;
  }
  return out;
}
