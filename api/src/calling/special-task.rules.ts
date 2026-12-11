/**
 * Special tasks (owner's spec, 2026-12-06: "Special Task - Grand Opening LOVE IT SHOWROOM").
 *
 * A special task is a call campaign (call_campaigns) with a LIST of customers to call, each assigned
 * to a salesperson (call_campaign_targets). Every call attempt is a call_history row in the campaign
 * that says which listed customer it was for, how the call went (the call status) and what the
 * customer answered (the invitation result, call-campaign.rules.ts). Several attempts per customer
 * are normal and all are kept.
 *
 * Everything that decides a figure lives here, so the dashboard, the per-salesperson report, the
 * customer list and the Excel file cannot count differently. This module imports nothing but the
 * other rules file, so a test can load it.
 *
 * ## The counting rules
 *
 *   - A CUSTOMER is counted once however many times they are called. An attempt belongs to the
 *     listed customer it names; an attempt that names none (a call from the phone tagged afterwards)
 *     belongs to the listed customer with the same CRM customer, agency or phone number; failing
 *     that it is a customer of its own, keyed the same way (`customerKey`).
 *   - CONTACTED: the customer has at least one attempt.
 *   - SUCCESSFUL CONTACT: at least one attempt where somebody answered - status Called or Call Back.
 *   - The RESULT of a customer is the newest attempt that recorded one, so a later "no answer"
 *     does not wipe out an earlier "Interested".
 *   - PENDING FOLLOW-UP: contacted, with no result yet or Pending, and the number is not known to be
 *     invalid. Confirmed, Interested and Declined are counted under their own names.
 *   - COMPLETION: listed customers with a successful contact, out of the listed customers.
 *   - PEOPLE COMING: the newest headcount recorded for the customer, counted only while their
 *     result is Confirmed (an Interested customer's headcount is shown apart, as possible guests).
 *     A reminder call that confirms again without repeating the number keeps the earlier number; a
 *     Declined or Pending answer in between drops it.
 */
import { readResponse, takesGuestCount, type CampaignResponse } from './call-campaign.rules';

export const CALL_STATUSES = [
  { key: 'called', label: 'Called' },
  { key: 'no_answer', label: 'No Answer' },
  { key: 'busy', label: 'Busy' },
  { key: 'invalid_number', label: 'Invalid Number' },
  { key: 'call_back', label: 'Call Back' },
] as const;

export type CallStatus = (typeof CALL_STATUSES)[number]['key'];

const STATUS_KEYS: readonly string[] = CALL_STATUSES.map((s) => s.key);

/** Statuses that mean somebody answered. */
export const ANSWERED: readonly CallStatus[] = ['called', 'call_back'];

/** A call status the caller sent, or null. */
export function readCallStatus(v: unknown): CallStatus | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return STATUS_KEYS.includes(s) ? (s as CallStatus) : null;
}

/**
 * How an attempt went. A recorded status wins. A call that came from the phone and was tagged
 * afterwards has none, so the phone's own status speaks for it (completed = Called, missed = No
 * Answer); and an older row whose answer was "call back" was a Call Back.
 */
export function attemptStatus(c: { campaignCallStatus?: string | null; campaignResponse?: string | null; status?: string | null }): CallStatus | null {
  const own = readCallStatus(c.campaignCallStatus);
  if (own) return own;
  if (c.campaignResponse === 'call_back') return 'call_back';
  if (c.status === 'completed') return 'called';
  if (c.status === 'missed') return 'no_answer';
  return null;
}

/**
 * The telephone status a hand-recorded attempt is filed under on the Call Log, so the log's own
 * figures (answered / missed) agree with the special task.
 */
export function phoneStatusFor(status: CallStatus): 'completed' | 'missed' | 'failed' {
  if (status === 'called' || status === 'call_back') return 'completed';
  if (status === 'invalid_number') return 'failed';
  return 'missed';
}

/** Last 9 digits of a phone number, or null when there are too few to mean a number. */
export function phoneKey(v: string | null | undefined): string | null {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-9) : null;
}

export interface TaskTarget {
  id: string;
  customerLeadId: string | null;
  agencyId: string | null;
  name: string;
  phone: string | null;
  assignedEmployeeId: string | null;
}

