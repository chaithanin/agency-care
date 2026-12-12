/**
 * One list of everything the sales team did, from every place it is recorded (owner, 2026-12-08, on
 * KPI, Agency Performance, Sale Status and the new Seller Report: "not correct, not synced, need to map
 * the correct information"; "call agency, text agency, visit agency office, agency visit us, agency
 * call us, agency text us, have customer, sold, holding, cancel holding, orientation, old customer,
 * link all the data").
 *
 * Those pages each counted one table: KPI counted tasks by their tag and Agency Performance counted
 * visit plans, so a call in the phone log, an agency that came to the office and a room sold in Mango
 * were in none of them. Here each record becomes one item that says WHAT it was (one or more kinds),
 * WHO did it, WHEN and WITH WHOM, and every page counts the same items, so they agree, and the list
 * behind a number is the items that were counted.
 *
 *   a plan           Call / Text, a visit to the agency, or one of the report types, once it was made
 *                    (common/activity-progress.ts), credited to its seller and everyone who attended
 *   an appointment   one of the old U / V / C / B form, once it took place (completed or checked in):
 *                    it ticks its letter on the Agency Matrix and makes no plan, so nothing else has it
 *   a Matrix mark    V, U, B, C or L ticked done on the Agency Matrix by a person. A tick normally
 *                    makes a plan as well (agency-matrix.service.ts `syncVisitPlan`) and is then that
 *                    plan's twin; a tick with no plan behind it (every L, a sync that failed) is only here
 *   an office visit  an agency or a customer who came to us, credited to everyone it was assigned to
 *   a phone call     from the call log, connected, with a number that is on exactly one agency
 *   a deal           a move into or out of Holding / Reservation on the deal board
 *   a Booking room   put on hold, reserved or given up in Booking
 *   a Mango room     sold (by book date) or cancelled
 *
 * Messages come only from what sellers report: the chats we store belong to a customer, and nothing
 * in them says which agency is writing.
 *
 * Pure functions: the service reads, this file decides.
 */
import { APPOINTMENT_DONE_STATUSES, APPOINTMENT_MARK_NOTE, apptTypeToMatrix } from '../agency-matrix/matrix-letters.rules';
import { isReportOnlyType, type ReportOnlyType } from '../common/report-types';
import { searchWords } from '../common/written-report';
import { sellerActivityBucket } from '../dashboard/seller-activity-split';
import { holdingSideOf } from '../deals/holding-bucket.rules';
import { visitTypeOf, type TypedVisit } from '../office-visit/visit-fields.rules';

export const WORK_KINDS = [
  'call_agency', 'text_agency', 'call_or_text', 'visit_agency', 'agency_visits_us', 'agency_called_us', 'agency_texted_us',
  'have_customer', 'old_customer', 'orientation', 'new_agency', 'holding', 'cancel_holding', 'sold', 'cancelled_sale',
] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** The words on the page, and what each number counts. */
export const WORK_KIND_INFO: Record<WorkKind, { label: string; counts: string }> = {
  call_agency: { label: 'Call Agency', counts: 'Calls to an agency that a seller reported, and calls in the phone log that connected to an agency\'s number. A call that is in both is counted once.' },
  text_agency: { label: 'Text Agency', counts: 'Messages to an agency that a seller reported, and L (LINE) ticked on the Agency Matrix.' },
  call_or_text: { label: 'Call or Text', counts: 'Call / Text activities where nobody chose call or text, C ticked on the Agency Matrix with no activity behind it, and appointments by phone or LINE that took place.' },
  visit_agency: { label: 'We Visit the Agency', counts: 'Visits to the agency\'s office that were made: an activity checked in, reported or finished, an appointment to visit the agency that took place, or V ticked on the Agency Matrix. One visit recorded in more than one of them is counted once.' },
  agency_visits_us: { label: 'Agency Visits Us', counts: 'Office visits by an agency, Agency Visits Us reports, showroom appointments that took place, and U ticked on the Agency Matrix. The same visit in more than one is counted once.' },
  agency_called_us: { label: 'Agency Called Us', counts: 'Agency Called Us reports, and incoming calls in the phone log that connected from an agency\'s number.' },
  agency_texted_us: { label: 'Agency Texted Us', counts: 'Agency Texted Us reports.' },
  have_customer: { label: 'Have Customer', counts: 'A customer came: brought by an agency, or a new customer who came to the office directly. Bring Customer appointments that took place and B ticked on the Agency Matrix count too, once.' },
  old_customer: { label: 'Old Customer', counts: 'A customer we already had came back, and Old Customer reports.' },
  orientation: { label: 'Orientation', counts: 'Project orientations, at our office or at the agency.' },
  new_agency: { label: 'New Agency', counts: 'A new agency met or visiting for the first time.' },
  holding: { label: 'Holding', counts: 'Rooms put on hold or reserved, on the deal board or in Booking. The same room in both is counted once.' },
  cancel_holding: { label: 'Cancel Holding', counts: 'Holds and reservations that were given up, on the deal board or in Booking.' },
  sold: { label: 'Sold', counts: 'Rooms sold in Mango, by book date, without the cancelled ones.' },
  cancelled_sale: { label: 'Cancelled Sale', counts: 'Rooms Mango cancelled in the period.' },
};

