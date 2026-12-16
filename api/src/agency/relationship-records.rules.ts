import { contractValueOf, isRental } from '../deals/deal-kind';
import { noteText } from '../deals/seller-report';
import { officeVisitWritten, planWritten, withoutSystemTags, type PlanWords } from '../common/written-report';
import { ANOTHER_SELLERS_CUSTOMER } from './customers-brought.rules';
import { dealProjectName, saleDateOf, type WonDealRow } from './agency-master.rules';
import { bangkokDayOf, calendarDayOf } from './master-period.rules';

/**
 * The records behind each "History with us" figure on the agency page (owner, 15 Dec: each card
 * should open the list of what it counts, with the report text).
 *
 * Eleven of the twelve cards only switched tab, and a tab is not the list a figure counts: the
 * Activity tab shows plans that were never made and caps each source, the Booking tab is the booking
 * system's, and "Chats opened" opened nothing at all. `GET /agencies/:id/relationship/records` reads
 * each figure's rows with the SAME conditions `AgencyService.relationship` counts them with, so the
 * list holds as many rows as the card says (`total`), and these say how each row reads.
 *
 * What the reader may see is the agency history's rule (timeline-sight.rules): opening an agency
 * does not open its customers. A row about another seller's customer stays on the list - it is
 * counted - with its name and date, and loses its link and anything written on it.
 *
 * Tasks done / pending and Commission are not here: the page counts those from the Tasks and
 * Commission tabs' own requests, and lists them from the same answers, so the two cannot differ.
 */

export const RELATIONSHIP_FIGURES = ['won', 'open', 'customers', 'visitedUs', 'visits', 'calls', 'chats'] as const;
export type RelationshipFigure = (typeof RELATIONSHIP_FIGURES)[number];
export const isRelationshipFigure = (v: unknown): v is RelationshipFigure =>
  (RELATIONSHIP_FIGURES as readonly unknown[]).includes(v);
export const UNKNOWN_FIGURE = `Ask for one of: ${RELATIONSHIP_FIGURES.join(', ')}.`;

/** The most rows one list carries, newest first. `total` still says how many the figure counted. */
export const RELATIONSHIP_RECORDS_MAX = 500;

/** What each list counts - the card's own definition, said once for the dialog. */
export const RELATIONSHIP_RECORDS_BASIS: Readonly<Record<RelationshipFigure, string>> = {
  won: 'Won deals of this agency. A deal of several units counts each unit. Sales value is the selling price less the discount; a rental is shown with its rent and is not in the sales value.',
  open: 'Deals of this agency that are neither won nor lost yet.',
  customers: 'Customers registered to this agency.',
  visitedUs: 'Office visits of this agency, plus appointments they attended that have no office visit of their own.',
  visits: 'Visits we made to this agency (completed plans that are not Call / Text).',
  calls: 'Call / Text activities recorded on this agency, plus outgoing phone calls from the call log that connected and whose number is on this agency only.',
  chats: 'Each time LINE or WhatsApp was opened from this agency\'s page. Opening a chat records who and when, not what was said.',
};

export interface RecordPerson { name: string; employeeId?: string | null; userId?: string | null }

export interface RelationshipRecord {
  id: string;
  /** What the id is of, so the page can open it: plan, customer, deal, office_visit, appointment. */
  source: 'deal' | 'customer' | 'office_visit' | 'appointment' | 'plan' | 'phone_call' | 'chat';
  date: string | null;
  time: string | null;
  type: string;
  title: string;
  who: RecordPerson[];
  /** What was written on it: the visit report, the call summary, the latest note. Null when nothing was. */
  report: string | null;
  outcome: string | null;
  /** Another seller's customer: kept on the list, without its link or what was written on it. */
  masked?: boolean;
  maskedLabel?: string;
  units?: number;
  value?: number | null;
}

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const joined = (parts: unknown[], sep = ' · ') => parts.map(clean).filter(Boolean).join(sep) || null;
const bangkokTime = (at: Date | null | undefined) =>
  (at ? at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) : null);

/** The fields a row about another seller's customer holds back. */
export function masked(r: RelationshipRecord): RelationshipRecord {
  return { ...r, report: null, masked: true, maskedLabel: ANOTHER_SELLERS_CUSTOMER };
}

// ── Deals ───────────────────────────────────────────────────────────────────

