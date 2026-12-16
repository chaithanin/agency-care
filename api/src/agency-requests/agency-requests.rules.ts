/**
 * Agency Requests and Agency Approvals as one list (owner, 2026-12-10) - the pure rules.
 *
 * The owner, looking at Agency → Agency Requests: show who made each request and who has to answer
 * it, with their faces; how long it has been waiting; how urgent it is; let the search find closed
 * requests and what happened on them; and put Agency Approvals in the same place, "the same
 * concept: put together the activities, records and options".
 *
 * Five kinds of record are one list here. Each keeps its own table, its own page and its own
 * buttons; this file only says, in one way for all five, the things the owner asked to see:
 *
 *   approval      an agency put forward for management sign-off      (Agency.approvalStatus)
 *   team          a request sent to staff, one task per person         (task/agency-team-request.rules.ts)
 *   advertising   advertising support, a chain of four reviews         (advertising/)
 *   materials     marketing materials, one approval then a delivery    (material-request/)
 *   support       general request support, a help request              (help-request/, category general_support)
 *
 * ── Age ──────────────────────────────────────────────────────────────────────
 *
 * From the moment somebody was asked - the last time it was sent for approval, where the record
 * says so (an agency, a material request, an advertising request), otherwise when it was made - to
 * now, or to when it was closed. "3d 4h". It is OLD once it has waited longer than its kind is
 * expected to take (ANSWER_HOURS), and VERY OLD at twice that; the page highlights both. A draft
 * nobody has been sent is not waiting on anybody, so its age is never highlighted.
 *
 * ── Urgency (no new field: worked out from what each record already holds) ──
 *
 * Only an open request has one. Three things are read, and the highest wins:
 *
 *   1. Stated    the priority the requester chose, where the kind has one (team and support
 *                requests): urgent, high, normal (or medium), low.
 *   2. Due       a date it is needed by - a material request's needed-by date, an advertising
 *                campaign's start (its end once running), a team request's due date, a support
 *                request's answer-by time: past it → urgent; within 2 days → high.
 *   3. Waiting   its age against its kind's answer time: older than it → high; twice → urgent.
 *
 * With none of them it is normal. The reason is sent with it (`urgencyWhy`), so the page can say
 * why a row is red instead of leaving the reader to guess.
 *
 * ── Who may see a row ────────────────────────────────────────────────────────
 *
 * The rule of the branch (common/customer-sight.ts): a manager sees every request. Anybody else
 * sees the requests about an agency in their sight, and the ones they made or must answer. "Must
 * answer" is a named person, or a group they belong to (a role, a team, the people who hand stock
 * out) - `answerKeys`, matched against the viewer's own keys.
 */