export interface TaskCall {
  id: string;
  employeeId: string | null;
  campaignTargetId: string | null;
  /** The call's own lead / agency, else the one the number matched. */
  leadId: string | null;
  agencyId: string | null;
  direction: string;
  fromNumber: string | null;
  toNumber: string | null;
  contactName: string | null;
  status: string;
  campaignCallStatus: string | null;
  campaignResponse: string | null;
  /** How many people are coming, told with a Confirmed or Interested answer (call-campaign.rules.ts). */
  guestCount?: number | null;
  /** When the call was made (startedAt, else createdAt), ISO or Date. */
  at: string | Date;
}

export interface TargetIndex {
  byId: Map<string, TaskTarget>;
  byLead: Map<string, TaskTarget>;
  byAgency: Map<string, TaskTarget>;
  byPhone: Map<string, TaskTarget>;
}

export function indexTargets(targets: TaskTarget[]): TargetIndex {
  const ix: TargetIndex = { byId: new Map(), byLead: new Map(), byAgency: new Map(), byPhone: new Map() };
  const ambiguousAgency = new Set<string>();
  for (const t of targets) {
    ix.byId.set(t.id, t);
    if (t.customerLeadId && !ix.byLead.has(t.customerLeadId)) ix.byLead.set(t.customerLeadId, t);
    // Two listed people at one agency: a call to the agency cannot say which, so it names neither.
    if (t.agencyId && !t.customerLeadId) {
      if (ix.byAgency.has(t.agencyId)) ambiguousAgency.add(t.agencyId);
      else ix.byAgency.set(t.agencyId, t);
    }
    const k = phoneKey(t.phone);
    if (k && !ix.byPhone.has(k)) ix.byPhone.set(k, t);
  }
  for (const a of ambiguousAgency) ix.byAgency.delete(a);
  return ix;
}

/** The number on the other end of a call. */
export function otherNumber(c: Pick<TaskCall, 'direction' | 'fromNumber' | 'toNumber'>): string | null {
  return (c.direction === 'inbound' ? c.fromNumber : c.toNumber) ?? null;
}

/** Which customer an attempt was for, as one key - `t:<target id>` for a listed customer. */
export function customerKey(c: TaskCall, ix: TargetIndex): string {
  if (c.campaignTargetId && ix.byId.has(c.campaignTargetId)) return `t:${c.campaignTargetId}`;
  if (c.leadId && ix.byLead.has(c.leadId)) return `t:${ix.byLead.get(c.leadId)!.id}`;
  const num = phoneKey(otherNumber(c));
  if (num && ix.byPhone.has(num)) return `t:${ix.byPhone.get(num)!.id}`;
  if (c.agencyId && ix.byAgency.has(c.agencyId)) return `t:${ix.byAgency.get(c.agencyId)!.id}`;
  if (c.leadId) return `lead:${c.leadId}`;
  if (c.agencyId) return `agency:${c.agencyId}`;
  if (num) return `number:${num}`;
  const name = (c.contactName ?? '').trim().toLowerCase();
  return name ? `name:${name}` : `call:${c.id}`;
}

/** One customer, from their attempts (newest first). */
export interface CustomerState {
  attempts: number;
  firstAt: string | null;
  lastAt: string | null;
  lastStatus: CallStatus | null;
  result: CampaignResponse | null;
  answered: boolean;
  lastCallId: string | null;
  lastEmployeeId: string | null;
  /**
   * The newest headcount recorded, or null when nobody has said. A later Declined or Pending answer
   * ends it: someone who declined and confirmed again has to be asked again how many are coming.
   */
  guests: number | null;
}

const iso = (v: string | Date): string => (v instanceof Date ? v.toISOString() : String(v));

export function foldCustomer(callsNewestFirst: TaskCall[]): CustomerState {
  const s: CustomerState = { attempts: 0, firstAt: null, lastAt: null, lastStatus: null, result: null, answered: false, lastCallId: null, lastEmployeeId: null, guests: null };
  let guestsSettled = false;
  for (const c of callsNewestFirst) {
    const st = attemptStatus(c);
    if (s.attempts === 0) { s.lastAt = iso(c.at); s.lastStatus = st; s.lastCallId = c.id; s.lastEmployeeId = c.employeeId; }
    s.firstAt = iso(c.at);
    s.attempts += 1;
    if (st && ANSWERED.includes(st)) s.answered = true;
    if (!s.result) s.result = readResponse(c.campaignResponse);
    // Newest first: the first headcount found is the one, unless an answer that takes none came after it.
    const answer = readResponse(c.campaignResponse);
    if (!guestsSettled && c.guestCount != null) { s.guests = c.guestCount; guestsSettled = true; }
    else if (!guestsSettled && answer && !takesGuestCount(answer)) guestsSettled = true;
  }
  return s;
}