export interface DealRecordInput extends WonDealRow {
  id: string;
  bookingNo?: string | null;
  customerName?: string | null;
  status?: string | null;
  createdAt?: Date | null;
}

/** A deal: its project and unit, its customer, its value, and the latest follow-up written on it. */
export function dealRecord(
  d: DealRecordInput,
  opts: { kind: 'won' | 'open'; seller?: RecordPerson | null; lastFollowUp?: string | null; shown: boolean },
): RelationshipRecord {
  const units = d.unitCount ?? 1;
  const on = opts.kind === 'won' ? saleDateOf(d) : null;
  const row: RelationshipRecord = {
    id: d.id,
    source: 'deal',
    date: opts.kind === 'won' ? on?.date ?? null : bangkokDayOf(d.createdAt ?? null),
    time: null,
    type: isRental(d) ? 'Rental' : opts.kind === 'won' ? 'Sale' : 'Open deal',
    // the customer's name stays, as on the timeline's booking entry; the deal's own words do not
    title: joined([
      dealProjectName(d) ?? 'Project not recorded', d.unit ? `unit ${d.unit}` : null, `${units} unit${units === 1 ? '' : 's'}`,
      d.customerName ? `customer ${d.customerName}` : null, d.bookingNo,
    ]) ?? '',
    who: opts.seller ? [opts.seller] : [],
    report: clean(opts.lastFollowUp) || null,
    outcome: opts.kind === 'won'
      ? (on ? `Sold, dated by ${on.basis}` : 'Sold, no sale date recorded')
      : clean(d.status) || null,
    units,
    value: contractValueOf(d) || null,
  };
  return opts.shown ? row : masked(row);
}

// ── Customers ───────────────────────────────────────────────────────────────

export function customerRecord(
  l: { id: string; name: string; createdAt: Date; primaryType?: string | null; leadType?: string | null; status?: string | null },
  opts: { owners: RecordPerson[]; lastNote?: unknown; shown: boolean },
): RelationshipRecord {
  const row: RelationshipRecord = {
    id: l.id,
    source: 'customer',
    date: bangkokDayOf(l.createdAt),
    time: null,
    type: 'Customer',
    title: l.name,
    who: opts.owners,
    report: opts.lastNote ? noteText(opts.lastNote) || null : null,
    outcome: joined([l.primaryType, l.leadType, l.status]),
  };
  return opts.shown ? row : masked(row);
}

// ── They visited us ─────────────────────────────────────────────────────────

const OFFICE_VISIT_PURPOSE: Record<string, string> = {
  walk_in: 'Walk-in', appointment: 'Appointment', payment: 'Payment', document: 'Document signing',
  inspection: 'Follow-up', other: 'Other', new_agency: 'New agency',
};

export function officeVisitRecord(
  v: { id: string; visitAt: Date; customerName: string; purpose?: string | null; status?: string | null;
    note?: string | null; result?: string | null; nextAction?: string | null; feedback?: string | null },
  opts: { who: RecordPerson[]; shown: boolean },
): RelationshipRecord {
  const purpose = clean(v.purpose);
  const row: RelationshipRecord = {
    id: v.id,
    source: 'office_visit',
    date: bangkokDayOf(v.visitAt),
    time: bangkokTime(v.visitAt),
    type: 'Office visit',
    title: joined([v.customerName, OFFICE_VISIT_PURPOSE[purpose] ?? (purpose || null)]) ?? 'Office visit',
    who: opts.who,
    report: officeVisitWritten(v),
    outcome: clean(v.status) || null,
  };
  return opts.shown ? row : masked(row);
}

export interface MeetingWords {
  purpose?: string | null; result?: string | null; nextAction?: string | null; remarks?: string | null;
}

/** The meeting report of an appointment, else what was written on the appointment itself. */
export function appointmentWritten(a: { purpose?: string | null; notes?: string | null }, report?: MeetingWords | null): string | null {
  const lines = [
    clean(report?.result) && `Result: ${clean(report?.result)}`,
    clean(report?.nextAction) && `Next action: ${clean(report?.nextAction)}`,
    clean(report?.remarks) && `Remarks: ${clean(report?.remarks)}`,
  ].filter(Boolean) as string[];
  if (lines.length) return lines.join('\n');
  return joined([report?.purpose ?? a.purpose, a.notes], '\n');
}