export type WorkSource = 'plan' | 'appointment' | 'matrix' | 'office_visit' | 'phone' | 'deal' | 'booking' | 'mango';

export interface WorkItem {
  /** `source:record id`. */
  id: string;
  source: WorkSource;
  kinds: WorkKind[];
  /** yyyy-mm-dd, Bangkok. */
  date: string;
  time: string | null;
  /** Employee ids. Empty when the record names nobody we know. */
  people: string[];
  /** The seller as the record spells it, when `people` is empty. */
  sellerText: string | null;
  agencyId: string | null;
  /** The agency as the record spells it, when it is not one in our list. */
  agencyText: string | null;
  customer: string | null;
  leadId: string | null;
  project: string | null;
  room: string | null;
  size: number | null;
  value: number | null;
  written: string | null;
  /** Plans only: written, missing, waiting (common/activity-progress.ts). */
  reportState: string | null;
  /** The record itself: the plan, the office visit, the call. */
  recordId: string;
  /** Our deal, for a room or a move on the board. */
  bookingId: string | null;
  /** The room in Booking. */
  url: string | null;
}

/** What most records do not have. A record gives the rest. */
export const BLANK = {
  time: null, sellerText: null, agencyId: null, agencyText: null, customer: null, leadId: null, project: null, room: null,
  size: null, value: null, written: null, reportState: null, bookingId: null, url: null,
} as const;

// ─── what a record was ───────────────────────────────────────────────────────────────────────

const OWN_KIND: Record<ReportOnlyType, WorkKind> = {
  new_customer_by_agency: 'have_customer', old_customer: 'old_customer', agency_visits_us: 'agency_visits_us', orientation: 'orientation',
  new_agency: 'new_agency', agency_called_us: 'agency_called_us', agency_texted_us: 'agency_texted_us',
};

export type LedgerPlan = {
  status: string; workflowTemplate?: string | null; actionType?: string | null;
  communicationType?: string | null; plannedCommunicationType?: string | null;
  report?: { visitType?: string | null } | null;
};

/** What a plan was. Empty for an event or "other": it was work, and it is none of the kinds asked for. */
export function planKinds(p: LedgerPlan): WorkKind[] {
  if (isReportOnlyType(p.workflowTemplate)) return [OWN_KIND[p.workflowTemplate]];
  const out = new Set<WorkKind>();
  switch (sellerActivityBucket(p)) {
    case 'weVisit': out.add('visit_agency'); break;
    case 'visitUs': out.add('agency_visits_us'); break;
    case 'call': out.add('call_agency'); break;
    case 'text': out.add('text_agency'); break;
    case 'callTextUnmarked': out.add('call_or_text'); break;
    case 'bringCustomer': out.add('have_customer'); break;
    default: break;
  }
  // Said on the report itself: a visit that was also an orientation, or where the agency brought somebody
  if (/orientation/i.test(`${p.actionType ?? ''} ${p.report?.visitType ?? ''}`)) out.add('orientation');
  if (p.report?.visitType === 'agency_brings_client') out.add('have_customer');
  return [...out];
}

/** What an office visit was. An agency that came with a customer for an orientation is all three. */
export function officeVisitKinds(v: TypedVisit): WorkKind[] {
  const type = visitTypeOf(v);
  if (type === 'new_agency') return ['new_agency'];
  if (type === 'agency_visit' || type === 'orientation' || type === 'new_customer_by_agency') {
    const asked = String(v.purpose ?? '').split(',').map((s) => s.trim());
    const out: WorkKind[] = ['agency_visits_us'];
    if (v.broughtCustomer === 'yes' || type === 'new_customer_by_agency') out.push('have_customer');
    if (type === 'orientation' || asked.includes('orientation')) out.push('orientation');
    return out;
  }
  // everybody else who comes is a customer, as CRM 360 splits its visitors
  return [type === 'old_customer' || v.customerKind === 'existing' ? 'old_customer' : 'have_customer'];
}

