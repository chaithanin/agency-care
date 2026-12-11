/**
 * What happened on a deal, in words (owner, 2026-12-08: "fix the interface of this seller activity and
 * report ... smarter, easy to see clear data"). Pure: no Prisma client.
 *
 * The deal's history is its audit log, and a row there holds keys and ids: `first_follow_up`, a user's
 * id, "Edit". Here each row becomes a sentence a person would say. A row that does not know what it
 * changed says nothing worth a line of its own, so those are folded together (`foldBareEdits`) instead
 * of standing between the reports.
 */
import { shortWritten } from '../common/written-report';
import { deadlineState } from './hold-follow-up.rules';

export type ActivityType =
  /** Somebody wrote about the customer: a visit, a call, a note, a follow-up. */
  | 'report'
  /** The deal moved on the board, was made, sold or removed. */
  | 'stage'
  /** Details of the deal were changed, and the row knows which. */
  | 'change'
  /** Something added on the customer's record: a document, an appointment, a quotation. */
  | 'record'
  /** Edits that do not say what they changed. */
  | 'edits';

export interface ActivityEntry {
  id: string;
  type: ActivityType;
  title: string;
  /** What changed, a line each. */
  lines: string[];
  /** What was written, for a report. */
  text: string | null;
  at: Date;
  byId: string | null;
  byName: string | null;
  byPhoto: string | null;
  /** `edits`: the first of them, when there are several. */
  since?: Date;
  /**
   * The pictures themselves rather than their file names (owner, 2026-12-10, 59.jpg: "Photo:
   * Mr.Dylan-FL-...jpg"). `photos`: an office visit's public links. `photoRecordId`: a customer's
   * photo, which is private and fetched with the viewer's login (`/customer-leads/records/:id/photo`).
   */
  photos?: string[];
  photoRecordId?: string;
}

/** Ids turned into names. A lookup that finds nobody answers null, and the sentence does without. */
export interface Names {
  stage: (key: string) => string;
  user: (id: string) => string | null;
  agency: (id: string) => string | null;
  unit: (id: string) => string | null;
  lead: (id: string) => string | null;
  /** The title of a task this person may see; null when it is private to others. */
  task: (id: string) => string | null;
}

type Meta = Record<string, unknown>;
const obj = (v: unknown): Meta => (v && typeof v === 'object' && !Array.isArray(v) ? v as Meta : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** A stage nobody has in the list any more: 'first_follow_up' as 'First follow up'. */
export const plainKey = (key: string) => {
  const words = key.replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
};

const FIELD: Record<string, string> = {
  dealName: 'Deal name', customerPhone: 'Customer phone', quotaCategory: 'Quota category', reportStatus: 'Report status',
  status: 'Stage', objection: 'Objection', probability: 'Chance of closing', probabilityNote: 'Note on the chance of closing',
  saleId: 'Seller', closerId: 'Closer', agencyId: 'Agency', leadId: 'Customer', agencyStaffId: 'Agency salesperson',
  agentName: 'Agency salesperson', agentPhone: 'Agency salesperson contact', commissionPct: 'Commission', cashback: 'Cashback',
  cashBonus: 'Cash bonus', dealType: 'Deal type', rentMonthly: 'Rent per month', rentMonths: 'Months of rent',
  unitIds: 'Units', unitCount: 'Number of units', labels: 'Tags', interestedProjects: 'Interested projects',
  nextFollowUpAt: 'Next follow-up', holdNote: 'Why it is on hold', expireDate: 'Hold until',
};
export const fieldName = (key: string) => FIELD[key] ?? plainKey(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());

/** A stored date as people here read it: '8 December 2026, 14:30'. A plain day is not moved by a time zone. */
function dateText(v: unknown, withTime: boolean): string | null {
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: withTime ? 'Asia/Bangkok' : 'UTC' });
  return withTime ? `${day}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}` : day;
}

const MONEY = new Set(['cashback', 'cashBonus', 'rentMonthly']);
const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

