/**
 * Turn an audit row into a sentence a person can read (AC-12).
 *
 * The complaint was "blank or incomplete activity description", and it was accurate: the endpoint
 * returned `metadata` raw and the page rendered `JSON.stringify(detail).slice(0, 60)`, or an em
 * dash when there was no metadata at all. So the Audit page showed either a truncated fragment of
 * JSON or nothing, for every one of the 25-plus kinds of record it covers.
 *
 * The description is built HERE, on the server, for two reasons. The page is not the only consumer
 * (exports and any future screen read the same endpoint), and the shapes are a historical record:
 * `metadata` has been written by many modules over many months and comes in at least six forms.
 * Deciding what each one means belongs in one tested place, not in a template.
 *
 * ── The rule that matters ─────────────────────────────────────────────────────
 *
 * There is NO case that produces an empty string. Every row gets at least "Updated a visit plan",
 * because a row that exists describes something that happened, and a blank line is the bug being
 * fixed. The metadata only ever makes the sentence more specific.
 */

export type AuditMeta = Record<string, unknown> | null | undefined;

/** `visit_plan` -> `visit plan`, so the sentence reads like English and not like a table name. */
export function humanEntity(entity: string | null | undefined): string {
  const raw = String(entity ?? '').trim();
  // The NOUN only - the article is added by the sentence builder. Returning 'a record' here gave
  // "Changed an a record", which a test caught.
  if (!raw) return 'record';
  return raw.replace(/_/g, ' ');
}

const ARTICLE_EXCEPTIONS = new Set(['a', 'e', 'i', 'o', 'u']);

function withArticle(noun: string): string {
  const first = noun.trim()[0]?.toLowerCase() ?? '';
  return `${ARTICLE_EXCEPTIONS.has(first) ? 'an' : 'a'} ${noun}`;
}

const VERB: Record<string, string> = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  assign: 'Assigned',
  unassign: 'Unassigned',
  approve: 'Approved',
  restore: 'Restored',
  communication: 'Opened a chat with',
  login: 'Signed in',
  impersonate: 'Signed in as another user',
};

const str = (v: unknown): string | null => {
  if (typeof v === 'string') {
    const t = v.trim();
    return t.length ? t : null;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
};

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => str(x)).filter((x): x is string => !!x) : [];

/**
 * A name for the record itself, if the metadata carried one.
 *
 * Worth the effort: "Updated an agency" tells somebody almost nothing when the page shows forty
 * rows, and `after.name` or `after.code` is present on most create/update entries.
 */
export function subjectOf(meta: AuditMeta): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  const pools = [m.after, m.before, m].filter((x) => x && typeof x === 'object') as Record<string, unknown>[];
  for (const pool of pools) {
    for (const key of ['name', 'title', 'agency', 'code', 'requestNo', 'promotionNumber', 'bookingNo', 'apptNo']) {
      const v = str(pool[key]);
      if (v) return v;
    }
  }
  return null;
}

/**
 * The extra clause, built from whichever metadata shape this row happens to use.
 *
 * The shapes, all of them real and all still in the table:
 *   { changes: ['name', 'zone'] }                        - the common update
 *   { before: {...}, after: {...}, changes: [...] }      - an agency edit
 *   { after: { name, code } }                            - a create
 *   { reason: '...' }                                    - a cancellation or a transfer
 *   { channel: 'line', note: '...' }                     - a communication
 *   { via: 'cancel_plan' } / { source: '...' }           - how it was done
 *   {} or null                                           - plenty of rows
 */
export function detailClause(meta: AuditMeta): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  const parts: string[] = [];

  const changes = list(m.changes);
  if (changes.length) {
    // A single field change can show its before and after; several cannot, readably.
    const before = m.before && typeof m.before === 'object' ? (m.before as Record<string, unknown>) : null;
    const after = m.after && typeof m.after === 'object' ? (m.after as Record<string, unknown>) : null;
    if (changes.length === 1 && before && after) {
      const f = changes[0];
      const b = str(before[f]);
      const a = str(after[f]);
      if (b !== null || a !== null) {
        parts.push(`${f}: ${b ?? 'empty'} to ${a ?? 'empty'}`);
      } else {
        parts.push(`changed ${f}`);
      }
    } else {
      parts.push(`changed ${changes.join(', ')}`);
    }
  }

  const reason = str(m.reason);
  if (reason) parts.push(`reason: ${reason}`);

  const channel = str(m.channel);
  if (channel) parts.push(`via ${channel}`);

  const via = str(m.via);
  if (via) parts.push(`via ${via.replace(/_/g, ' ')}`);

  const note = str(m.note);
  if (note && note !== reason) parts.push(note);

  if (!parts.length) {
    // Nothing structured, but something is there - name the keys rather than dumping the JSON.
    const keys = Object.keys(m).filter((k) => !['before', 'after'].includes(k));
    if (keys.length) parts.push(`details: ${keys.slice(0, 6).join(', ')}`);
  }

  return parts.length ? parts.join(' - ') : null;
}

/**
 * The whole sentence. Never empty.
 *
 * `login` and `impersonate` read oddly with an object ("Signed in a user"), so they are phrased on
 * their own - they are about the actor, not about a record.
 */
export function describeAudit(
  action: string | null | undefined,
  entity: string | null | undefined,
  meta: AuditMeta,
): string {
  const act = String(action ?? '').trim();
  const verb = VERB[act] ?? (act ? `${act.charAt(0).toUpperCase()}${act.slice(1).replace(/_/g, ' ')}` : 'Changed');
  const clause = detailClause(meta);

  if (act === 'login' || act === 'impersonate') {
    return clause ? `${verb} - ${clause}` : verb;
  }

  const noun = humanEntity(entity);
  const subject = subjectOf(meta);
  const head = subject
    ? `${verb} ${noun} ${subject}`
    : `${verb} ${withArticle(noun)}`;
  return clause ? `${head} - ${clause}` : head;
}