/** A move on the deal board: onto a hold, off a hold without a sale, or neither. */
export function dealKind(
  m: { oldStage?: string | null; oldSubStatus?: string | null; newStage: string; newSubStatus?: string | null },
  wonKeys: ReadonlySet<string>,
): 'holding' | 'cancel_holding' | null {
  const was = !!holdingSideOf(m.oldStage, m.oldSubStatus);
  const is = !!holdingSideOf(m.newStage, m.newSubStatus);
  if (is) return was ? null : 'holding';
  return was && !wonKeys.has(m.newStage) ? 'cancel_holding' : null;
}

/**
 * The Matrix letters that are work: V, U, B, C and L, ticked done. P is a plan and proves nothing on
 * its own (`syncVisitPlan` turns it into a visit plan that is still only a plan); E and O are none of
 * the kinds asked for. A mark the appointment wrote is the appointment's, and the appointment is
 * counted itself. The letter is read through `planKinds`, so a V is a visit exactly as a plan of
 * action 'visit' is, and an L a text as a LINE follow-up is.
 */
export const MARK_WORK_LETTERS = ['visit', 'visit_us', 'bring_customer', 'call', 'line'] as const;

export function markKinds(m: { activityType: string; status: string; note?: string | null }): WorkKind[] {
  if (m.status !== 'done' || m.note === APPOINTMENT_MARK_NOTE) return [];
  if (!(MARK_WORK_LETTERS as readonly string[]).includes(m.activityType)) return [];
  return planKinds({ status: 'done', actionType: m.activityType });
}

/**
 * What an appointment of the old form was, once it took place: the letter it ticks on the Matrix
 * (agency-matrix/matrix-letters.rules.ts). A gallery appointment (`meetingMode` set) is not here: its
 * arrival is an office visit, and is counted as one.
 */
export function appointmentKinds(a: { apptType?: string | null; status: string; meetingMode?: string | null; agencyId?: string | null }): WorkKind[] {
  if (a.meetingMode || !a.agencyId || !APPOINTMENT_DONE_STATUSES.includes(a.status)) return [];
  return planKinds({ status: 'done', actionType: apptTypeToMatrix(a.apptType) });
}

// ─── one thing recorded twice ────────────────────────────────────────────────────────────────

const at = (agencyId: string | null, date: string, person: string) => `${agencyId}|${date}|${person}`;

/**
 * A call, a text and a Call / Text nobody split are one contact: a C ticked on the Matrix is the same
 * contact as the Call / Text activity it made, though that activity has since said it was a call.
 */
const thingOf = (k: WorkKind): string => (k === 'call_agency' || k === 'text_agency' || k === 'call_or_text' ? 'contact' : k);

/** Where sellers record their own work, the record that stands first: the plan has the report. */
const RECORDED: readonly WorkSource[] = ['plan', 'appointment', 'matrix'];

/**
 * Counts each thing once.
 *
 *  - A seller reports "Agency Visits Us" and reception recorded the same visit: the visit stands, the
 *    report is taken out of that kind. Same agency, day, seller and kind.
 *  - One visit, contact or customer recorded as a plan, an appointment and a Matrix tick (2026-12-10:
 *    "not integrated"): the plan stands, then the appointment, then the tick. Same agency, day and
 *    seller, and the same thing (`thingOf`). Two plans are still two: nothing here merges what one
 *    table holds twice.
 *  - A seller reports a call the phone log also has: each reported call uses up one logged call of the
 *    same seller, agency, day and direction. Two logged calls and one report are two calls.
 */