/** One value as a person reads it; null when it is an id nobody can name. */
function shown(key: string, v: unknown, names: Names): string | null {
  if (key === 'saleId' || key === 'closerId') return names.user(String(v));
  if (key === 'agencyId') return names.agency(String(v));
  if (key === 'leadId') return names.lead(String(v));
  if (key === 'agencyStaffId') return null;
  if (key === 'status') return names.stage(String(v));
  if (key === 'reportStatus') return plainKey(String(v));
  if (key === 'unitIds') {
    const rooms = (Array.isArray(v) ? v : [v]).map((id) => names.unit(String(id)));
    return rooms.every(Boolean) ? rooms.join(', ') : null;
  }
  if (key === 'nextFollowUpAt') return dateText(v, true);
  if (key === 'expireDate') return dateText(v, false);
  if (key === 'commissionPct' || key === 'probability') return `${v}%`;
  if (MONEY.has(key) && Number.isFinite(Number(v))) return Number(v).toLocaleString('en-US');
  if (key === 'dealType') return plainKey(String(v));
  return shortWritten((Array.isArray(v) ? v.join(', ') : String(v)).trim(), 300);
}

/** "Objection changed from A to B", "Agency set to X", "Cash bonus cleared (was 5,000)". */
export function changeLine(key: string, before: unknown, after: unknown, names: Names): string {
  const name = fieldName(key);
  const was = empty(before) ? null : shown(key, before, names);
  const is = empty(after) ? null : shown(key, after, names);
  if (empty(after)) return was ? `${name} cleared (was ${was})` : `${name} cleared`;
  if (!is) return `${name} changed`;
  return was ? `${name} changed from ${was} to ${is}` : `${name} set to ${is}`;
}

const moved = (from: string | null, to: string, why: string, names: Names) =>
  `${from ? `Moved from ${names.stage(from)} to ${names.stage(to)}` : `Moved to ${names.stage(to)}`}${why ? `: ${why}` : ''}`;

export type Described = Pick<ActivityEntry, 'type' | 'title' | 'lines'>;

/** One row of the deal's audit log in words. Null: the same thing is in the history from its own record. */
export function describeDealEvent(action: string, metadata: unknown, names: Names): Described | null {
  const m = obj(metadata);
  const before = obj(m.before);
  const after = obj(m.after);
  const remark = str(m.remark);

  if (m.action === 'hold_follow_up') return null; // the follow-up itself, with its words
  if (m.action === 'send_to_booking') {
    return { type: 'change', title: m.ok === false ? `Sent to the booking system, which did not accept it${m.status ? ` (${m.status})` : ''}` : 'Sent to the booking system', lines: [] };
  }
  // The online 3-day follow-up (online-follow-up.rules.ts): when it started, and each report
  if (m.action === 'online_follow_up_plan') {
    const next = after.nextFollowUpAt !== undefined ? changeLine('nextFollowUpAt', before.nextFollowUpAt, after.nextFollowUpAt, names) : null;
    return { type: 'change', title: `Online 3-day follow-up started${str(m.start) ? ` (day 1: ${dateText(m.start, false)})` : ''}`, lines: next ? [next] : [] };
  }
  if (m.action === 'follow_up_report') {
    const next = changeLine('nextFollowUpAt', before.nextFollowUpAt, after.nextFollowUpAt, names);
    return { type: 'change', title: 'Follow-up report saved', lines: [...(str(m.line) ? [str(m.line)] : []), next] };
  }
  if (m.action === 'add_task') {
    const title = str(m.taskId) ? names.task(str(m.taskId)) : null;
    const many = Number(m.created);
    return { type: 'change', title: title ? `Added a task: ${title}` : many > 1 ? `Added ${many} tasks` : 'Added a task', lines: [] };
  }
  if (action === 'create') {
    const customer = str(after.leadName);
    const title = /repeat/i.test(remark) ? 'Deal opened again for a returning customer'
      : /converted from lead/i.test(remark) ? `Deal opened from the customer${customer ? ` ${customer}` : ''}`
        : 'Deal created';
    return { type: 'stage', title, lines: str(after.stage) ? [`Stage: ${names.stage(str(after.stage))}`] : [] };
  }
  if (action === 'delete') {
    const why = remark.replace(/^Deleted deal:?\s*/i, '');
    return { type: 'stage', title: `Card removed${why ? `: ${why}` : ''}`, lines: [] };
  }

  // Three shapes of one thing: a card dragged, the report status chosen on the form, a visit's report
  const from = str(before.stage) || str(before.status) || str(m.from) || null;
  const to = str(after.stage) || str(after.status) || str(m.to);
  const changes = (Array.isArray(m.changes) ? m.changes.map(String) : []).filter((k) => k !== 'stage');
  if (changes.includes('soldDeal')) {
    return { type: 'stage', title: remark || 'Converted to a sold deal', lines: from && to && from !== to ? [moved(from, to, '', names)] : [] };
  }
  const details = changes.filter((k) => k !== 'status' && !(to && k === 'reportStatus')).map((k) => changeLine(k, before[k], after[k], names));
  if (to && to !== from) {
    const why = str(after.lostReason) || (/\(reason: ([\s\S]*)\)$/.exec(remark)?.[1] ?? '').trim();
    return { type: 'stage', title: moved(from, to, why, names), lines: [...details, ...(str(m.note) ? [str(m.note)] : [])] };
  }
  if (details.length === 1) return { type: 'change', title: details[0], lines: str(m.reason) ? [`Reason: ${str(m.reason)}`] : [] };
  if (details.length) return { type: 'change', title: `Changed ${details.length} details`, lines: details };
  // an old row: what it says is all there is
  if (remark || str(m.note)) return { type: 'change', title: remarkInWords(remark || str(m.note), names), lines: [] };
  return { type: 'edits', title: 'Edited', lines: [] };
}