export const REQUEST_KINDS = ['approval', 'team', 'advertising', 'materials', 'support'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const isRequestKind = (v: unknown): v is RequestKind => (REQUEST_KINDS as readonly unknown[]).includes(v);

export const KIND_LABEL: Record<RequestKind, string> = {
  approval: 'Agency approval',
  team: 'Team request',
  advertising: 'Advertising',
  materials: 'Materials',
  support: 'General support',
};

/** Open, closed, or both. Anything else means open: the page opens on what is still waiting. */
export type StatusFilter = 'open' | 'closed' | 'all';
export const parseStatus = (v: unknown): StatusFilter => (v === 'closed' || v === 'all' ? v : 'open');

/** The stages after which nobody is expected to do anything more. Everything else is open. */
export const CLOSED_STAGES: Record<RequestKind, readonly string[]> = {
  approval: ['approved'],
  team: ['done', 'cancelled'],
  advertising: ['completed', 'rejected'],
  materials: ['delivered', 'rejected', 'cancelled'],
  support: ['completed', 'cancelled', 'rejected'],
};

/** The approval statuses that are an approval at all. `active` - the default - is an agency nobody put forward. */
export const APPROVAL_STAGES = ['pending_approval', 'draft', 'approved'] as const;

export const isOpenStage = (kind: RequestKind, stage: string) => !CLOSED_STAGES[kind].includes(stage);

/** Does a stage pass the Open / Closed / All filter? */
export const stageMatches = (kind: RequestKind, stage: string, status: StatusFilter) =>
  status === 'all' || (status === 'open') === isOpenStage(kind, stage);

/**
 * How long each kind is expected to wait for an answer, in hours, before it counts as old.
 *
 *   support    1 day   - a help request's own answer times run from 30 minutes to a day
 *   approval   2 days  - the seller cannot start onboarding until somebody decides
 *   team       2 days  - one person's task
 *   materials  2 days  - one approval, then packing
 *   advertising 3 days - four reviews in a row
 */
export const ANSWER_HOURS: Record<RequestKind, number> = { support: 24, approval: 48, team: 48, materials: 48, advertising: 72 };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A date this close counts as due now. */
export const DUE_SOON_MS = 2 * DAY;

export interface PersonRef {
  name: string;
  /** A login (User) id, where the record keeps one. */
  userId?: string | null;
  /** A staff (Employee) id, where the record keeps one. */
  employeeId?: string | null;
}

/** Who must answer: named people, or a group nobody in particular holds ("Management"). */
export interface Answer {
  people: PersonRef[];
  group: string | null;
}

export const NOT_SENT = 'Not sent yet';

/** One request as the loaders build it, before age and urgency are worked out. */
export interface RequestRecord {
  kind: RequestKind;
  id: string;
  requestNo: string;
  agencyId: string | null;
  agencyName: string;
  agencyCode: string;
  what: string;
  stage: string;
  stageLabel: string;
  /** Has anybody been asked yet? A draft has not. */
  asked: boolean;
  askedBy: PersonRef | null;
  answer: Answer;
  /** The groups that must answer, for the access rule: `managers`, `fulfilment`, `role:x`, `team:x`. */
  answerKeys: string[];
  createdAt: Date;
  /** When somebody was last asked: the age counts from here. */
  openedAt: Date;
  closedAt: Date | null;
  priority: string | null;
  dueAt: Date | null;
  /** What the date is: "Needed by", "Campaign starts". */
  dueWhat: string | null;
  fileCount: number;
  /** Where the request is worked on, and whether this viewer may open it there. */
  path: string;
  canOpen: boolean;
  /** More words the search reads: notes on the trail, a reason, a description. */
  searchText: string;
  /** The records whose history belongs to this request: itself, or a team request's tasks. */
  historyIds: string[];
  // ── 2026-12-15 (owner: "more categories ... custom types; details; the contact person and phone") ──
  /** A General Request Support request's type, as a manager named it (agency-request-types.rules.ts). */
  typeId?: string | null;
  typeName?: string | null;
  /** What the requester wrote about it: a description, a purpose, an objective. */
  details?: string | null;
  /** Who to contact about it - kept on the request, or the agency's own (`withAgencyContact`). */
  contactName?: string | null;
  contactPhone?: string | null;
  contactFrom?: 'request' | 'agency' | null;
}

export type Urgency = 'urgent' | 'high' | 'normal' | 'low';
export type AgeLevel = 'fresh' | 'old' | 'very_old' | 'closed';

const URGENCY_RANK: Record<Urgency, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

/** The row the page gets. */
export interface RequestRow extends Omit<RequestRecord, 'answerKeys' | 'searchText' | 'historyIds'> {
  key: string;
  open: boolean;
  ageMs: number;
  ageText: string;
  ageLevel: AgeLevel;
  urgency: Urgency | null;
  urgencyWhy: string;
  /** Found by the search in its history rather than in its own fields. */
  historyMatch?: boolean;
}

// ─── age ───────────────────────────────────────────────────────────────────────

/** "3d 4h", "5h 20m", "12m". Never negative, never empty. */
export function ageText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return total > 0 ? `${m}m` : 'just now';
}

/** How long it has waited: until now, or until it was closed. */
export function ageMs(r: Pick<RequestRecord, 'openedAt' | 'closedAt' | 'kind' | 'stage'>, now: Date): number {
  const end = !isOpenStage(r.kind, r.stage) && r.closedAt ? r.closedAt : now;
  return Math.max(0, end.getTime() - r.openedAt.getTime());
}

/** Old once past its kind's answer time, very old at twice. A closed one, or one nobody was asked, is never highlighted. */
export function ageLevel(r: Pick<RequestRecord, 'kind' | 'stage' | 'asked'>, ms: number): AgeLevel {
  if (!isOpenStage(r.kind, r.stage)) return 'closed';
  if (!r.asked) return 'fresh';
  const limit = ANSWER_HOURS[r.kind] * HOUR;
  if (ms >= 2 * limit) return 'very_old';
  return ms >= limit ? 'old' : 'fresh';
}

