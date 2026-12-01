/**
 * Two small helpers for audit rows (owner, 2026-12-01: History on every page - "whom edit
 * information or add new information").
 *
 * `auditChanges` - an edit's row names the fields that REALLY changed, with their values before and
 * after, in the shape describe-audit.rules.ts already reads (`{ changes, before, after }`). A form
 * that re-sends every field on save must not read as "changed everything".
 *
 * `auditQuietly` - the audit write must never fail or slow the action it describes. AuditService
 * already swallows a database error; this also swallows a synchronous throw and a rejected promise
 * from whatever is injected, and is not awaited.
 */

type Plain = string | number | boolean | null;

/** Long text (minutes, a body, a description) is recorded clipped - a history line, not a copy. */
export const AUDIT_TEXT_MAX = 120;

function normalise(v: unknown): Plain | Plain[] {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
  if (Array.isArray(v)) return v.map((x) => normalise(x) as Plain).sort() as Plain[];
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  return JSON.stringify(v);
}

function shown(v: Plain | Plain[], key: string, lengthOnly: readonly string[]): unknown {
  if (lengthOnly.includes(key)) return typeof v === 'string' && v ? `${v.length} characters` : null;
  if (typeof v === 'string' && v.length > AUDIT_TEXT_MAX) return `${v.slice(0, AUDIT_TEXT_MAX)}...`;
  return v;
}

// A type, not an interface: it is passed where a Record<string, unknown> (audit metadata) is expected.
export type AuditChanges = {
  changes: string[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
};

/**
 * Which of `keys` (default: every key of `after`) differ between `before` and `after`.
 *
 * - `lengthOnly`: fields recorded by length, never by content (an HTML body, meeting minutes).
 * - `omit`: fields never recorded at all (a secret, a file path) - not even their name.
 *
 * A key missing from `after` is not a change: a partial edit only sends what it edits.
 */
export function auditChanges(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown>,
  opts: { keys?: readonly string[]; lengthOnly?: readonly string[]; omit?: readonly string[] } = {},
): AuditChanges {
  const b0 = before ?? {};
  const keys = (opts.keys ?? Object.keys(after)).filter((k) => !(opts.omit ?? []).includes(k));
  const lengthOnly = opts.lengthOnly ?? [];
  const out: AuditChanges = { changes: [], before: {}, after: {} };
  for (const k of keys) {
    if (!(k in after) || after[k] === undefined) continue;
    const b = normalise(b0[k]);
    const a = normalise(after[k]);
    if (JSON.stringify(b) === JSON.stringify(a)) continue;
    out.changes.push(k);
    out.before[k] = shown(b, k, lengthOnly);
    out.after[k] = shown(a, k, lengthOnly);
  }
  return out;
}

/**
 * The record as it was, read only so the History line can say what changed. A read that fails
 * (or a hand-built test double without that method) gives `null` - it must never stop the write.
 */
export async function readBefore<T>(read: () => Promise<T | null> | T | null): Promise<T | null> {
  try {
    return (await read()) ?? null;
  } catch {
    return null;
  }
}

/** Fire-and-forget: never throws, never rejects, never awaited by the caller. */
export function auditQuietly(write: () => unknown): void {
  try {
    void Promise.resolve(write()).catch(() => undefined);
  } catch {
    /* the action already happened; a missing history line must not undo it */
  }
}

/**
 * The fields in `keys` that differ between `before` and `after` - `auditChanges` with a fixed key
 * list. Kept under this name for the agency / field-work / marketing callers (#484), which list the
 * fields a person edits on the form so nothing else can reach the audit row.
 */
export function changedFields(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown>,
  keys: readonly string[],
): AuditChanges {
  return auditChanges(before, after, { keys });
}
