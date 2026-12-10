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

  // How it was done, when the writer named a step rather than a field: "contacted by call".
  const how = str(m.action);
  if (how) {
    const method = str(m.method);
    parts.push(`${how.replace(/_/g, ' ')}${method ? ` by ${method.replace(/_/g, ' ')}` : ''}`);
  }

  const changes = list(m.changes);
  // True when the one changed field is shown with its before and after - the remark below would only
  // say the same thing again ("stage: open to booking" and then "Moved stage: open → booking").
  let explained = false;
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
        explained = true;
      } else {
        parts.push(`changed ${f}`);
      }
    } else {
      parts.push(`changed ${changes.join(', ')}`);
    }
  }

  // Who looks after a customer now (a reassignment): `sales` and `closer` are already written as
  // "Anna → Ben" with the names, so they are shown as they are.
  const sales = str(m.sales);
  if (sales) parts.push(`Sales: ${sales}`);
  const closer = str(m.closer);
  if (closer) parts.push(`Closer: ${closer}`);

  const reason = str(m.reason);
  if (reason) parts.push(`reason: ${reason}`);

  const channel = str(m.channel);
  if (channel) parts.push(`via ${channel}`);

  const via = str(m.via);
  if (via) parts.push(`via ${via.replace(/_/g, ' ')}`);

  const note = str(m.note);
  if (note && note !== reason) parts.push(note);

  // The writer's own words for what happened (owner, 2026-12-08: rows read "details: remark", the
  // name of the key, while the words were right there). A remark that only repeats the verb and the
  // record ("Created new deal") says nothing the sentence has not, and is left out.
  const remark = remarkText(m.remark);
  if (remark && !explained && remark !== reason && remark !== note) parts.push(remark);

  if (!parts.length) {
    // Nothing structured, but something is there - name the keys rather than dumping the JSON.
    const keys = Object.keys(m).filter((k) => !['before', 'after', 'remark', 'action', 'sales', 'closer'].includes(k));
    if (keys.length) parts.push(`details: ${keys.slice(0, 6).join(', ')}`);
  }

  return parts.length ? parts.join(' - ') : null;
}

/**
 * A remark without the words the sentence already says: "Created new deal" is nothing, "Deleted
 * deal: wrong customer" is "wrong customer", "Converted from lead" stays as it is.
 */
export function remarkText(v: unknown): string | null {
  const r = str(v);
  if (!r) return null;
  const rest = r.replace(/^(created|updated|deleted|added|removed)(\s+(a|an|new|the))*\s+[\w-]+\s*(?:[:\-–—]\s*|$)/i, '').trim();
  return rest || null;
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
  known?: AuditKnown | null,
): string {
  const act = String(action ?? '').trim();
  const verb = VERB[act] ?? (act ? `${act.charAt(0).toUpperCase()}${act.slice(1).replace(/_/g, ' ')}` : 'Changed');

  if (act === 'login' || act === 'impersonate') {
    const clause = detailClause(meta);
    return clause ? `${verb} - ${clause}` : verb;
  }

  const ent = String(entity ?? '').trim();
  const m = meta && typeof meta === 'object' ? (meta as Record<string, unknown>) : null;
  const special = describeDealStep(ent, m, known) ?? describeCustomerWork(act, ent, m, known);
  if (special) return special;

  const clause = detailClause(meta);
  const noun = humanEntity(entity);
  // A deal is named by what the board shows - its number and its customer, as they are now - which
  // the row itself carries only on its creation, and then without the customer.
  const subject = ent === 'deal' ? (str(known?.subject) ?? subjectOf(meta)) : (subjectOf(meta) ?? str(known?.subject));
  const head = subject
    ? `${verb} ${noun} ${subject}`
    : `${verb} ${withArticle(noun)}`;
  return clause ? `${head} - ${clause}` : head;
}

/**
 * What the reader of a row knows that the row does not say: the record's name as it is now (looked
 * up by the endpoint), and for a customer record its kind. Optional - without it the sentence is
 * built from the metadata alone, as it always was.
 */
export interface AuditKnown {
  subject?: string | null;
  kind?: string | null;
}

/**
 * The steps on a deal that are logged as an "update" with an `action` saying which step it was.
 *
 * "add task" is the one the owner saw (2026-12-08): its row carries the TASK's title, which the
 * generic sentence took for the deal's name - "Updated deal Follow up: Mr. Dylan". The deal is named
 * here from what is known about it, and the task's title is what was added.
 */
function describeDealStep(entity: string, m: Record<string, unknown> | null, known?: AuditKnown | null): string | null {
  if (entity !== 'deal' || !m) return null;
  const step = str(m.action);
  if (!step) return null;
  const subj = str(known?.subject) ?? str(m.bookingNo);
  const deal = subj ? `deal ${subj}` : 'a deal';
  if (step === 'add_task') {
    const title = str(m.title);
    const many = typeof m.created === 'number' ? m.created : null;
    return `Added a task to ${deal}${title ? ` - ${title}` : many != null ? ` - ${many} repeating task${many === 1 ? '' : 's'}` : ''}`;
  }
  if (step === 'send_to_booking') {
    // the deal timeline's words for it (deals/deal-activity.rules.ts)
    return `Sent ${deal} to the booking system${m.ok === false ? ` - not accepted${str(m.status) ? ` (${str(m.status)})` : ''}` : ''}`;
  }
  if (step === 'hold_follow_up') {
    const withWhom = str(m.withWhom);
    const channel = str(m.channel);
    const how = [withWhom ? `with ${withWhom.replace(/_/g, ' ')}` : null, channel ? `via ${channel.replace(/_/g, ' ')}` : null].filter(Boolean).join(' ');
    return `Followed up the hold on ${deal}${how ? ` - ${how}` : ''}`;
  }
  if (step === 'hold') {
    // the step is the sentence's head; the clause is what changed on the hold
    const rest = { ...m };
    delete rest.action;
    const clause = detailClause(rest);
    return `Updated the hold on ${deal}${clause ? ` - ${clause}` : ''}`;
  }
  return null;
}

const RECORD_VERB: Record<string, string> = { create: 'Added', update: 'Edited', delete: 'Deleted' };

/**
 * The online team's work on a customer, in the words of that work: "Added a photo for Mr. Dylan",
 * "Changed who looks after Mr. Pavel - Sales: Anna → Ben". The generic sentence said "Created a
 * customer record" for every note and photo, and "Assigned customer lead ... - details: sales".
 */
function describeCustomerWork(act: string, entity: string, m: Record<string, unknown> | null, known?: AuditKnown | null): string | null {
  if (entity === 'customer_record') {
    const snap = (k: 'after' | 'before') => (m?.[k] && typeof m[k] === 'object' ? (m[k] as Record<string, unknown>) : {});
    const kind = str(known?.kind) ?? str(snap('after').kind) ?? str(snap('before').kind);
    // the kind as stored (photo, conversation, contact log, file ... - schema.prisma CustomerRecord.kind)
    const noun = kind ? kind.replace(/_/g, ' ') : 'customer record';
    const who = str(known?.subject);
    return `${RECORD_VERB[act] ?? VERB[act] ?? 'Changed'} ${withArticle(noun)}${who ? ` for ${who}` : ''}`;
  }
  if (entity === 'customer_lead' && act === 'assign') {
    const who = subjectOf(m) ?? str(known?.subject);
    const clause = detailClause(m);
    return `Changed who looks after ${who ?? 'a customer'}${clause ? ` - ${clause}` : ''}`;
  }
  return null;
}