/** Contacted, nothing decided yet, and worth calling again. */
export function isPendingFollowUp(s: CustomerState): boolean {
  if (s.attempts === 0) return false;
  if (s.result && s.result !== 'pending') return false;
  return s.lastStatus !== 'invalid_number';
}

export interface Figures {
  assigned: number;
  contacted: number;
  attempts: number;
  successful: number;
  confirmed: number;
  interested: number;
  declined: number;
  pending: number;
  notContacted: number;
  /** Contacted customers who are not on the list (calls tagged to the campaign from the phone). */
  unlisted: number;
  /** Listed customers with a successful contact, out of the listed customers, 0-100. */
  completionPct: number;
}

export interface PersonFigures extends Figures {
  employeeId: string | null;
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

function tally(states: Map<string, CustomerState>, listed: Set<string>, assignedKeys: string[], attemptCount: number,
  reachedByAnyone: (key: string) => boolean, calledByAnyone: (key: string) => boolean): Figures {
  const f: Figures = { assigned: assignedKeys.length, contacted: 0, attempts: attemptCount, successful: 0, confirmed: 0, interested: 0, declined: 0, pending: 0, notContacted: 0, unlisted: 0, completionPct: 0 };
  for (const [key, s] of states) {
    if (s.attempts === 0) continue;
    f.contacted += 1;
    if (!listed.has(key)) f.unlisted += 1;
    if (s.answered) f.successful += 1;
    if (s.result === 'confirmed') f.confirmed += 1;
    else if (s.result === 'interested') f.interested += 1;
    else if (s.result === 'declined') f.declined += 1;
    if (isPendingFollowUp(s)) f.pending += 1;
  }
  const done = assignedKeys.filter(reachedByAnyone).length;
  // Not contacted = listed and called by nobody (for a salesperson: assigned to them, rung by no one).
  f.notContacted = assignedKeys.filter((k) => !calledByAnyone(k)).length;
  f.completionPct = pct(done, assignedKeys.length);
  return f;
}

export interface SpecialTaskFold {
  totals: Figures;
  people: PersonFigures[];
  /** Every customer: the listed ones (attempted or not) and the unlisted ones that were called. */
  customers: Array<{ key: string; target: TaskTarget | null; state: CustomerState; sample: TaskCall | null }>;
  /** Which customer each attempt was for. */
  keyOf: Map<string, string>;
}

/**
 * The whole report from the listed customers and the attempts (newest first). Per salesperson, a
 * customer's state is folded from THAT person's attempts only (what they were told), while
 * completion asks whether each customer assigned to them was reached by anybody.
 */
export function foldSpecialTask(targets: TaskTarget[], callsNewestFirst: TaskCall[]): SpecialTaskFold {
  const ix = indexTargets(targets);
  const keyOf = new Map<string, string>();
  const callsBy = new Map<string, TaskCall[]>();
  for (const c of callsNewestFirst) {
    const k = customerKey(c, ix);
    keyOf.set(c.id, k);
    const list = callsBy.get(k);
    if (list) list.push(c); else callsBy.set(k, [c]);
  }
  const listed = new Set(targets.map((t) => `t:${t.id}`));
  const states = new Map<string, CustomerState>();
  for (const t of targets) states.set(`t:${t.id}`, foldCustomer([]));
  for (const [k, calls] of callsBy) states.set(k, foldCustomer(calls));
  const reached = (k: string) => !!states.get(k)?.answered;
  const called = (k: string) => !!states.get(k)?.attempts;

  const totals = tally(states, listed, [...listed], callsNewestFirst.length, reached, called);

  // Everybody with a listed customer or an attempt.
  const personIds = new Set<string>();
  for (const t of targets) personIds.add(t.assignedEmployeeId ?? '');
  for (const c of callsNewestFirst) personIds.add(c.employeeId ?? '');
  const people: PersonFigures[] = [];
  for (const pid of personIds) {
    const mine = callsNewestFirst.filter((c) => (c.employeeId ?? '') === pid);
    const byKey = new Map<string, TaskCall[]>();
    for (const c of mine) {
      const k = keyOf.get(c.id)!;
      const l = byKey.get(k);
      if (l) l.push(c); else byKey.set(k, [c]);
    }
    const myStates = new Map<string, CustomerState>();
    for (const [k, l] of byKey) myStates.set(k, foldCustomer(l));
    const assignedKeys = targets.filter((t) => (t.assignedEmployeeId ?? '') === pid).map((t) => `t:${t.id}`);
    for (const k of assignedKeys) if (!myStates.has(k)) myStates.set(k, foldCustomer([]));
    people.push({ employeeId: pid || null, ...tally(myStates, listed, assignedKeys, mine.length, reached, called) });
  }
  people.sort((a, b) => b.assigned - a.assigned || b.contacted - a.contacted || b.attempts - a.attempts);

  const customers = [...states.entries()].map(([key, state]) => ({
    key,
    target: key.startsWith('t:') ? ix.byId.get(key.slice(2)) ?? null : null,
    state,
    sample: callsBy.get(key)?.[0] ?? null,
  }));
  return { totals, people, customers, keyOf };
}

// ── by agency (owner, 2026-12-10) ────────────────────────────────────────────
//
// "Grand Opening task need to show report data, how many agency we invited, their name, how many
// people will attened under each agency". Every customer of the report - listed, or called without
// being on the list - sits under exactly one agency: the agency they were listed as, else the
// agency of their CRM customer record, else the agency named on that record when it was typed
// rather than picked, else "no agency" (a direct customer). The service resolves that; this groups.

/** Where one customer's invitation stands, as one word, so the columns of a row add up to the row. */
export type InvitationBucket = 'confirmed' | 'interested' | 'declined' | 'pending' | 'notReached';

/**
 * Confirmed / Interested / Declined are the customer's result. Pending is a Pending result, or
 * someone answered and nothing was decided. Not reached is everyone else: never called, or called
 * without anybody answering.
 */
export function invitationBucket(s: Pick<CustomerState, 'result' | 'answered'>): InvitationBucket {
  if (s.result === 'confirmed' || s.result === 'interested' || s.result === 'declined') return s.result;
  if (s.result === 'pending' || s.answered) return 'pending';
  return 'notReached';
}

export interface InviteeAgency {
  agencyId: string | null;
  /** The agency's name: from the agency record, or as typed on the customer record. */
  name: string | null;
}

export interface AgencyInvitationFigures {
  /** Customers invited under the agency: listed, or called for the event. */
  invited: number;
  /** Of those, on the event's list. */
  listed: number;
  confirmed: number;
  interested: number;
  declined: number;
  pending: number;
  notReached: number;
  /** People coming: the headcounts of the Confirmed customers. */
  guests: number;
  /** The headcounts of the Interested customers - not counted as coming. */
  possibleGuests: number;
  /** Confirmed customers nobody has given a headcount for, so `guests` is known to be short by them. */
  confirmedWithoutCount: number;
}

export interface AgencyInvitationRow extends AgencyInvitationFigures {
  /** `a:<agency id>`, `n:<typed name>` or `none`. */
  key: string;
  agencyId: string | null;
  name: string | null;
}

export interface AgencyInvitations {
  /** How many agencies were invited - every row but "no agency". */
  agencies: number;
  rows: AgencyInvitationRow[];
  totals: AgencyInvitationFigures;
}

const emptyAgencyFigures = (): AgencyInvitationFigures => ({
  invited: 0, listed: 0, confirmed: 0, interested: 0, declined: 0, pending: 0, notReached: 0,
  guests: 0, possibleGuests: 0, confirmedWithoutCount: 0,
});

function agencyKeyOf(a: InviteeAgency): string {
  if (a.agencyId) return `a:${a.agencyId}`;
  const typed = (a.name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return typed ? `n:${typed}` : 'none';
}

function addInvitee(f: AgencyInvitationFigures, listed: boolean, s: Pick<CustomerState, 'result' | 'answered' | 'guests'>) {
  f.invited += 1;
  if (listed) f.listed += 1;
  f[invitationBucket(s)] += 1;
  if (s.result === 'confirmed') {
    if (s.guests != null) f.guests += s.guests; else f.confirmedWithoutCount += 1;
  } else if (s.result === 'interested' && s.guests != null) {
    f.possibleGuests += s.guests;
  }
}

/**
 * The report by agency: one row per agency with its invitees, where each invitation stands and how
 * many people are coming. Most people coming first; "no agency" always last, because it is not an
 * agency and should not be read as the best one.
 */
export function foldByAgency(
  customers: Array<{ agency: InviteeAgency; listed: boolean; state: Pick<CustomerState, 'result' | 'answered' | 'guests'> }>,
): AgencyInvitations {
  const rows = new Map<string, AgencyInvitationRow>();
  const totals = emptyAgencyFigures();
  for (const c of customers) {
    const key = agencyKeyOf(c.agency);
    let row = rows.get(key);
    if (!row) {
      row = { key, agencyId: c.agency.agencyId, name: key === 'none' ? null : (c.agency.name?.trim() || null), ...emptyAgencyFigures() };
      rows.set(key, row);
    }
    addInvitee(row, c.listed, c.state);
    addInvitee(totals, c.listed, c.state);
  }
  const list = [...rows.values()].sort((a, b) => {
    if ((a.key === 'none') !== (b.key === 'none')) return a.key === 'none' ? 1 : -1;
    return b.guests - a.guests || b.confirmed - a.confirmed || b.invited - a.invited
      || (a.name ?? '').localeCompare(b.name ?? '') || a.key.localeCompare(b.key);
  });
  return { agencies: list.filter((r) => r.key !== 'none').length, rows: list, totals };
}

/** Who may do what with special tasks (owner's spec, section 7). */
export type TaskLevel = 'admin' | 'all' | 'team' | 'own' | 'none';

/**
 * - Admin: full access - system role admin, super_admin or manager (the top login role).
 * - Management: every employee and every report, to read - position Agency Support Manager or
 *   Businessman (the same management positions as the Management records).
 * - Sales Manager: their team - a closer (role or position), the team lead of this system.
 * - Sales employee: their own assigned customers and calls - role sales, or a selling position.
 * - Anyone else: no access.
 */
export function specialTaskLevel(
  user: { role?: string | null; activeRole?: string | null } | null | undefined,
  position: string | null | undefined,
): TaskLevel {
  if (!user) return 'none';
  const roles = [user.role ?? '', user.activeRole ?? ''];
  const hasRole = (...r: string[]) => roles.some((x) => !!x && r.includes(x));
  if (hasRole('admin', 'super_admin', 'manager')) return 'admin';
  if (hasRole('agency_user')) return 'none';
  if (position === 'agency_support_manager' || position === 'businessman') return 'all';
  if (hasRole('closer') || position === 'closer') return 'team';
  if (hasRole('sales') || position === 'sales' || position === 'online_sale') return 'own';
  return 'none';
}

export const NO_ACCESS_MESSAGE = 'Special tasks are open to sales and management only';

/** May this person record an attempt on this listed customer? Admin any; sales and team leads their own. */
export function mayRecordAttempt(level: TaskLevel, target: { assignedEmployeeId: string | null }, myEmployeeId: string | null): boolean {
  if (level === 'admin') return true;
  if (level === 'own' || level === 'team') return !!myEmployeeId && target.assignedEmployeeId === myEmployeeId;
  return false;
}

/** One row of a pasted list or upload: a customer, a phone and (optionally) who calls them. */
export interface TargetRowInput {
  customerLeadId?: unknown;
  agencyId?: unknown;
  name?: unknown;
  phone?: unknown;
  employeeId?: unknown;
  /** An employee's code or name, as typed in a pasted list. */
  employee?: unknown;
}

export const MAX_TARGET_ROWS = 3000;

const text = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A pasted row tidied, or why it cannot be used. CRM customers and agencies are looked up by the service. */
export function readTargetRow(r: TargetRowInput): { customerLeadId: string | null; agencyId: string | null; name: string; phone: string | null; employeeId: string | null; employee: string } | { error: string } {
  const customerLeadId = text(r.customerLeadId, 64) || null;
  const agencyId = text(r.agencyId, 64) || null;
  const name = text(r.name, 160);
  const phone = text(r.phone, 40) || null;
  if (!customerLeadId && !agencyId) {
    if (!name) return { error: 'No name' };
    if (!phone) return { error: 'No phone number' };
    if (!phoneKey(phone)) return { error: `Not a phone number: ${phone}` };
  }
  return { customerLeadId, agencyId, name, phone, employeeId: text(r.employeeId, 64) || null, employee: text(r.employee, 120) };
}