/** "Moved stage: first_follow_up → cancelled" from the rows that kept nothing else. */
export function remarkInWords(remark: string, names: Names): string {
  const m = /^Moved stage:\s*(\S+)\s*→\s*(\S+)(?:\s*\(reason: ([\s\S]*)\))?$/.exec(remark);
  return m ? moved(m[1], m[2], (m[3] ?? '').trim(), names) : remark;
}

/** Newest first; the edits that say nothing, one line for each run of them. */
export function foldBareEdits(entries: ActivityEntry[]): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  const runs = new Map<string, { n: number; names: Set<string> }>();
  for (const e of [...entries].sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))) {
    const last = out[out.length - 1];
    if (e.type !== 'edits' || last?.type !== 'edits') {
      out.push({ ...e });
      if (e.type === 'edits') runs.set(e.id, { n: 1, names: new Set([e.byName ?? '']) });
      continue;
    }
    const run = runs.get(last.id)!;
    run.n += 1;
    run.names.add(e.byName ?? '');
    last.since = e.at;
  }
  for (const e of out) {
    const run = runs.get(e.id);
    if (!run) continue;
    const people = [...run.names].filter(Boolean);
    e.title = run.n === 1 ? 'Edited the deal (the log does not say what)' : `${run.n} edits (the log does not say what)`;
    if (people.length > 1) { e.lines = [`By ${people.join(', ')}`]; e.byId = null; e.byName = null; e.byPhoto = null; }
  }
  return out;
}

// ── What sellers wrote ──────────────────────────────────────────────────────

const CHANNEL: Record<string, string> = { call: 'by call', line: 'by LINE', meeting: 'in a meeting', email: 'by email' };
export const followUpTitle = (f: { withWhom: string; channel?: string | null }) =>
  ['Follow-up with the', f.withWhom === 'agency' ? 'agency' : 'customer', CHANNEL[f.channel ?? ''] ?? ''].filter(Boolean).join(' ');

/** Labelled lines of the boxes that were filled in; null when none was. */
export function boxes(rows: [string, unknown][]): string | null {
  const lines = rows.flatMap(([label, v]) => { const t = Array.isArray(v) ? v.filter(Boolean).join(', ') : str(v); return t ? [label ? `${label}: ${t}` : t] : []; });
  return lines.length ? lines.join('\n') : null;
}

// ── Late ────────────────────────────────────────────────────────────────────

export interface DealLate { followUpDays: number | null; holdDays: number | null }

/**
 * How late the deal is, in Bangkok days; null when it is not. A follow-up is late from the moment it
 * was set for, as on the board, so one missed this morning is late by 0 days. A hold is late from the
 * day after its last day (hold-follow-up.rules.ts). A deal that is sold, won or lost waits for nobody.
 */
export function dealLate(
  d: { nextFollowUpAt?: Date | null; expireDate?: Date | null; soldAt?: Date | null; onHold: boolean; closed: boolean },
  now: Date,
): DealLate {
  if (d.closed || d.soldAt) return { followUpDays: null, holdDays: null };
  const bangkok = (x: Date) => x.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
  const today = bangkok(now);
  const hold = deadlineState(d.onHold && d.expireDate ? d.expireDate.toISOString().slice(0, 10) : null, today);
  return {
    followUpDays: d.nextFollowUpAt && d.nextFollowUpAt < now ? -(deadlineState(bangkok(d.nextFollowUpAt), today).days ?? 0) || 0 : null,
    holdDays: hold.state === 'overdue' ? -hold.days! : null,
  };
}