export function appointmentRecord(
  a: { id: string; apptDate: Date; customerName?: string | null; status?: string | null; purpose?: string | null; notes?: string | null },
  opts: { who: RecordPerson[]; report?: MeetingWords | null; shown: boolean },
): RelationshipRecord {
  const row: RelationshipRecord = {
    id: a.id,
    source: 'appointment',
    date: calendarDayOf(a.apptDate),
    time: null,
    type: 'Appointment attended',
    title: clean(a.customerName) || 'Appointment',
    who: opts.who,
    report: appointmentWritten(a, opts.report),
    outcome: clean(a.status) || null,
  };
  return opts.shown ? row : masked(row);
}

// ── Visits, calls and texts we made ─────────────────────────────────────────

export interface PlanRecordInput extends PlanWords {
  id: string;
  planDate: Date;
  planTime?: string | null;
  status?: string | null;
  purpose?: string[] | null;
  actionType?: string | null;
  outcome?: string | null;
  communicationType?: string | null;
  plannedCommunicationType?: string | null;
  communicationPlatform?: string | null;
}

/** A plan we made: what it was, who went, and everything the seller wrote on it (written-report). */
export function planRecord(
  p: PlanRecordInput,
  opts: { kind: 'visit' | 'call'; who: RecordPerson[]; conversation?: string | null },
): RelationshipRecord {
  const comm = clean(p.communicationType) || clean(p.plannedCommunicationType);
  const isText = comm === 'text';
  return {
    id: p.id,
    source: 'plan',
    date: calendarDayOf(p.planDate),
    time: clean(p.planTime) || null,
    type: opts.kind === 'visit' ? 'Visit' : isText ? 'Text' : 'Call',
    title: opts.kind === 'call'
      ? joined([isText ? 'Text' : 'Call', p.communicationPlatform]) ?? 'Call'
      : (p.purpose?.length ? p.purpose.join(', ') : clean(p.actionType)) || 'Visit',
    who: opts.who,
    // a plan's own note is the plan, not a report of it - as on the agency's Activity tab
    report: planWritten({ ...p, note: null }, opts.conversation),
    outcome: joined([p.outcome, p.status]),
  };
}

export function phoneCallRecord(
  c: { id: string; startedAt?: Date | null; createdAt: Date; durationSec?: number | null; contactName?: string | null;
    summary?: string | null; followUp?: string | null },
  opts: { who: RecordPerson[]; shown: boolean },
): RelationshipRecord {
  const at = c.startedAt ?? c.createdAt;
  const row: RelationshipRecord = {
    id: c.id,
    source: 'phone_call',
    date: bangkokDayOf(at),
    time: bangkokTime(at),
    type: 'Phone call',
    title: clean(c.contactName) ? `Phone call to ${clean(c.contactName)}` : 'Phone call',
    who: opts.who,
    report: joined([withoutSystemTags(c.summary), clean(c.followUp) && `Follow-up: ${clean(c.followUp)}`], '\n'),
    outcome: c.durationSec != null ? `${Math.floor(c.durationSec / 60)} min ${c.durationSec % 60} s` : null,
  };
  // a call about another seller's customer: who and when, not the name on the phone or what was said
  return opts.shown ? row : { ...masked(row), title: 'Phone call' };
}

// ── Chats opened ────────────────────────────────────────────────────────────

/** The channels `logCommunication` records. */
const CHANNEL: Record<string, string> = { line: 'LINE', line_oa: 'LINE OA', whatsapp: 'WhatsApp', phone: 'Phone', email: 'Email' };

export function chatRecord(a: { id: string; createdAt: Date; metadata?: unknown }, who: RecordPerson | null): RelationshipRecord {
  const channel = clean((a.metadata as { channel?: unknown } | null)?.channel).toLowerCase();
  return {
    id: a.id,
    source: 'chat',
    date: bangkokDayOf(a.createdAt),
    time: bangkokTime(a.createdAt),
    type: 'Chat opened',
    title: `${CHANNEL[channel] ?? (channel || 'Chat')} opened from the agency page`,
    who: who ? [who] : [],
    report: null,
    outcome: null,
  };
}

/** Newest first; a row with no date last. */
export function newestFirst(rows: RelationshipRecord[]): RelationshipRecord[] {
  return [...rows].sort((a, b) => `${b.date ?? ''}${b.time ?? ''}`.localeCompare(`${a.date ?? ''}${a.time ?? ''}`));
}