const hoursText = (h: number) => (h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} hours`);

// ─── urgency ─────────────────────────────────────────────────────────────────

/** A stated priority in the shared words. Task priorities say `medium` and `follow_up`; both are normal. */
export function normalPriority(p: string | null | undefined): Urgency | null {
  const v = String(p ?? '').trim().toLowerCase();
  if (v === 'urgent' || v === 'critical') return 'urgent';
  if (v === 'high') return 'high';
  if (v === 'normal' || v === 'medium' || v === 'follow_up') return 'normal';
  if (v === 'low') return 'low';
  return null;
}

const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** How urgent an open request is, and why. See the rule at the top of this file. */
export function urgencyOf(
  r: Pick<RequestRecord, 'kind' | 'stage' | 'asked' | 'priority' | 'dueAt' | 'dueWhat' | 'openedAt' | 'closedAt'>,
  now: Date,
): { level: Urgency | null; why: string } {
  if (!isOpenStage(r.kind, r.stage)) return { level: null, why: 'Closed' };
  const found: { level: Urgency; why: string }[] = [];

  const stated = normalPriority(r.priority);
  if (stated) found.push({ level: stated, why: `${stated[0].toUpperCase()}${stated.slice(1)} priority, as the requester set it` });

  if (r.dueAt) {
    const left = r.dueAt.getTime() - now.getTime();
    const what = r.dueWhat || 'Due';
    if (left < 0) found.push({ level: 'urgent', why: `Past its date: ${what.toLowerCase()} ${dayText(r.dueAt)}` });
    else if (left <= DUE_SOON_MS) found.push({ level: 'high', why: `${what} ${dayText(r.dueAt)}, within 2 days` });
  }

  if (r.asked) {
    const ms = ageMs(r, now);
    const limit = ANSWER_HOURS[r.kind];
    const noun = KIND_LABEL[r.kind].toLowerCase();
    if (ms >= 2 * limit * HOUR) {
      found.push({ level: 'urgent', why: `Waiting ${ageText(ms)}, more than twice the ${hoursText(limit)} a ${noun} should take` });
    } else if (ms >= limit * HOUR) {
      found.push({ level: 'high', why: `Waiting ${ageText(ms)}; a ${noun} should be answered within ${hoursText(limit)}` });
    }
  }

  if (!found.length) return { level: 'normal', why: 'No priority or date given, and within its answer time' };
  // the highest wins; between equals, the first named (stated, then due, then waiting)
  return found.reduce((best, x) => (URGENCY_RANK[x.level] > URGENCY_RANK[best.level] ? x : best));
}

// ─── who may see it ───────────────────────────────────────────────────────────

export interface Viewer {
  /** A manager: every request. */
  all: boolean;
  /** The agencies in their sight (customer-sight.ts). */
  agencyIds: ReadonlySet<string>;
  userId: string;
  employeeId: string | null;
  /** The groups they belong to, in the form of `answerKeys`. */
  keys: readonly string[];
}

export function isMe(p: PersonRef | null | undefined, v: Pick<Viewer, 'userId' | 'employeeId'>): boolean {
  if (!p) return false;
  if (p.userId && p.userId === v.userId) return true;
  return !!p.employeeId && !!v.employeeId && p.employeeId === v.employeeId;
}

/**
 * May this person see this request in the list? A manager, always. Anybody else: it is about an
 * agency in their sight, or they made it, or they must answer it (by name, or as one of a group).
 */
export function inSight(r: Pick<RequestRecord, 'agencyId' | 'askedBy' | 'answer' | 'answerKeys'>, v: Viewer): boolean {
  if (v.all) return true;
  if (r.agencyId && v.agencyIds.has(r.agencyId)) return true;
  if (isMe(r.askedBy, v)) return true;
  if (r.answer.people.some((p) => isMe(p, v))) return true;
  return r.answerKeys.some((k) => v.keys.includes(k));
}

// ─── who to contact (2026-12-15) ─────────────────────────────────────────────

/**
 * The contact a row shows. The one kept on the request comes first - the requester chose it for
 * this request. A request without one shows the agency's own contact (`agencyContact`, from
 * agency-request-types.rules.ts `agencyContactDefault`), but only to somebody who may see that
 * agency: a person who sees a request because they must answer it does not get the agency's phone
 * book with it. Never widens what a row is shown to; only fills a row already shown.
 */
export function withAgencyContact<T extends Pick<RequestRecord, 'agencyId' | 'contactName' | 'contactPhone' | 'contactFrom'>>(
  r: T,
  agencyContact: { name: string | null; phone: string | null } | null | undefined,
  v: Pick<Viewer, 'all' | 'agencyIds'>,
): T {
  if (r.contactName || r.contactPhone) return { ...r, contactFrom: 'request' };
  const maySeeAgency = !!r.agencyId && (v.all || v.agencyIds.has(r.agencyId));
  if (!maySeeAgency || !agencyContact || (!agencyContact.name && !agencyContact.phone)) return { ...r, contactFrom: null };
  return { ...r, contactName: agencyContact.name, contactPhone: agencyContact.phone, contactFrom: 'agency' };
}

// ─── search ──────────────────────────────────────────────────────────────────

/** Every word of the search appears somewhere in the request's own fields. */
export function matchesQuery(r: RequestRecord, q: string | null | undefined): boolean {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [
    r.requestNo, r.agencyName, r.agencyCode, r.what, r.stageLabel, r.stage, KIND_LABEL[r.kind],
    r.askedBy?.name, ...r.answer.people.map((p) => p.name), r.answer.group, r.priority, r.searchText,
    r.typeName, r.details, r.contactName, r.contactPhone,
  ].filter(Boolean).join('\n').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The search as a LIKE pattern: its own `%`, `_` and `\` are matched as themselves. */
export function likePattern(q: string): string {
  return `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** At most this many characters of search are sent to the database. */