export function withoutRepeats(items: readonly WorkItem[]): WorkItem[] {
  const visited = new Set<string>();
  for (const i of items) {
    if (i.source === 'office_visit' && i.agencyId) for (const p of i.people) for (const k of i.kinds) visited.add(`${at(i.agencyId, i.date, p)}|${k}`);
  }
  const claimed = new Set<string>();
  const reported = new Map<string, number>();
  const out: WorkItem[] = [];
  for (const source of RECORDED) {
    for (const i of items) {
      if (i.source !== source) continue;
      const seen = (set: Set<string>, k: string) => i.people.some((p) => set.has(`${at(i.agencyId, i.date, p)}|${k}`));
      const kinds = i.kinds.filter((k) => !seen(visited, k) && (source === 'plan' || !seen(claimed, thingOf(k))));
      if (!kinds.length) continue;
      if (i.agencyId) for (const p of i.people) for (const k of kinds) claimed.add(`${at(i.agencyId, i.date, p)}|${thingOf(k)}`);
      out.push(kinds.length === i.kinds.length ? i : { ...i, kinds });
      const owner = i.people[0];
      if (!owner || !i.agencyId) continue;
      const dir = kinds.includes('agency_called_us') ? 'in' : kinds.includes('call_agency') || kinds.includes('call_or_text') ? 'out' : null;
      if (dir) { const k = `${at(i.agencyId, i.date, owner)}|${dir}`; reported.set(k, (reported.get(k) ?? 0) + 1); }
    }
  }
  for (const i of items) {
    if (RECORDED.includes(i.source)) continue;
    if (i.source === 'phone' && i.people[0]) {
      const k = `${at(i.agencyId, i.date, i.people[0])}|${i.kinds[0] === 'agency_called_us' ? 'in' : 'out'}`;
      const left = reported.get(k) ?? 0;
      if (left > 0) { reported.set(k, left - 1); continue; }
    }
    out.push(i);
  }
  return out;
}

// ─── counting ────────────────────────────────────────────────────────────────────────────────

export type WorkCounts = Record<WorkKind, number>;
export const noCounts = (): WorkCounts => Object.fromEntries(WORK_KINDS.map((k) => [k, 0])) as WorkCounts;

export interface WorkSum { counts: WorkCounts; soldValue: number; reportsMissing: number; lastDate: string | null }
const emptySum = (): WorkSum => ({ counts: noCounts(), soldValue: 0, reportsMissing: 0, lastDate: null });

function add(s: WorkSum, i: WorkItem) {
  for (const k of i.kinds) s.counts[k]++;
  if (i.kinds.includes('sold')) s.soldValue = Math.round((s.soldValue + (i.value ?? 0)) * 100) / 100;
  if (i.reportState === 'missing') s.reportsMissing++;
  if (!s.lastDate || i.date > s.lastDate) s.lastDate = i.date;
}

export function sumOf(items: readonly WorkItem[]): WorkSum {
  const s = emptySum();
  for (const i of items) add(s, i);
  return s;
}

/**
 * Per person. A visit two people attended is in both their rows and once in the company's figure, so
 * the rows can add up to more than the total. What belongs to nobody in `people` is returned as the
 * rest, never dropped.
 */
export function byPerson(items: readonly WorkItem[], people: ReadonlySet<string>): { by: Map<string, WorkSum>; rest: WorkSum; restNames: string[]; restItems: WorkItem[] } {
  const by = new Map<string, WorkSum>();
  const rest = emptySum();
  const names = new Set<string>();
  const restItems: WorkItem[] = [];
  for (const i of items) {
    const mine = i.people.filter((p) => people.has(p));
    for (const p of mine) { if (!by.has(p)) by.set(p, emptySum()); add(by.get(p)!, i); }
    if (!mine.length) { add(rest, i); restItems.push(i); if (i.sellerText) names.add(i.sellerText); }
  }
  return { by, rest, restNames: [...names], restItems };
}

export function byAgency(items: readonly WorkItem[]): Map<string, WorkSum & { people: Set<string> }> {
  const out = new Map<string, WorkSum & { people: Set<string> }>();
  for (const i of items) {
    if (!i.agencyId) continue;
    const s = out.get(i.agencyId) ?? { ...emptySum(), people: new Set<string>() };
    add(s, i);
    for (const p of i.people) s.people.add(p);
    out.set(i.agencyId, s);
  }
  return out;
}

// ─── the list behind a number ────────────────────────────────────────────────────────────────

/** Every word must be somewhere on the row, as in the search boxes of the other lists. */
export function matchesWords(search: string | null | undefined, texts: readonly (string | null | undefined)[]): boolean {
  const words = searchWords(search);
  if (!words.length) return true;
  const all = texts.filter(Boolean).join(' \n ').toLowerCase();
  return words.every((w) => all.includes(w));
}

export const newestFirst = (a: WorkItem, b: WorkItem) =>
  b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '') || a.id.localeCompare(b.id);

export const isWorkKind = (v: unknown): v is WorkKind => typeof v === 'string' && (WORK_KINDS as readonly string[]).includes(v);