export const MAX_QUERY = 100;

// ─── the row ─────────────────────────────────────────────────────────────────

export const rowKey = (kind: RequestKind, id: string) => `${kind}:${id}`;

/** A record as the page gets it: age and urgency worked out, the access fields left behind. */
export function toRow(r: RequestRecord, now: Date, historyMatch = false): RequestRow {
  const { answerKeys: _keys, searchText: _text, historyIds: _ids, ...rest } = r;
  const ms = ageMs(r, now);
  const u = urgencyOf(r, now);
  return {
    ...rest,
    key: rowKey(r.kind, r.id),
    open: isOpenStage(r.kind, r.stage),
    ageMs: ms,
    ageText: ageText(ms),
    ageLevel: ageLevel(r, ms),
    urgency: u.level,
    urgencyWhy: u.why,
    ...(historyMatch ? { historyMatch: true } : {}),
  };
}

/**
 * Open before closed. Open ones most urgent first, then longest waiting; closed ones most recently
 * closed first. Ties by key, so the order does not shuffle between loads.
 */
export function compareRows(a: RequestRow, b: RequestRow): number {
  if (a.open !== b.open) return a.open ? -1 : 1;
  if (a.open) {
    const u = URGENCY_RANK[b.urgency ?? 'normal'] - URGENCY_RANK[a.urgency ?? 'normal'];
    if (u) return u;
    if (a.ageMs !== b.ageMs) return b.ageMs - a.ageMs;
  } else {
    const at = (r: RequestRow) => (r.closedAt ?? r.createdAt).getTime();
    if (at(a) !== at(b)) return at(b) - at(a);
  }
  return a.key.localeCompare(b.key);
}

/** In a date range on when it was made (Bangkok days, already turned into instants by the caller). */
export const inRange = (at: Date, range: { gte?: Date; lt?: Date } | undefined) =>
  !range || ((!range.gte || at >= range.gte) && (!range.lt || at < range.lt));

// ─── the activity record ─────────────────────────────────────────────────────

export interface ActivityEntry {
  /** Null for a step an old record kept without a time. */
  at: Date | null;
  actor: PersonRef | null;
  text: string;
  /** `record`: the request's own trail; `log`: the shared audit log; `comment`: a note written on it. */
  source: 'record' | 'log' | 'comment';
}

/** Two writes of one step land within this of each other. */
const SAME_STEP_MS = 10_000;

const sameActor = (a: PersonRef | null, b: PersonRef | null) =>
  !!a && !!b && ((!!a.userId && a.userId === b.userId) || (!!a.employeeId && a.employeeId === b.employeeId) || (!a.userId && !b.userId && a.name === b.name));

/**
 * One timeline from the request's own trail, the audit log and the notes on it, oldest first.
 *
 * Most steps are written twice - once on the request's trail, once in the audit log - and a team
 * request's step once per person's task. So: an audit line is dropped when the trail has a step by
 * the same person within seconds of it, and a line is dropped when the same person wrote the same
 * words within seconds before it. Steps an old record kept without a time stay in their order at
 * the end.
 */
export function mergeActivity(record: ActivityEntry[], log: ActivityEntry[], comments: ActivityEntry[] = []): ActivityEntry[] {
  const near = (a: Date | null, b: Date | null) => !!a && !!b && Math.abs(a.getTime() - b.getTime()) <= SAME_STEP_MS;
  const keptLog = log.filter((l) => !record.some((r) => sameActor(r.actor, l.actor) && near(r.at, l.at)));
  const timed = [...record, ...keptLog, ...comments].filter((e) => e.at)
    .sort((a, b) => a.at!.getTime() - b.at!.getTime());
  const out: ActivityEntry[] = [];
  for (const e of timed) {
    if (out.some((o) => o.text === e.text && sameActor(o.actor, e.actor) && near(o.at, e.at))) continue;
    out.push(e);
  }
  return [...out, ...record.filter((e) => !e.at)];
}

const AD_STAGE_WORDS: Record<string, string> = {
  marketing: 'Marketing Manager review', agency_support: 'Agency Support review', cmo: 'CMO approval', ceo: 'CEO final approval',
};

/** A step on an advertising request's own trail (`approvals`), in words. */
export function adStepText(e: { stage?: string | null; action?: string | null; note?: string | null }): string {
  const stage = AD_STAGE_WORDS[e.stage ?? ''] ?? String(e.stage ?? '').replace(/_/g, ' ');
  const note = e.note?.trim() ? `: ${e.note.trim()}` : '';
  switch (e.action) {
    case 'submitted': return `Sent the request for approval${note}`;
    case 'approved': return `Approved the ${stage}${note}`;
    case 'rejected': return `Rejected it at ${stage}${note}`;
    case 'running': return `Marked the campaign running${note}`;
    case 'completed': return `Marked the campaign completed${note}`;
    default: return `${String(e.action ?? 'Changed it').replace(/_/g, ' ')}${note}`;
  }
}

/** A step on a material request's own trail, in words. */
export function materialStepText(e: { action?: string | null; note?: string | null }): string {
  const note = e.note?.trim() ? `: ${e.note.trim()}` : '';
  switch (e.action) {
    case 'submit': return `Sent the request for approval${note}`;
    case 'approve': return `Approved it${note}`;
    case 'reject': return `Did not approve it${note}`;
    case 'deliver': return `Delivered the materials${note}`;
    case 'cancel': return `Cancelled it${note}`;
    default: return `${String(e.action ?? 'Changed it')}${note}`;
  }
}

/** An agency's approval step, read from its audit row. Null when the row is about something else. */
export function approvalStepText(action: string, meta: unknown): string | null {
  const m = (meta && typeof meta === 'object' ? meta : {}) as { changes?: unknown; reason?: unknown };
  const changes = Array.isArray(m.changes) ? m.changes.map(String) : [];
  const reason = typeof m.reason === 'string' && m.reason.trim() ? `: ${m.reason.trim()}` : '';
  const to = (s: string) => changes.some((c) => c.startsWith('approvalStatus') && c.trim().endsWith(`→ ${s}`));
  if (action === 'approve' || to('approved')) return 'Approved the agency; onboarding started';
  if (to('pending_approval')) return 'Sent the agency for approval';
  if (to('draft')) return `Sent it back to the seller${reason}`;
  if (action === 'create') return 'Added the agency';
  return null;
}

/** The approval steps of one agency, from its audit rows (oldest first): who sent it, who decided, when. */
export function approvalSteps(rows: { action: string; userId: string | null; createdAt: Date; metadata: unknown }[]) {
  let submitted: { at: Date; userId: string | null } | null = null;
  let sentBack: { at: Date; userId: string | null; reason: string | null } | null = null;
  let approved: { at: Date; userId: string | null } | null = null;
  for (const r of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const text = approvalStepText(r.action, r.metadata);
    if (text?.startsWith('Sent the agency')) submitted = { at: r.createdAt, userId: r.userId };
    else if (text?.startsWith('Sent it back')) {
      const reason = (r.metadata as { reason?: unknown } | null)?.reason;
      sentBack = { at: r.createdAt, userId: r.userId, reason: typeof reason === 'string' ? reason : null };
    } else if (text?.startsWith('Approved')) approved = { at: r.createdAt, userId: r.userId };
  }
  return { submitted, sentBack, approved };
}
